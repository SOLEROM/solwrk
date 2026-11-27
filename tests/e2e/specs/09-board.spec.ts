// The board: sort in three states, the status, owner and front filters, the search, the
// "N of M" count, Clear, and a live update while a filter is on.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit, type Cockpit } from '../support/cockpit.js';
import { signIn, storedLayout, tab } from '../support/ui.js';

const cockpit = useCockpit('board');

test.beforeAll(() => {
  const c = cockpit.it;
  c.task('t1', { title: 'Fix login', status: 'open', owner: 'ann', target: 'alpha', priority: 1, objective: 'users cannot sign in' });
  c.task('t2', { title: 'Write docs', status: 'open', owner: 'bob', target: 'beta', priority: 3 });
  c.task('t3', { title: 'Add logs', status: 'claimed', owner: 'ann', target: 'alpha', priority: 2, objective: 'more logs for the login' });
  c.task('t4', { title: 'Old cleanup', status: 'done', owner: 'bob', target: 'beta', priority: 5 });
  c.task('t5', { title: 'Zebra task', status: 'blocked', target: 'alpha', priority: 4 });
  c.task('t6', { title: 'Alpha review', status: 'open', priority: 2 });
});

const panel = (page: Page): Locator => page.locator('.info-panel').filter({ has: page.locator('table.board, .board-head') });
/** The ids of the rows shown, top to bottom. */
const ids = (page: Page): Promise<string[]> => panel(page).locator('table.board tbody tr:not(.detail) td:nth-child(3)').allTextContents();
const header = (page: Page, column: string): Locator => panel(page).locator('th').filter({ has: page.getByRole('button', { name: column, exact: true }) });
const status = (page: Page, name: string): Locator => panel(page).locator('.board-head button.status').filter({ hasText: new RegExp(` ${name}$`) });
const count = (page: Page): Locator => panel(page).locator('.board-count');
const search = (page: Page): Locator => panel(page).getByLabel('Search id, title and objective');
const BOARD_ORDER = ['t1', 't3', 't6', 't2', 't5', 't4']; // by priority, then status by name

async function openBoard(page: Page, c: Cockpit): Promise<void> {
  await signIn(page, c);
  await page.locator('.row.leaf').filter({ hasText: /^board$/ }).click();
  await expect(tab(page, 'board · e2e')).toBeVisible();
  await expect.poll(() => ids(page)).toHaveLength(6);
}

test('a column sorts ascending, then descending, then not at all', async ({ page }) => {
  await openBoard(page, cockpit.it);
  expect(await ids(page)).toEqual(BOARD_ORDER);
  await expect(count(page)).toHaveCount(0); // nothing is filtered
  await expect(panel(page).getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0);

  await header(page, 'id').getByRole('button').click();
  await expect(header(page, 'id')).toHaveAttribute('aria-sort', 'ascending');
  expect(await ids(page)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
  await header(page, 'id').getByRole('button').click();
  await expect(header(page, 'id')).toHaveAttribute('aria-sort', 'descending');
  expect(await ids(page)).toEqual(['t6', 't5', 't4', 't3', 't2', 't1']);
  await header(page, 'id').getByRole('button').click();
  await expect(header(page, 'id')).toHaveAttribute('aria-sort', 'none');
  expect(await ids(page)).toEqual(BOARD_ORDER);

  // status sorts in the order of status_enum, and a task without an owner is last both ways.
  await header(page, 'status').getByRole('button').click();
  expect(await ids(page)).toEqual(['t1', 't6', 't2', 't3', 't5', 't4']);
  await header(page, 'owner').getByRole('button').click();
  await expect(header(page, 'status')).toHaveAttribute('aria-sort', 'none'); // one column at a time
  expect(await ids(page)).toEqual(['t1', 't3', 't2', 't4', 't6', 't5']);
  await header(page, 'owner').getByRole('button').click();
  expect(await ids(page)).toEqual(['t2', 't4', 't1', 't3', 't6', 't5']);
  await panel(page).getByRole('button', { name: 'Clear', exact: true }).click(); // a sort alone can be cleared too
  expect(await ids(page)).toEqual(BOARD_ORDER);
  await expect(header(page, 'owner')).toHaveAttribute('aria-sort', 'none');
});

test('status buttons, the owner list and the front list filter together, with a count and Clear', async ({ page }) => {
  await openBoard(page, cockpit.it);
  await expect(status(page, 'open')).toHaveText('3 open');
  await status(page, 'open').click();
  await expect(status(page, 'open')).toHaveAttribute('aria-pressed', 'true');
  expect(await ids(page)).toEqual(['t1', 't6', 't2']);
  await expect(count(page)).toHaveText('3 of 6 tasks');
  await status(page, 'done').click(); // several statuses can be on
  expect(await ids(page)).toEqual(['t1', 't6', 't2', 't4']);
  await expect(count(page)).toHaveText('4 of 6 tasks');
  await expect(status(page, 'open')).toHaveText('3 open'); // the counts stay those of the whole board

  const owner = panel(page).getByLabel('Filter by owner');
  await expect(owner.locator('option')).toHaveText(['owner: all', 'ann (2)', 'bob (2)', '(none) (2)']);
  await owner.selectOption({ label: 'bob (2)' });
  expect(await ids(page)).toEqual(['t2', 't4']);
  await expect(count(page)).toHaveText('2 of 6 tasks');
  await owner.selectOption({ label: '(none) (2)' }); // tasks nobody owns
  expect(await ids(page)).toEqual(['t6']);
  await owner.selectOption({ label: 'owner: all' });

  const front = panel(page).getByLabel('Filter by target'); // the workload's front field
  await expect(front.locator('option')).toHaveText(['target: all', 'alpha (3)', 'beta (2)', '(none) (1)']);
  await front.selectOption({ label: 'alpha (3)' });
  expect(await ids(page)).toEqual(['t1']); // open or done, and alpha
  await expect(count(page)).toHaveText('1 of 6 tasks');
  await status(page, 'open').click();
  await expect(panel(page).locator('.board-none')).toContainText('No task matches'); // done and alpha: none
  await expect(count(page)).toHaveText('0 of 6 tasks');
  await panel(page).getByRole('button', { name: 'Clear filters' }).click();
  expect(await ids(page)).toEqual(BOARD_ORDER);
  await expect(count(page)).toHaveCount(0);
  await expect(front).toHaveValue('*');
  await expect(status(page, 'done')).toHaveAttribute('aria-pressed', 'false');
});

test('the search finds every word in id, title or objective; Esc empties it', async ({ page }) => {
  await openBoard(page, cockpit.it);
  await search(page).fill('login');
  expect(await ids(page)).toEqual(['t1', 't3']); // a title, and an objective that is not a column
  await expect(count(page)).toHaveText('2 of 6 tasks');
  await search(page).fill('LOGS add'); // both words, any order, any case
  expect(await ids(page)).toEqual(['t3']);
  await search(page).fill('t5');
  expect(await ids(page)).toEqual(['t5']);
  await search(page).fill('bob'); // the owner is not searched
  await expect(panel(page).locator('.board-none')).toContainText('No task matches search "bob"');

  await search(page).press('Escape');
  await expect(search(page)).toHaveValue('');
  expect(await ids(page)).toEqual(BOARD_ORDER);
  await expect(tab(page, 'board · e2e')).toBeVisible(); // Esc emptied the box and closed nothing

  // A row opens to the fields that are not columns.
  await panel(page).locator('table.board tbody tr').filter({ hasText: 'Fix login' }).click();
  await expect(panel(page).locator('tr.detail')).toContainText('users cannot sign in');
});

test('the view is kept over a reload, and the board updates live while it is filtered', async ({ page }) => {
  const c = cockpit.it;
  await openBoard(page, c);
  await status(page, 'open').click();
  await header(page, 'id').getByRole('button').click();
  await header(page, 'id').getByRole('button').click();
  expect(await ids(page)).toEqual(['t6', 't2', 't1']);
  await expect.poll(async () => (await storedLayout(c)).panels).toContain('board:e2e'); // the open panel is stored a moment after it opened

  await page.reload();
  await expect.poll(() => ids(page)).toEqual(['t6', 't2', 't1']);
  await expect(count(page)).toHaveText('3 of 6 tasks');
  await expect(status(page, 'open')).toHaveAttribute('aria-pressed', 'true');
  await expect(header(page, 'id')).toHaveAttribute('aria-sort', 'descending');

  // A new open task appears in the filtered, sorted view by itself; the totals follow.
  c.task('t7', { title: 'Brand new', status: 'open', priority: 1 });
  await expect.poll(() => ids(page)).toEqual(['t7', 't6', 't2', 't1']);
  await expect(count(page)).toHaveText('4 of 7 tasks');
  await expect(status(page, 'open')).toHaveText('4 open');
  // A task that leaves the filter goes from the view.
  c.task('t2', { status: 'done' });
  await expect.poll(() => ids(page)).toEqual(['t7', 't6', 't1']);
  await expect(count(page)).toHaveText('3 of 7 tasks');
  await expect(status(page, 'done')).toHaveText('2 done');

  await panel(page).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(() => ids(page)).toHaveLength(7);
  expect(await page.evaluate(() => window.localStorage.getItem('solwrk.board.e2e'))).toBeNull(); // the default view is not stored
  // Put the board back as the other tests of this file expect it.
  c.task('t2', { status: 'open' });
  c.task('t7', { status: 'dropped' });
});
