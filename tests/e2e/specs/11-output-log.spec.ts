// The per-role output log: the option on in the workload file, the `log` marks, the log read
// back after `wrk down`, "Show more", delete with a question, and the rows of the Config form.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { TEAM, useCockpit } from '../support/cockpit.js';
import { answer, confirmBox, focusTerminal, menuItem, railButton, roleMenu, roleRow, screenOf, signIn, tab, terminal, toast, workloadRow } from '../support/ui.js';

const cockpit = useCockpit('log', { yaml: TEAM.replace('root: .\n', 'root: .\noutput_log: true\n') });
test.describe.configure({ mode: 'serial' }); // one log, from its first line to its deletion

const logPanel = (page: Page): Locator => page.locator('.log-panel:visible');
const logText = (page: Page): Locator => logPanel(page).locator('.xterm-rows');
const logFile = (dir: string, role: string): string => join(dir, 'logs', 'e2e', `${role}.log`);

test('with output_log on, a started role is marked `log` and what it prints is in its log', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await expect(workloadRow(page, 'e2e').locator('.log-badge')).toHaveText('log');
  await expect(workloadRow(page, 'e2e').locator('.log-badge')).not.toHaveClass(/\bon\b/); // the option is on, nothing is logged yet
  await roleMenu(page, 'sh');
  await expect(menuItem(page, 'Open output log (none)')).toBeDisabled();
  await expect(menuItem(page, 'Delete output log…')).toBeDisabled();
  await menuItem(page, 'Start role…').click();
  await answer(page, 'Start');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');
  await expect(roleRow(page, 'sh').locator('.kind.rec')).toHaveText('log');
  await expect(workloadRow(page, 'e2e').locator('.log-badge')).toHaveClass(/\bon\b/);

  await roleRow(page, 'sh').click();
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('echo logged-$((6 * 7))-line');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('logged-42-line');

  await roleMenu(page, 'sh');
  await menuItem(page, 'Open output log').click();
  await expect(tab(page, 'log · sh')).toBeVisible();
  await expect(logPanel(page).locator('.info-head')).toContainText('output log · sh');
  await expect(logPanel(page).locator('.info-head')).toContainText('being written');
  // The view is not live: Reload reads what came since.
  await expect(async () => {
    await logPanel(page).getByRole('button', { name: 'Reload' }).click();
    await expect(logText(page)).toContainText('logged-42-line', { timeout: 2000 });
  }).toPass();
  await expect(logText(page)).toContainText('--- solWrk: sh started');
  expect(existsSync(logFile(c.stateDir, 'sh'))).toBe(true);
});

test('the log outlives `wrk down`, and the panel of the stopped role leads to it', async ({ page }) => {
  const c = cockpit.it;
  c.down();
  await signIn(page, c);
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'missing');
  await expect(roleRow(page, 'sh').locator('.kind.rec')).toHaveCount(0); // not being logged now
  await roleRow(page, 'sh').click();
  const panel = terminal(page, c, 'sh');
  await expect(panel).toContainText('not running');
  await panel.getByRole('button', { name: 'Open output log' }).click();
  await expect(tab(page, 'log · sh')).toBeVisible();
  await expect(logText(page)).toContainText('logged-42-line');
  await expect(logPanel(page).locator('.info-head')).toContainText('not being written');
  await expect(logPanel(page).locator('.info-head')).not.toContainText('newest'); // small: shown whole
  await expect(logPanel(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('a long log shows its newest megabyte, and "Show more" reads on', async ({ page }) => {
  const c = cockpit.it;
  c.up(['sh']);
  c.send('sh', 'seq 1 230000; echo end-$((2 + 3))-flood'); // about 1.5 MB; the marker is not in the command as typed
  await expect.poll(() => c.pane('sh'), { timeout: 60_000 }).toContain('end-5-flood');
  // The log's writer is behind the terminal after a flood, and what tmux has not handed it yet
  // is lost when the session ends: wait until the last line is in the file before stopping.
  await expect.poll(() => readFileSync(logFile(c.stateDir, 'sh'), 'latin1'), { timeout: 60_000 }).toContain('end-5-flood');
  c.down(['sh']);
  await signIn(page, c);
  await roleMenu(page, 'sh');
  await menuItem(page, 'Open output log').click();
  const head = logPanel(page).locator('.info-head');
  await expect(head).toContainText(/newest 1\.0 MB of 1\.[4-9] MB/);
  await expect(logText(page)).toContainText('end-5-flood');
  await logPanel(page).getByRole('button', { name: 'Show more' }).click();
  await expect(head).not.toContainText('newest'); // all of it now
  await expect(head).toContainText(/1\.[4-9] MB/);
  await expect(logPanel(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(logText(page)).toContainText('end-5-flood');
});

test('the log of two runs reads in order, and a lower panel does not lose its newest lines', async ({ page }) => {
  const c = cockpit.it;
  c.wrk(['logs', c.file, '--delete', 'sh']);
  c.up(['sh']);
  c.send('sh', 'seq 1 60 | sed s/^/one-/; echo run-$((0 + 1))-done');
  await expect.poll(() => c.pane('sh')).toContain('run-1-done');
  c.wrk(['restart', c.file, 'sh']);
  c.send('sh', 'echo two-$((1 + 1))-here');
  await expect.poll(() => readFileSync(logFile(c.stateDir, 'sh'), 'latin1')).toContain('two-2-here');
  c.down(['sh']);

  await signIn(page, c);
  await roleMenu(page, 'sh');
  await menuItem(page, 'Open output log').click();
  await expect(logText(page)).toContainText('two-2-here');
  const shown = async (): Promise<string[]> => (await logText(page).locator('> div').allTextContents()).map((row) => row.trimEnd()).filter((row) => row !== '');
  // The second run follows the first: its start line comes after the last line of the run before, not over its screen.
  const rows = await shown();
  const mark = rows.findIndex((row) => row.startsWith('--- solWrk: sh started'));
  expect(mark).toBeGreaterThan(0);
  expect(rows.slice(mark - 3, mark).join('|')).toContain('one-60|run-1-done');
  expect(rows.slice(mark + 1).join('|')).toContain('two-2-here');
  expect(rows.slice(mark + 1).join('|')).not.toContain('one-');

  // A lower panel (here: a lower window) still ends with the newest line.
  await page.setViewportSize({ width: 1500, height: 520 });
  await expect.poll(async () => (await shown()).length).toBeLessThan(rows.length);
  await expect.poll(async () => (await shown()).join('|')).toContain('two-2-here');
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect.poll(async () => (await shown()).join('|')).toContain('one-60|run-1-done');
  await expect(logText(page)).toContainText('two-2-here');
});

test('deleting a log asks first, and Cancel keeps it', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleMenu(page, 'sh');
  await menuItem(page, 'Open output log').click();
  await expect(logText(page)).toContainText('two-2-here');
  await logPanel(page).getByRole('button', { name: 'Delete log…' }).click();
  await expect(confirmBox(page)).toContainText('Delete the output log of sh?');
  await expect(confirmBox(page)).toContainText('cannot be brought back');
  await confirmBox(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox(page)).toBeHidden();
  expect(existsSync(logFile(c.stateDir, 'sh'))).toBe(true);

  await logPanel(page).getByRole('button', { name: 'Delete log…' }).click();
  await answer(page, 'Delete log');
  await expect(toast(page)).toContainText('Deleted the output log of sh.');
  await expect(logPanel(page)).toContainText('sh has no output log.');
  await expect(logPanel(page)).toContainText('This workload has output_log on: the log starts when the role is next started or restarted.');
  await expect(logPanel(page).getByRole('button', { name: 'Delete log…' })).toBeDisabled();
  expect(existsSync(logFile(c.stateDir, 'sh'))).toBe(false);
  await roleMenu(page, 'sh');
  await expect(menuItem(page, 'Open output log (none)')).toBeDisabled();
});

test('the Config form has the two rows of the output log, and saving them changes the workload file', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await railButton(page, 'Config').click();
  await page.getByRole('navigation', { name: 'Configuration files' }).locator('.cfg-workload').getByRole('button', { name: /^e2e/ }).click();
  const main = page.locator('.cfg-main');
  await expect(main.locator('.cfg-head .path')).toContainText('workload.yaml');
  const keep = main.getByLabel('Keep a log of what each role prints');
  const size = main.getByLabel('Output log size');
  await expect(keep).toBeChecked();
  await expect(main.locator('.cfg-row').filter({ hasText: 'output_log' }).first()).toContainText('On: the terminal output of this workload\'s roles is kept on disk.');
  await expect(size).toHaveValue('');
  await expect(size).toHaveAttribute('placeholder', '4096'); // the default, not written in the file
  const save = main.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();

  await size.fill('12'); // below the least size
  await expect(main.getByRole('alert')).toContainText('output_log_max_kb');
  await expect(save).toBeDisabled();
  expect(c.readWorkload()).not.toContain('output_log_max_kb');

  await size.fill('128');
  await expect(main.getByText('The file is valid.')).toBeVisible();
  await save.click();
  await expect(toast(page)).toContainText('Running roles keep their settings until they are restarted.');
  expect(c.readWorkload()).toMatch(/^output_log_max_kb: 128$/m);
  await expect(workloadRow(page, 'e2e').locator('.log-badge')).toHaveAttribute('title', /at most 128 kB per role/);

  await keep.uncheck();
  await expect(main.locator('.cfg-head .tag.warn')).toHaveText('not saved');
  await save.click();
  await expect(main.locator('.cfg-head .tag.warn')).toHaveCount(0); // saved: the page shows the file as it is on disk
  expect(c.readWorkload()).toMatch(/^output_log: false$/m);
  await railButton(page, 'Workloads').click();
  await expect(workloadRow(page, 'e2e').locator('.log-badge')).toHaveCount(0); // off, and nothing is logged
});
