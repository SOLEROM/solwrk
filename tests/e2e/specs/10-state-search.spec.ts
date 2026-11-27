// Search across the state folders: results, the click through to the line, the note when a
// result is cut, no matches, and the search running again when a folder changes.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit, type Cockpit } from '../support/cockpit.js';
import { signIn, tab } from '../support/ui.js';

const lines = (n: number, text: (i: number) => string): string => Array.from({ length: n }, (_, i) => text(i + 1)).join('\n') + '\n';
const files: Record<string, string> = {
  'ops/findings/alpha.md': '# Alpha\n\nFirst line.\nThe needle is here, in findings.\n\nLast line.\n',
  'ops/findings/deep/notes.txt': lines(60, (i) => (i === 42 ? 'another NEEDLE on line forty-two' : `filler ${i}`)),
  'ops/reports/r1.md': '# Report one\n\nA paragraph.\n\nThis report holds the needle too.\n',
  // Twenty-five matching lines in one file: more than are shown of one file.
  'ops/reports/many.txt': lines(25, (i) => `crowd line ${i}`),
};
// Twelve files of twenty lines each: more matching lines than a search shows in all.
for (let f = 1; f <= 12; f++) files[`ops/findings/bulk/b${String(f).padStart(2, '0')}.txt`] = lines(20, (i) => `flood ${f}-${i}`);

const cockpit = useCockpit('search', { files });

const panel = (page: Page): Locator => page.locator('.info-panel.files:visible');
const box = (page: Page): Locator => panel(page).getByLabel('Search all state folders of this workload');
const summary = (page: Page): Locator => panel(page).locator('.search-sum');

async function openFindings(page: Page, c: Cockpit): Promise<void> {
  await signIn(page, c);
  await page.locator('.row.leaf').filter({ hasText: /^findingsops\/findings$/ }).click();
  await expect(tab(page, 'findings · e2e')).toBeVisible();
  await expect(panel(page).locator('.file').first()).toBeVisible();
}

test('a search lists the matching lines of every state folder, by folder and file', async ({ page }) => {
  await openFindings(page, cockpit.it);
  await box(page).fill('n');
  await expect(summary(page)).toHaveText('Type at least 2 characters.');
  await box(page).fill('needle');
  await expect(summary(page)).toHaveText('3 matching lines in 3 files'); // case ignored: NEEDLE counts
  const inFindings = panel(page).getByRole('region', { name: 'Matches in findings' });
  const inReports = panel(page).getByRole('region', { name: 'Matches in reports' });
  await expect(inFindings.locator('.search-path')).toHaveText([/^alpha\.md1$/, /^deep\/notes\.txt1$/]);
  await expect(inReports.locator('.search-path')).toHaveText([/^r1\.md1$/]);
  await expect(inFindings.locator('.search-hit').first()).toContainText('The needle is here, in findings.');
  await expect(inFindings.locator('.search-hit mark')).toHaveText(['needle', 'NEEDLE']); // the hit is marked, as it is written in the file
  await expect(panel(page).locator('.search-cut')).toHaveCount(0); // a whole result has no note

  // "Files" leaves the search; the folder's file list is back.
  await panel(page).getByRole('button', { name: 'Files' }).click();
  await expect(box(page)).toHaveValue('');
  await expect(panel(page).locator('.file').filter({ hasText: 'alpha.md' })).toBeVisible();
});

test('a click on a result opens the file at its line, also in the panel of another folder', async ({ page }) => {
  await openFindings(page, cockpit.it);
  await box(page).fill('needle');
  await box(page).press('Enter'); // at once, without the pause
  await expect(summary(page)).toHaveText('3 matching lines in 3 files');

  // In this folder: line 42 of a long file, scrolled into view.
  await panel(page).getByTitle('Open findings/deep/notes.txt at line 42').click();
  await expect(panel(page).locator('.file-view .info-head')).toContainText('deep/notes.txt');
  await expect(panel(page).locator('.file-view .info-head')).toContainText('source, line 42');
  const at = panel(page).locator('.src-line.at');
  await expect(at).toHaveAttribute('aria-current', 'location');
  await expect(at.locator('.ln')).toHaveText('42');
  await expect(at.locator('mark')).toHaveText('NEEDLE');
  await expect(at).toBeInViewport();

  // In the other folder: its panel opens as a tab, on that file and line, and the results stay.
  await panel(page).getByTitle('Open reports/r1.md at line 5').click();
  await expect(tab(page, 'reports · e2e')).toBeVisible();
  await expect(panel(page).locator('.info-head .path').first()).toHaveText('reports/');
  await expect(panel(page).locator('.file-view .info-head')).toContainText('r1.md');
  await expect(panel(page).locator('.file-view .info-head')).toContainText('source, line 5');
  await expect(panel(page).locator('.src-line.at')).toContainText('This report holds the needle too.');
  await expect(summary(page)).toHaveText('3 matching lines in 3 files');
  await expect(panel(page).locator('.search-hit.sel')).toContainText('This report holds the needle too.'); // the opened result is marked

  // Markdown is shown as source at a line; one button goes back to the rendered page.
  await panel(page).getByRole('button', { name: 'Show rendered' }).click();
  await expect(panel(page).locator('.file-view .markdown h1')).toHaveText('Report one');
  await expect(panel(page).locator('.src-line')).toHaveCount(0);
});

test('a result that is cut says so: per file, and in all', async ({ page }) => {
  await openFindings(page, cockpit.it);
  await box(page).fill('crowd line');
  await expect(summary(page)).toHaveText('20+ matching lines in 1 file');
  await expect(panel(page).locator('.search-cut')).toHaveText('Only the first 20 matching lines of a file are shown.');
  await expect(panel(page).locator('.search-hit')).toHaveCount(20);
  await expect(panel(page).locator('.search-more')).toHaveText('more matching lines in this file are not shown');
  await expect(panel(page).locator('.search-path')).toHaveText(/many\.txt20\+$/);

  await box(page).fill('flood');
  await expect(summary(page)).toHaveText('200+ matching lines in 10 files');
  await expect(panel(page).locator('.search-cut')).toContainText('Only the first 200 matching lines are shown; search for something narrower.');
  await expect(panel(page).locator('.search-hit')).toHaveCount(200);
});

test('no match says where it looked; Esc clears; a new file is found without searching again', async ({ page }) => {
  const c = cockpit.it;
  await openFindings(page, c);
  await box(page).fill('zebra-crossing');
  await expect(summary(page)).toHaveText('no matches');
  await expect(panel(page).locator('.search-results .note')).toHaveText('No line holds zebra-crossing in findings/, reports/.'); // the quotes around the text are drawn by the page's style
  await expect(panel(page).locator('.search-hit')).toHaveCount(0);

  c.writeFile('ops/reports/late.md', 'Written later.\nA zebra-crossing appears.\n');
  await expect(summary(page)).toHaveText('1 matching line in 1 file'); // the folder changed: the search ran again by itself
  await expect(panel(page).getByTitle('Open reports/late.md at line 2')).toBeVisible();

  await box(page).press('Escape');
  await expect(box(page)).toHaveValue('');
  await expect(panel(page).locator('.search-results')).toHaveCount(0);
  await expect(panel(page).locator('.file').filter({ hasText: 'alpha.md' })).toBeVisible();
  await expect(tab(page, 'findings · e2e')).toBeVisible(); // Esc cleared the box and closed nothing
});
