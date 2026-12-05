// Named layouts: save, apply, rename, replace with a second question, delete; the name rules.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { expectSamePlaces, menuItem, panelBoxes, signIn, terminal, toast } from '../support/ui.js';

const cockpit = useCockpit('layouts', { up: true });
// Wide enough for the bottom bar to hold a button per layout: in a narrow window the bar keeps
// its hints and leaves the layouts to "Manage (n)…" (the last test looks at that).
test.use({ viewport: { width: 1900, height: 900 } });
test.describe.configure({ mode: 'serial' }); // the layouts are kept by the backend: each test goes on from the one before

const bar = (page: Page): Locator => page.locator('footer');
const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Layouts of e2e' });
const preset = (page: Page, name: string): Promise<void> => bar(page).getByRole('button', { name, exact: true }).click();
const row = (page: Page, name: string): Locator => dialog(page).locator('.layout-list li').filter({ hasText: name });

test('the name is checked while typing, and a good one saves the arrangement as it is', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await preset(page, 'Worker grid');
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('No named layouts yet.');
  const name = dialog(page).getByLabel('Name for the current arrangement');
  const save = dialog(page).getByRole('button', { name: 'Save as new' });
  await expect(name).toBeFocused();
  await expect(save).toBeDisabled(); // nothing typed yet

  await name.fill('manager FOCUS'); // a built-in layout's name, whatever the capitals: not an error, but not "Save as new"
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await expect(dialog(page)).toContainText('"Manager focus" is a built-in layout.');
  await expect(save).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Replace built-in "Manager focus"…' })).toBeEnabled();
  await name.fill('x'.repeat(41));
  await expect(dialog(page).getByRole('alert')).toHaveText('The name is too long: at most 40 characters.');
  await expect(save).toBeDisabled();
  await name.fill('   ');
  await expect(save).toBeDisabled();

  await name.fill('  Review  board ');
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await name.press('Enter');
  await expect(toast(page)).toContainText('Layout "Review board" saved for e2e'); // trimmed, inner blanks made one
  await expect(dialog(page)).toBeHidden();
  await expect(bar(page).getByRole('button', { name: 'Review board', exact: true })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Manage (1)…' })).toBeVisible();
  expect((await c.api('GET', '/api/named-layouts/e2e')).json.data.map((l: { name: string }) => l.name)).toEqual(['Review board']);
});

test('a click on its button brings the saved arrangement back, also after a reload', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await preset(page, 'Worker grid');
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  const grid = await panelBoxes(page);
  await preset(page, 'All');
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('header .link')).toHaveText('live');
  await bar(page).getByRole('button', { name: 'Review board', exact: true }).click(); // kept by the backend, not by the page
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expectSamePlaces(page, grid);
});

test('rename: a taken name is refused, a free one moves the layout to it', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await preset(page, 'All');
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  await dialog(page).getByLabel('Name for the current arrangement').fill('Everything');
  await dialog(page).getByRole('button', { name: 'Save as new' }).click();
  await expect(toast(page)).toContainText('Layout "Everything" saved for e2e');

  await bar(page).getByRole('button', { name: 'Manage (2)…' }).click();
  await row(page, 'Review board').getByRole('button', { name: 'Rename' }).click();
  const to = dialog(page).getByLabel('New name for Review board');
  await expect(to).toBeFocused();
  await to.fill('everything');
  await expect(dialog(page).getByRole('alert')).toHaveText('A layout named "Everything" already exists.');
  await expect(dialog(page).locator('li.editing').getByRole('button', { name: 'Rename' })).toBeDisabled();
  await to.fill('Daily');
  await to.press('Enter');
  await expect(row(page, 'Daily')).toBeVisible();
  await expect(row(page, 'Review board')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(bar(page).getByRole('button', { name: 'Daily', exact: true })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Review board', exact: true })).toHaveCount(0);
});

test('saving under a name that exists never overwrites by itself: it asks on the row, and Cancel keeps the old one', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await preset(page, 'Manager focus'); // not what "Daily" holds (the worker grid)
  await expect(terminal(page, c, 'sh')).toBeVisible();
  const focus = await panelBoxes(page);
  const stored = async (): Promise<string[]> =>
    Object.keys((await c.api('GET', '/api/named-layouts/e2e/layout?name=Daily')).json.data.panels).sort();
  const grid = [c.terminalId('mgr'), c.terminalId('wrk-alpha'), c.terminalId('wrk-beta')].sort();
  expect(await stored()).toEqual(grid);

  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  await dialog(page).getByLabel('Name for the current arrangement').fill('daily');
  await expect(dialog(page)).toContainText('A layout named "Daily" exists. Replacing it is asked once more below.');
  await dialog(page).getByRole('button', { name: 'Replace "Daily"…' }).click();
  await expect(row(page, 'Daily')).toContainText('Replace Daily with the arrangement as it is now? What it holds is lost.');
  expect(await stored()).toEqual(grid); // asked, nothing written
  await row(page, 'Daily').getByRole('button', { name: 'Cancel' }).click();
  await expect(row(page, 'Daily').getByRole('button', { name: 'Apply' })).toBeVisible();
  expect(await stored()).toEqual(grid);

  await row(page, 'Daily').getByRole('button', { name: 'Replace' }).click();
  await row(page, 'Daily').getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(toast(page)).toContainText('Layout "Daily" replaced with the current arrangement');
  await expect.poll(stored).toEqual([c.terminalId('mgr'), c.terminalId('sh'), c.terminalId('wrk-alpha')].sort());

  // "Apply" in the list shows it and closes the dialog.
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await preset(page, 'Worker grid');
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await bar(page).getByRole('button', { name: 'Manage (2)…' }).click();
  await row(page, 'Daily').getByRole('button', { name: 'Apply' }).click();
  await expect(dialog(page)).toBeHidden();
  await expectSamePlaces(page, focus);
});

test('the button of a layout has a right-click menu, and delete asks first', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const button = bar(page).getByRole('button', { name: 'Everything', exact: true });
  await button.click({ button: 'right' });
  await expect(menuItem(page, 'Apply "Everything"')).toBeVisible();
  await expect(menuItem(page, 'Replace with the current arrangement…')).toBeVisible();
  await expect(menuItem(page, 'Rename…')).toBeVisible();
  await menuItem(page, 'Delete…').click();
  await expect(row(page, 'Everything')).toContainText('Delete Everything? It cannot be brought back.');
  await row(page, 'Everything').getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toContainText('2 of 30');

  await row(page, 'Everything').getByRole('button', { name: 'Delete' }).click();
  await row(page, 'Everything').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('Layout "Everything" deleted');
  await expect(row(page, 'Everything')).toHaveCount(0);
  await expect(dialog(page)).toContainText('1 of 30');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(button).toHaveCount(0);
  await expect(bar(page).getByRole('button', { name: 'Manage (1)…' })).toBeVisible();
  expect((await c.api('GET', '/api/named-layouts/e2e')).json.data.map((l: { name: string }) => l.name)).toEqual(['Daily']);
});

test('a named layout keeps its hidden panels, and applying it hides them again', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await preset(page, 'Manager focus');
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await page.getByTestId('role-sh').click({ button: 'right' });
  await menuItem(page, 'Hide panel (keeps its place)').click();
  await expect(page.getByTestId('role-sh')).toContainText('hidden');
  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  await dialog(page).getByLabel('Name for the current arrangement').fill('Without shell');
  await dialog(page).getByRole('button', { name: 'Save as new' }).click();
  await expect(toast(page)).toContainText('Layout "Without shell" saved for e2e');

  await preset(page, 'All'); // a built-in layout: nothing hidden
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await expect(page.getByTestId('role-sh')).not.toContainText('hidden');
  await bar(page).getByRole('button', { name: 'Without shell', exact: true }).click();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expect(page.getByTestId('role-sh')).toContainText('hidden');
});

test('a layout saved under a built-in layout\'s name takes its button, after a question; deleting it brings the built-in back', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const names = async (): Promise<string[]> => (await c.api('GET', '/api/named-layouts/e2e')).json.data.map((l: { name: string }) => l.name);
  const focus = bar(page).getByRole('button', { name: 'Manager focus', exact: true });
  await expect(focus).not.toHaveClass(/replaced/);
  await preset(page, 'Worker grid'); // mgr and the two workers: not what the built-in "Manager focus" shows (it has the shell)
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  const grid = await panelBoxes(page);

  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  await dialog(page).getByLabel('Name for the current arrangement').fill('manager focus');
  await dialog(page).getByRole('button', { name: 'Replace built-in "Manager focus"…' }).click();
  await expect(dialog(page).locator('.ask-builtin')).toContainText('in place of the built-in Manager focus for e2e?');
  expect(await names()).toEqual(['Daily', 'Without shell']); // asked, nothing written
  await dialog(page).locator('.ask-builtin').getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page).locator('.ask-builtin')).toHaveCount(0);
  expect(await names()).toEqual(['Daily', 'Without shell']);
  await dialog(page).getByRole('button', { name: 'Replace built-in "Manager focus"…' }).click();
  await dialog(page).locator('.ask-builtin').getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(toast(page)).toContainText('Layout "Manager focus" saved for e2e: it replaces the built-in one');
  await expect(dialog(page)).toBeHidden();
  expect(await names()).toEqual(['Daily', 'Without shell', 'Manager focus']); // under the built-in's own spelling

  // One button, the built-in's, now marked; no second one among the user's layouts.
  await expect(focus).toHaveCount(1);
  await expect(focus).toHaveClass(/replaced/);
  await expect(bar(page).locator('.named-layout')).toHaveCount(2);
  await preset(page, 'All');
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await focus.click();
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expectSamePlaces(page, grid);

  // The built-in arrangement is still there, one right-click away.
  await focus.click({ button: 'right' });
  await menuItem(page, 'Apply the built-in layout').click();
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);

  await bar(page).getByRole('button', { name: 'Manage (3)…' }).click();
  await expect(row(page, 'Manager focus')).toContainText('replaces built-in');
  await page.keyboard.press('Escape');
  await focus.click({ button: 'right' });
  await menuItem(page, 'Bring the built-in back…').click();
  await expect(row(page, 'Manager focus')).toContainText('the built-in layout takes its button again.');
  await row(page, 'Manager focus').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toast(page)).toContainText('Layout "Manager focus" deleted: the built-in one is back');
  await page.keyboard.press('Escape');
  await expect(focus).not.toHaveClass(/replaced/);
  expect(await names()).toEqual(['Daily', 'Without shell']);
  await preset(page, 'Worker grid');
  await expect(terminal(page, c, 'wrk-beta')).toBeVisible();
  await focus.click();
  await expect(terminal(page, c, 'sh')).toBeVisible(); // the built-in arrangement again
  await expect(terminal(page, c, 'wrk-beta')).toHaveCount(0);

  // The buttons under the name field: one per layout, to save the current arrangement over it, with the same questions.
  await bar(page).getByRole('button', { name: 'Save layout…' }).click();
  const over = dialog(page).getByRole('group', { name: 'Save over a layout' });
  const field = dialog(page).getByLabel('Name for the current arrangement');
  await expect(over.locator('.chip.built-in')).toHaveText(['Manager focus', 'Worker grid', 'All', 'Knowledge']);
  await expect(over.locator('.chip:not(.built-in)')).toHaveText(['Daily', 'Without shell']);
  await over.getByRole('button', { name: 'Save over Worker grid' }).click();
  await expect(field).toHaveValue('Worker grid');
  await expect(dialog(page).locator('.ask-builtin')).toContainText('in place of the built-in Worker grid for e2e?');
  await over.getByRole('button', { name: 'Save over Daily' }).click(); // one of the user's: asked on its row
  await expect(field).toHaveValue('Daily');
  await expect(dialog(page).locator('.ask-builtin')).toHaveCount(0);
  await expect(row(page, 'Daily')).toContainText('Replace Daily with the arrangement as it is now?');
  await expect(over.getByRole('button', { name: 'Save over Daily' })).toHaveAttribute('aria-pressed', 'true');
  await row(page, 'Daily').getByRole('button', { name: 'Cancel' }).click();
  await field.fill('Brand new'); // a name of no layout: none of them is marked, and it is saved as new
  await expect(over.locator('.chip.on')).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Save as new' })).toBeEnabled();
  await page.keyboard.press('Escape');
  expect(await names()).toEqual(['Daily', 'Without shell']);

  // The same question from the built-in button itself.
  await focus.click({ button: 'right' });
  await menuItem(page, 'Replace with the current arrangement…').click();
  await expect(dialog(page).locator('.ask-builtin')).toContainText('in place of the built-in Manager focus for e2e?');
  await dialog(page).locator('.ask-builtin').getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  expect(await names()).toEqual(['Daily', 'Without shell']);
});

test('a narrow window keeps the bar\'s hints: the layouts are then reached through "Manage (n)…" only', async ({ page }) => {
  const c = cockpit.it;
  await page.setViewportSize({ width: 1100, height: 800 });
  await signIn(page, c);
  await expect(bar(page).getByRole('button', { name: 'Manage (2)…' })).toBeVisible();
  await expect(bar(page).locator('.named-layout')).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Manage (2)…' }).click();
  await expect(row(page, 'Daily')).toBeVisible();
  await expect(row(page, 'Without shell')).toBeVisible();
});
