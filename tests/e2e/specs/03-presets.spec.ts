// Built-in layouts: apply one, reload, and get the same arrangement back.
import { expect, test } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { expectSamePlaces, menuItem, panelBoxes, screenOf, signIn, storedLayout, tab, terminal, workloadMenu, workloadRow } from '../support/ui.js';

const cockpit = useCockpit('presets', { up: true });
const ids = (c: { terminalId(role: string): string }, ...roles: string[]): string[] => roles.map((r) => c.terminalId(r)).sort();

test('the first visit lays the running roles out as "Manager focus"', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  for (const role of ['mgr', 'wrk-alpha', 'sh']) await expect(terminal(page, c, role)).toBeVisible();
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0); // not running: not laid out
  const boxes = await panelBoxes(page);
  const mgr = boxes[c.terminalId('mgr')];
  const alpha = boxes[c.terminalId('wrk-alpha')];
  const sh = boxes[c.terminalId('sh')];
  expect(mgr.x).toBeLessThan(alpha.x); // the lead on the left, the others stacked on the right
  expect(alpha.x).toBe(sh.x);
  expect(alpha.y).toBeLessThan(sh.y);
  expect(mgr.width).toBeGreaterThan(alpha.width);
});

test('a preset from the bottom bar is applied, stored, and comes back after a reload', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await page.locator('footer').getByRole('button', { name: 'Worker grid', exact: true }).click();
  // The pinned manager and one cell per front, running or not; the shell is not part of it.
  for (const role of ['mgr', 'wrk-alpha', 'wrk-beta']) await expect(terminal(page, c, role)).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expect(terminal(page, c, 'wrk-beta')).toContainText('not running');
  await expect.poll(async () => (await storedLayout(c)).panels).toEqual(ids(c, 'mgr', 'wrk-alpha', 'wrk-beta'));
  const before = await panelBoxes(page);
  expect(Object.keys(before).sort()).toEqual(ids(c, 'mgr', 'wrk-alpha', 'wrk-beta'));

  await page.reload();
  await expect(page.locator('header .link')).toHaveText('live');
  for (const role of ['mgr', 'wrk-alpha', 'wrk-beta']) await expect(terminal(page, c, role)).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expectSamePlaces(page, before);
  // Attached again, to the same session. Not the first line of its output: in the narrow
  // cell of the grid a long line wraps, and tmux then moves the top line into its history.
  await expect(screenOf(page, c, 'mgr')).toContainText('name=e2e-mgr');
});

test('"All" shows every running role, "Knowledge" the lead with the board and the state folders', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await page.locator('footer').getByRole('button', { name: 'All', exact: true }).click();
  for (const role of ['mgr', 'wrk-alpha', 'sh']) await expect(terminal(page, c, role)).toBeVisible();
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);

  await page.locator('footer').getByRole('button', { name: 'Knowledge', exact: true }).click();
  await expect(terminal(page, c, 'mgr')).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expect(tab(page, 'board · e2e')).toBeVisible();
  await expect(tab(page, 'findings · e2e')).toBeVisible();
  await expect(tab(page, 'reports · e2e')).toBeVisible();
  await expect(page.getByText('The ledger is empty.')).toBeVisible();
  await expect.poll(async () => (await storedLayout(c)).panels).toEqual([`board:e2e`, 'files:e2e/findings', 'files:e2e/reports', c.terminalId('mgr')].sort());
  await page.reload();
  await expect(tab(page, 'board · e2e')).toBeVisible();
  await expect(tab(page, 'findings · e2e')).toBeVisible();
  await expect(terminal(page, c, 'mgr')).toBeVisible();
});

test('the workload menu applies a layout too, by a right-click on the workload', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await page.locator('footer').getByRole('button', { name: 'All', exact: true }).click();
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await workloadRow(page, 'e2e').click({ button: 'right' });
  await menuItem(page, 'Layout: Worker grid').click();
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  // The same entries behind the ⋯ button.
  await workloadMenu(page, 'e2e');
  await menuItem(page, 'Layout: Manager focus').click();
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);
});
