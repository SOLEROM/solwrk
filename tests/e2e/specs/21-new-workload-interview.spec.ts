// "An interview with Claude" in the New workload dialog: it spins the new-workload skill with
// the name and the folder typed there, in a session that starts in that folder, and opens
// its terminal. No workload file is written by the dialog.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { NEW_WORKLOAD } from '../../../shared/src/skillstart.js';
import { useCockpit } from '../support/cockpit.js';
import { signIn, tab, toast } from '../support/ui.js';

const cockpit = useCockpit('newworkload');
test.describe.configure({ mode: 'serial' }); // the second test finds the session of the first

const SESSION = 'skill-new-workload';
const dialog = (page: Page): Locator => page.locator('form.new-workload');
async function openDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Add workload/ }).click();
  await expect(dialog(page)).toBeVisible();
  return dialog(page);
}

test('the choice spins new-workload in the folder of the dialog and opens its terminal', async ({ page }) => {
  const c = cockpit.it;
  const target = join(c.dir, 'my-teams');
  mkdirSync(target);
  await signIn(page, c);
  const form = await openDialog(page);
  const create = form.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeDisabled(); // a file needs a name

  await form.getByRole('radio', { name: new RegExp(`^${NEW_WORKLOAD.label}`) }).check();
  const start = form.getByRole('button', { name: NEW_WORKLOAD.action });
  await expect(start).toBeEnabled(); // the interview can settle the name
  await expect(form).toContainText('leave it empty to settle the name in the interview');

  // a folder that is not there is refused in the dialog, and nothing starts
  await form.getByLabel('Folder to save it in').fill(join(c.dir, 'nowhere'));
  await start.click();
  await expect(form.getByRole('alert')).toContainText('that folder does not exist');
  expect(c.sessions()).toEqual([]);

  await form.getByLabel('Folder to save it in').fill(target);
  await form.getByLabel('Name').fill('docs');
  await start.click();
  await expect(dialog(page)).toBeHidden();
  await expect(toast(page)).toContainText(`new-workload started in ${target}.`);
  await expect(tab(page, 'skill · new-workload')).toBeVisible();
  const rows = page.getByTestId(`other:${c.socket}/${SESSION}`).locator('.xterm-rows');
  await expect(rows).toContainText('name=skill-new-workload');
  await expect(rows).toContainText('cwd='); // the fake claude prints where it was started
  expect(c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{pane_current_path}']).trim()).toBe(target);
  const env = c.tmux(['show-environment', '-t', `=${SESSION}`]);
  expect(env).toContain(`"folder":${JSON.stringify(target)}`);
  expect(env).toContain('"name":"docs"');
  expect(c.sessions()).toEqual([SESSION]);
  expect(existsSync(join(target, 'docs'))).toBe(false); // the dialog itself wrote nothing
  expect(existsSync(join(c.configDir, 'skills.yaml'))).toBe(false); // the values of a spin are not saved
});

test('while the session runs, the choice opens it and says that it keeps its values', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const started = c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim();
  const form = await openDialog(page);
  await form.getByRole('radio', { name: new RegExp(`^${NEW_WORKLOAD.label}`) }).check();
  await form.getByRole('button', { name: NEW_WORKLOAD.action }).click(); // the folder for new workloads, no name
  await expect(dialog(page)).toBeHidden();
  await expect(toast(page)).toContainText('new-workload is running already.');
  await expect(page.getByTestId(`other:${c.socket}/${SESSION}`)).toBeVisible();
  expect(c.tmux(['display-message', '-p', '-t', `=${SESSION}:`, '#{session_created}']).trim()).toBe(started); // not started anew
});
