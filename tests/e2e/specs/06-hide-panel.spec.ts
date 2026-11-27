// Hide a panel and show it back in the same place; hidden survives a reload.
import { expect, test } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { expectSamePlaces, menuItem, panelBoxes, roleMenu, roleRow, signIn, storedLayout, terminal } from '../support/ui.js';

// quick ends at once but keeps its session, so "Manager focus" has four roles beside the lead: the fourth is a tab.
const cockpit = useCockpit('hide', { up: ['mgr', 'wrk-alpha', 'wrk-beta', 'sh', 'quick'] });

test.beforeEach(async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await page.locator('footer').getByRole('button', { name: 'Manager focus', exact: true }).click(); // every test starts from the same arrangement
  for (const role of ['mgr', 'wrk-alpha', 'wrk-beta']) await expect(terminal(page, c, role)).toBeVisible();
  await expect.poll(async () => (await storedLayout(c)).hidden).toEqual([]);
});

test('a hidden panel leaves the layout, is marked in the tree, and comes back to the cell it had', async ({ page }) => {
  const c = cockpit.it;
  const before = await panelBoxes(page);
  const id = c.terminalId('wrk-alpha');
  await roleMenu(page, 'wrk-alpha');
  await menuItem(page, 'Hide panel (keeps its place)').click();
  await expect(terminal(page, c, 'wrk-alpha')).toHaveCount(0);
  await expect(roleRow(page, 'wrk-alpha')).toContainText('hidden');
  await expect(roleRow(page, 'wrk-alpha')).toHaveAttribute('data-runtime', 'up'); // hiding stops nothing
  expect(c.sessions()).toContain('e2e__wrk-alpha');
  // The others took its room.
  await expect.poll(async () => (await panelBoxes(page))[c.terminalId('wrk-beta')].height).toBeGreaterThan(before[c.terminalId('wrk-beta')].height);
  await expect.poll(async () => (await storedLayout(c)).hidden).toEqual([id]);

  await roleMenu(page, 'wrk-alpha');
  await expect(menuItem(page, 'Hide panel (keeps its place)')).toBeDisabled();
  await menuItem(page, 'Show panel (where it was)').click();
  await expect(terminal(page, c, 'wrk-alpha')).toBeVisible();
  await expect(roleRow(page, 'wrk-alpha')).not.toContainText('hidden');
  await expectSamePlaces(page, before); // every panel where it was, at the size it had
  await expect.poll(async () => (await storedLayout(c)).hidden).toEqual([]);
});

test('hidden survives a reload, and a click on the role shows the panel where it was', async ({ page }) => {
  const c = cockpit.it;
  const before = await panelBoxes(page);
  await roleMenu(page, 'wrk-beta');
  await menuItem(page, 'Hide panel (keeps its place)').click();
  await expect.poll(async () => (await storedLayout(c)).hidden).toEqual([c.terminalId('wrk-beta')]);

  await page.reload();
  await expect(page.locator('header .link')).toHaveText('live');
  await expect(terminal(page, c, 'mgr')).toBeVisible();
  await expect(roleRow(page, 'wrk-beta')).toContainText('hidden');
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);

  await roleRow(page, 'wrk-beta').click();
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await expectSamePlaces(page, before);
});

test('a panel that was a tab comes back as the same tab of the same group', async ({ page }) => {
  const c = cockpit.it;
  // The group that holds sh and quick: their tabs in order.
  const tabsOfGroup = (): Promise<string[]> => page.evaluate(() => {
    const groups = Array.from(document.querySelectorAll('.dv-groupview'));
    const group = groups.find((g) => Array.from(g.querySelectorAll('.dv-tab')).some((t) => t.textContent?.trim() === 'sh'));
    return Array.from(group?.querySelectorAll('.dv-tab') ?? []).map((t) => t.textContent?.trim() ?? '');
  });
  await expect.poll(tabsOfGroup).toEqual(['sh', 'quick']);
  await roleMenu(page, 'sh'); // the first tab of the two
  await menuItem(page, 'Hide panel (keeps its place)').click();
  await expect.poll(tabsOfGroup).toEqual([]); // no group holds an sh tab now
  await expect(roleRow(page, 'sh')).toContainText('hidden');
  await roleRow(page, 'sh').click();
  await expect.poll(tabsOfGroup).toEqual(['sh', 'quick']); // in front of quick again, not appended
  await expect(terminal(page, c, 'sh')).toBeVisible();
});

test('the "not running" panel has its own Hide button, and a built-in layout forgets what was hidden', async ({ page }) => {
  const c = cockpit.it;
  await page.locator('footer').getByRole('button', { name: 'Worker grid', exact: true }).click();
  c.down(['wrk-beta']);
  const panel = terminal(page, c, 'wrk-beta');
  await expect(panel).toContainText('not running');
  await panel.getByRole('button', { name: 'Hide panel' }).click();
  await expect(panel).toHaveCount(0);
  await expect(roleRow(page, 'wrk-beta')).toContainText('hidden');
  await expect(roleRow(page, 'wrk-beta')).toHaveAttribute('data-runtime', 'missing');

  await page.locator('footer').getByRole('button', { name: 'Manager focus', exact: true }).click();
  await expect(roleRow(page, 'wrk-beta')).not.toContainText('hidden');
  await expect.poll(async () => (await storedLayout(c)).hidden).toEqual([]);
  c.up(['wrk-beta']); // as the other tests of this file expect it
  await expect(roleRow(page, 'wrk-beta')).toHaveAttribute('data-runtime', 'up');
});
