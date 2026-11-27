// The whole team at once (Start all, Restart all, Stop all, each with its question), the
// progress mark, the refusal of a second action, and adding and removing a front.
import { expect, test, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { answer, confirmBox, menu, menuItem, roleMenu, roleRow, signIn, tab, terminal, toast, workloadMenu, workloadRow } from '../support/ui.js';

const cockpit = useCockpit('team');
test.describe.configure({ mode: 'serial' }); // the team is started, restarted, changed and stopped in this order

const ALL = ['e2e__mgr', 'e2e__quick', 'e2e__sh', 'e2e__wrk-alpha', 'e2e__wrk-beta'];
/** Write down every text the workload's progress mark shows, from now on. */
const watchBadge = (page: Page): Promise<void> => page.evaluate(() => {
  const seen: string[] = [];
  (window as unknown as { e2eBadges: string[] }).e2eBadges = seen;
  const look = (): void => {
    const text = document.querySelector('.team-badge')?.textContent;
    if (text && seen[seen.length - 1] !== text) seen.push(text);
  };
  new MutationObserver(look).observe(document.querySelector('.tree') as Node, { childList: true, subtree: true, characterData: true });
});
const badges = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { e2eBadges: string[] }).e2eBadges);

test('"Start all" asks with the roles it takes, shows its progress on the workload, and starts every role', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await workloadMenu(page, 'e2e');
  await expect(menuItem(page, 'Restart all…')).toBeDisabled(); // nothing has a session yet
  await expect(menuItem(page, 'Stop all…')).toBeDisabled();
  await expect(menuItem(page, 'Start default roles…')).toBeVisible(); // wrk-beta and quick are outside the default set
  await menuItem(page, 'Start all…').click();
  await expect(confirmBox(page)).toContainText('Start all of e2e: 5 roles?');
  await expect(confirmBox(page)).toContainText('mgr, wrk-alpha, wrk-beta, sh, quick');
  await expect(confirmBox(page)).toContainText('2 of them are outside the default set of wrk up.');
  await confirmBox(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox(page)).toBeHidden();
  expect(c.sessions()).toEqual([]);

  await watchBadge(page);
  await workloadMenu(page, 'e2e');
  await menuItem(page, 'Start all…').click();
  await answer(page, 'Start all');
  await expect(toast(page)).toContainText('Start all of e2e: 5 roles started.');
  await expect(workloadRow(page, 'e2e').locator('.team-badge')).toHaveCount(0); // the mark goes when the action has ended
  // The mark counted the roles as the runner reported them.
  const seen = await badges(page);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((text) => text === 'starting…' || /^starting [0-5]\/5$/.test(text))).toBe(true);
  expect(seen.some((text) => /^starting [1-5]\/5$/.test(text))).toBe(true);
  expect(c.sessions()).toEqual(ALL);
  for (const role of ['mgr', 'wrk-alpha', 'wrk-beta', 'sh']) await expect(roleRow(page, role)).toHaveAttribute('data-runtime', 'up');
  await expect(roleRow(page, 'quick')).toHaveAttribute('data-runtime', 'exited');
  await workloadMenu(page, 'e2e');
  await expect(menuItem(page, 'Restart all…')).toBeEnabled();
  await page.keyboard.press('Escape');
});

test('a second team-wide action on the same workload is refused while one runs', async () => {
  const c = cockpit.it;
  const [first, second] = await Promise.all([
    c.api('POST', '/api/workloads/e2e/team', { verb: 'restart' }),
    c.api('POST', '/api/workloads/e2e/team', { verb: 'down' }),
  ]);
  expect([first.status, second.status].sort()).toEqual([200, 409]);
  const refused = first.status === 409 ? first : second;
  expect(refused.json.error).toMatch(/is still under way for this workload; wait until it has ended/);
  expect((await c.api('POST', '/api/workloads/e2e/team', { verb: 'sideways' })).status).toBe(400);
  c.up(['mgr', 'wrk-alpha', 'wrk-beta', 'sh', 'quick']); // whichever of the two ran: every role has a session again
  expect(c.sessions()).toEqual(ALL);
});

test('"Restart all" restarts the roles that have a session, in their sessions', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const started = (role: string): string => c.tmux(['display-message', '-p', '-t', `=e2e__${role}:`, '#{@solwrk_started}']).trim();
  const before = Object.fromEntries(['mgr', 'sh', 'quick'].map((role) => [role, started(role)]));
  await workloadRow(page, 'e2e').click({ button: 'right' }); // the same menu by a right-click
  await menuItem(page, 'Restart all…').click();
  await expect(confirmBox(page)).toContainText('Restart all of e2e: 5 roles?');
  await expect(confirmBox(page)).toContainText('The 3 Claude roles lose the conversation context');
  await answer(page, 'Restart all');
  await expect(toast(page)).toContainText('Restart all of e2e: 5 roles restarted.');
  for (const role of ['mgr', 'sh', 'quick']) expect(started(role)).not.toBe(before[role]);
  expect(c.sessions()).toEqual(ALL);
});

test('a front is added from the role menu: a bad name is refused, a good one makes the role and opens its panel', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleMenu(page, 'sh');
  await expect(menu(page).getByRole('menuitem', { name: /Add a front/ })).toHaveCount(0); // only a role with fronts has the entry
  await page.keyboard.press('Escape');
  await roleMenu(page, 'wrk-alpha');
  await menuItem(page, 'Add a front to wrk…').click();
  const dialog = page.getByRole('dialog', { name: 'Add a front to wrk' });
  await expect(dialog).toContainText('wrk has the fronts alpha, beta.');
  const name = dialog.getByLabel('Name of the front');
  const add = dialog.getByRole('button', { name: 'Add and start' });
  await expect(name).toBeFocused();
  await expect(add).toBeDisabled();

  await name.fill('bad name!');
  await expect(dialog).toContainText('Not a usable name: a front name is letters, digits, "-" and "_"');
  await expect(add).toBeDisabled();
  await name.fill('Alpha');
  await expect(dialog).toContainText('wrk already has the front "alpha", which differs only in capitals');
  await expect(add).toBeDisabled();
  await name.fill('beta');
  await expect(dialog).toContainText('wrk already has the front "beta"');
  await name.press('Enter'); // a refused name is not sent
  await expect(dialog).toBeVisible();
  expect(c.readWorkload()).toContain('fronts: [alpha, beta]');

  await name.fill('gamma');
  await expect(dialog).toContainText('The new one becomes the role wrk-gamma (agent e2e-wrk-gamma)');
  await add.click();
  await expect(toast(page)).toContainText('Added front gamma: wrk-gamma is in the workload file and was started.');
  await expect(dialog).toBeHidden();
  await expect(roleRow(page, 'wrk-gamma')).toHaveAttribute('data-runtime', 'up');
  await expect(tab(page, 'wrk-gamma')).toBeVisible();
  await expect(terminal(page, c, 'wrk-gamma').locator('.xterm-rows')).toContainText('WRK_FRONT=gamma');
  expect(c.readWorkload()).toContain('fronts: [alpha, beta, gamma]');
  expect(c.sessions()).toContain('e2e__wrk-gamma');
});

test('a front is removed from its role menu, after a question; the last one cannot be', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'wrk-gamma').click();
  await expect(terminal(page, c, 'wrk-gamma')).toBeVisible();
  await roleMenu(page, 'wrk-gamma');
  await menuItem(page, 'Remove front gamma…').click();
  await expect(confirmBox(page)).toContainText('Remove front gamma from wrk?');
  await expect(confirmBox(page)).toContainText('This first stops wrk-gamma');
  await confirmBox(page).getByRole('button', { name: 'Cancel' }).click();
  expect(c.sessions()).toContain('e2e__wrk-gamma');

  await roleMenu(page, 'wrk-gamma');
  await menuItem(page, 'Remove front gamma…').click();
  await answer(page, 'Remove front');
  await expect(toast(page)).toContainText('Removed front gamma: wrk-gamma is stopped and no longer in the workload file.');
  await expect(roleRow(page, 'wrk-gamma')).toHaveCount(0);
  await expect(terminal(page, c, 'wrk-gamma')).toHaveCount(0); // its panel went with it
  expect(c.readWorkload()).toContain('fronts: [alpha, beta]');
  expect(c.sessions()).not.toContain('e2e__wrk-gamma');

  await roleMenu(page, 'wrk-beta');
  await menuItem(page, 'Remove front beta…').click();
  await answer(page, 'Remove front');
  await expect(roleRow(page, 'wrk-beta')).toHaveCount(0);
  await roleMenu(page, 'wrk-alpha');
  await expect(menuItem(page, 'Remove front alpha… (the last one)')).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(c.readWorkload()).toContain('fronts: [alpha]');
});

test('"Stop all" asks, then ends every session', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await workloadMenu(page, 'e2e');
  await menuItem(page, 'Stop all…').click();
  await expect(confirmBox(page)).toContainText('Stop all of e2e: 4 roles?');
  await expect(confirmBox(page)).toContainText('This ends the tmux session of 4 roles of e2e: mgr, wrk-alpha, sh, quick.');
  await answer(page, 'Stop all');
  await expect(toast(page)).toContainText('Stop all of e2e: 4 roles stopped.');
  expect(c.sessions()).toEqual([]);
  for (const role of ['mgr', 'wrk-alpha', 'sh', 'quick']) await expect(roleRow(page, role)).toHaveAttribute('data-runtime', 'missing');
  await workloadMenu(page, 'e2e');
  await expect(menuItem(page, 'Stop all…')).toBeDisabled();
  await expect(menuItem(page, 'Remove from the menu…')).toBeEnabled(); // nothing runs: it could be taken off the menu
});
