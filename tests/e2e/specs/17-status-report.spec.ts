// "Status report…" in the Skills submenu of a workload: the entry spins the status-report skill with the workload's
// folder handed over and opens its terminal, beside "Add a role…" and by the same rules: while
// that session runs, the entry and the palette command only show it and say so.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { menuItem, signIn, skillsMenu, tab, toast } from '../support/ui.js';

const cockpit = useCockpit('statusreport');
test.describe.configure({ mode: 'serial' }); // the second test finds the session of the first

const SESSION = 'skill-status-report';
const skillTerminal = (page: Page, socket: string): Locator => page.getByTestId(`other:${socket}/${SESSION}`);
const values = (c: { tmux(args: string[]): string }): string => c.tmux(['show-environment', '-t', `=${SESSION}`]);

test('"Status report…" in the Skills submenu of the workload menu spins status-report for that workload and opens its terminal', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  expect(c.sessions()).toEqual([]);
  const reports = join(c.root, 'ops', 'reports');
  const before = readdirSync(reports);

  // it stands in the Skills submenu, after "Add a role…"
  const labels = await (await skillsMenu(page, 'e2e')).getByRole('menuitem').allTextContents();
  expect(labels.indexOf('Add a role…')).toBe(0);
  expect(labels.indexOf('Status report…')).toBeGreaterThan(0);
  await menuItem(page, 'Status report…').click();
  await expect(toast(page)).toContainText('status-report started for e2e.');
  await expect(toast(page)).toContainText('It changes nothing else.');
  await expect(tab(page, 'skill · status-report')).toBeVisible();
  // The fake claude prints how it was launched: the skill's session, its mode and its tools.
  const rows = skillTerminal(page, c.socket).locator('.xterm-rows');
  await expect(rows).toContainText('name=skill-status-report');
  await expect(rows).toContainText('mode=acceptEdits');
  await expect(rows).toContainText('Bash(wrk status *)');
  expect(c.sessions()).toEqual([SESSION]); // one session, and no role of the team was started
  expect(values(c)).toContain(`"workload":${JSON.stringify(c.root)}`); // the folder of the workload file
  expect(values(c)).toContain('"file":""'); // it is called workload.yaml
  expect(values(c)).toContain('"period":"since the last report"'); // the other parameters keep their defaults
  expect(existsSync(join(c.configDir, 'skills.yaml'))).toBe(false); // the values of a spin are not saved
  expect((await c.api('GET', '/api/skills/status-report')).json.data.values.workload).toBe('');
  expect(readdirSync(reports)).toEqual(before); // the cockpit itself writes no report
});

test('while the session runs, the entry and the palette command open it; add-role is not held back by it', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const started = c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim();

  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Status report…').click();
  await expect(toast(page)).toContainText('status-report is running already, possibly for another workload.');
  await expect(toast(page)).toContainText('To write a status report for e2e, stop that session first');
  await expect(skillTerminal(page, c.socket)).toBeVisible();
  await toast(page).click(); // a click takes the note away

  await page.keyboard.press('Control+Shift+K');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('Status report');
  await expect(palette.getByRole('option').first()).toContainText('Status report…');
  await palette.getByRole('option').first().click();
  await expect(toast(page)).toContainText('status-report is running already');
  await toast(page).click();

  expect(c.sessions()).toEqual([SESSION]);
  expect(c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim()).toBe(started); // not started anew

  // Each skill has its own session: the other entry of the menu starts beside this one.
  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Add a role…').click();
  await expect(toast(page)).toContainText('add-role started for e2e.');
  expect(c.sessions().sort()).toEqual(['skill-add-role', SESSION]);
  await toast(page).click();

  // Stopped, the entry starts it again.
  expect((await c.api('POST', '/api/skills/status-report/stop', {})).json.data.output).toContain('stopped');
  await expect.poll(() => c.sessions()).toEqual(['skill-add-role']);
  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Status report…').click();
  await expect(toast(page)).toContainText('status-report started for e2e.');
  expect(c.sessions().sort()).toEqual(['skill-add-role', SESSION]);
});
