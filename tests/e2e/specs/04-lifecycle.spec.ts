// Start, stop and restart a role from its menu; the strip of a role that exited.
import { expect, test } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { answer, confirmBox, focusTerminal, menu, menuItem, roleMenu, roleRow, screenOf, signIn, terminal, toast } from '../support/ui.js';

const cockpit = useCockpit('lifecycle');
test.describe.configure({ mode: 'serial' }); // one role's life, step by step

test('start a role from its menu: it asks first, and Cancel starts nothing', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'missing');
  await roleMenu(page, 'sh');
  await expect(menuItem(page, 'Stop role…')).toBeDisabled(); // nothing to stop or restart yet
  await expect(menuItem(page, 'Restart role…')).toBeDisabled();
  await menuItem(page, 'Start role…').click();
  await expect(confirmBox(page)).toContainText('Start sh?');
  await confirmBox(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox(page)).toBeHidden();
  expect(c.sessions()).toEqual([]);

  await roleMenu(page, 'sh');
  await menuItem(page, 'Start role…').click();
  await answer(page, 'Start');
  await expect(toast(page)).toContainText('Start: done');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');
  expect(c.sessions()).toEqual(['e2e__sh']);

  await roleMenu(page, 'sh');
  await expect(menuItem(page, 'Start role…')).toBeDisabled(); // it runs
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
});

test('stop it from the menu: the panel says "not running" and offers to start it', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'sh').click();
  await focusTerminal(page, c, 'sh');
  await roleMenu(page, 'sh');
  await menuItem(page, 'Stop role…').click();
  await expect(confirmBox(page)).toContainText('Stop sh?');
  await expect(confirmBox(page)).toContainText('This ends the tmux session');
  await answer(page, 'Stop');
  await expect(toast(page)).toContainText('Stop: done');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'missing');
  await expect(roleRow(page, 'sh')).toContainText('not running');
  expect(c.sessions()).toEqual([]);

  const panel = terminal(page, c, 'sh');
  await expect(panel).toContainText('not running');
  await panel.getByRole('button', { name: 'Start role…' }).click();
  await answer(page, 'Start');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');
  await expect(panel.getByRole('button', { name: 'Start role…' })).toHaveCount(0);
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('echo back-$((3 + 4))');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('back-7');
});

test('a role that exits keeps its last screen under a strip with its status and "Restart role…"', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'sh').click();
  const panel = terminal(page, c, 'sh');
  const strip = panel.getByTestId('exited-strip');
  await expect(strip).toBeHidden();
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('echo last-words; exit 7');
  await page.keyboard.press('Enter');

  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'exited');
  await expect(roleRow(page, 'sh')).toContainText('exited 7');
  await expect(strip).toBeVisible();
  await expect(strip).toContainText('Exited (status 7)');
  await expect(strip).toContainText('the session is kept so you can read the last screen');
  await expect(screenOf(page, c, 'sh')).toContainText('last-words'); // the last screen stays readable
  // The strip takes its own room below the terminal: it covers no row of it.
  const rows = await panel.locator('.xterm-screen').boundingBox();
  const bar = await strip.boundingBox();
  expect(rows!.y + rows!.height).toBeLessThanOrEqual(bar!.y + 1);

  await strip.getByRole('button', { name: 'Restart role…' }).click();
  await expect(confirmBox(page)).toContainText('Restart sh?');
  await answer(page, 'Restart');
  await expect(toast(page)).toContainText('Restart: done');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');
  await expect(strip).toBeHidden();
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('echo again-$((5 + 4))');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('again-9');
});

test('a role that ends at once is shown as exited with its status, and the menu restarts it in the same session', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleMenu(page, 'quick');
  await menuItem(page, 'Start role…').click();
  await answer(page, 'Start');
  await expect(roleRow(page, 'quick')).toHaveAttribute('data-runtime', 'exited');
  await expect(roleRow(page, 'quick')).toContainText('exited 3');
  await roleRow(page, 'quick').click();
  await expect(terminal(page, c, 'quick').getByTestId('exited-strip')).toContainText('Exited (status 3)');
  // Its one line was printed at the size of its start; after the resize to this panel it is in the history above the screen.
  await expect(screenOf(page, c, 'quick')).toContainText('Pane is dead (status 3');
  expect(c.tmux(['capture-pane', '-p', '-S', '-', '-t', '=e2e__quick:'])).toContain('bye');

  const started = (): string => c.tmux(['display-message', '-p', '-t', '=e2e__quick:', '#{@solwrk_started}']).trim();
  const first = started();
  await roleMenu(page, 'quick');
  await menuItem(page, 'Restart role…').click();
  await answer(page, 'Restart');
  await expect(toast(page)).toContainText('Restart: done');
  await expect.poll(started).not.toBe(first);
  await expect(roleRow(page, 'quick')).toContainText('exited 3'); // it ran, and ended again
  expect(c.sessions()).toContain('e2e__quick');
});
