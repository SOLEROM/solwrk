// "Add a role…" in the Skills submenu of a workload: the entry spins the add-role skill with the workload's folder
// handed over and opens its terminal; while that session runs, the entry and the palette
// command only show it and say so.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { menuItem, signIn, skillsMenu, tab, toast } from '../support/ui.js';

const cockpit = useCockpit('addrole');
test.describe.configure({ mode: 'serial' }); // the second test finds the session of the first

const SESSION = 'skill-add-role';
const skillTerminal = (page: Page, socket: string): Locator => page.getByTestId(`other:${socket}/${SESSION}`);
const values = (c: { tmux(args: string[]): string }): string => c.tmux(['show-environment', '-t', `=${SESSION}`]);

test('"Add a role…" in the Skills submenu of the workload menu spins add-role for that workload and opens its terminal', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  expect(c.sessions()).toEqual([]);

  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Add a role…').click();
  await expect(toast(page)).toContainText('add-role started for e2e.');
  await expect(tab(page, 'skill · add-role')).toBeVisible();
  // The fake claude prints how it was launched: the skill's session, its mode and its tools.
  const rows = skillTerminal(page, c.socket).locator('.xterm-rows');
  await expect(rows).toContainText('name=skill-add-role');
  await expect(rows).toContainText('mode=acceptEdits');
  await expect(rows).toContainText('Bash(wrk check *)');
  expect(c.sessions()).toEqual([SESSION]); // one session, and no role of the team was started
  expect(values(c)).toContain(`"workload":${JSON.stringify(c.root)}`); // the folder of the workload file
  expect(values(c)).toContain('"file":""'); // it is called workload.yaml
  expect(existsSync(join(c.configDir, 'skills.yaml'))).toBe(false); // the values of a spin are not saved
  expect((await c.api('GET', '/api/skills/add-role')).json.data.values.workload).toBe('');
});

test('while the session runs, the entry and the palette command open it and say that it must be stopped first', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const started = c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim();

  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Add a role…').click();
  await expect(toast(page)).toContainText('add-role is running already, possibly for another workload.');
  await expect(toast(page)).toContainText('To add a role to e2e, stop that session first');
  await expect(skillTerminal(page, c.socket)).toBeVisible();
  await toast(page).click(); // a click takes the note away

  await page.keyboard.press('Control+Shift+K');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('Add a role');
  await expect(palette.getByRole('option').first()).toContainText('Add a role…');
  await palette.getByRole('option').first().click();
  await expect(toast(page)).toContainText('add-role is running already');

  expect(c.sessions()).toEqual([SESSION]);
  expect(c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim()).toBe(started); // not started anew

  // Stopped, the entry starts it again.
  expect((await c.api('POST', '/api/skills/add-role/stop', {})).json.data.output).toContain('stopped');
  await expect.poll(() => c.sessions()).toEqual([]);
  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Add a role…').click();
  await expect(toast(page)).toContainText('add-role started for e2e.');
  expect(c.sessions()).toEqual([SESSION]);
});
