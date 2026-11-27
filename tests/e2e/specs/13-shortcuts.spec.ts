// Keyboard shortcuts and the command palette: from a terminal, without taking anything away
// from it; rebinding on the Config page; the keyboard drawings of the manual.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit, type Cockpit } from '../support/cockpit.js';
import { expectSamePlaces, focusTerminal, panelBoxes, railButton, roleRow, screenOf, signIn, tab, terminal, toast } from '../support/ui.js';

const cockpit = useCockpit('keys', { up: true });

const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const goToRole = (page: Page): Locator => page.getByRole('dialog', { name: 'Go to role' });
const cursorIn = (page: Page, c: Cockpit, role: string): Locator => terminal(page, c, role).locator('.xterm-helper-textarea');

async function openAt(page: Page, c: Cockpit, role = 'sh'): Promise<void> {
  await signIn(page, c);
  await page.locator('footer').getByRole('button', { name: 'Manager focus', exact: true }).click(); // mgr left; wrk-alpha over sh on the right
  for (const r of ['mgr', 'wrk-alpha', 'sh']) await expect(terminal(page, c, r)).toBeVisible();
  await focusTerminal(page, c, role);
}

test('ordinary typing, Ctrl+C and the plain Ctrl keys still reach the terminal', async ({ page }) => {
  const c = cockpit.it;
  await openAt(page, c);
  await page.keyboard.type('sleep 300');
  await page.keyboard.press('Enter');
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{pane_current_command}']).trim()).toBe('sleep');
  await page.keyboard.press('Control+c');
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{pane_current_command}']).trim()).toBe('sh'); // the interrupt arrived
  await page.keyboard.type('echo after-$((2 + 3))-interrupt');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('after-5-interrupt');

  // Ctrl+K without Shift is the terminal's own key, not the palette's: `cat -v` shows it arrived.
  await page.keyboard.type('cat -v');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Control+f');
  await page.keyboard.press('Enter');
  await expect.poll(() => c.pane('sh').split('\n').filter((line) => line.trim() === '^K^F').length).toBeGreaterThanOrEqual(1);
  await expect(palette(page)).toHaveCount(0);
  await expect(terminal(page, c, 'sh').getByLabel('Find in the history of this terminal')).toBeHidden();
  await page.keyboard.press('Control+d');
});

test('the palette opens over a focused terminal, filters, runs a command, and gives the focus back', async ({ page }) => {
  const c = cockpit.it;
  await openAt(page, c);
  await page.keyboard.type('echo palette-'); // half a command line, left waiting in the shell
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toBeVisible();
  const box = palette(page).getByRole('combobox');
  await expect(box).toBeFocused();
  await expect(palette(page).locator('.palette-foot .keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + K');
  const options = palette(page).getByRole('option');
  const all = await options.count();
  expect(all).toBeGreaterThan(20); // commands, roles, layouts

  await box.fill('zzzz-nothing');
  await expect(palette(page)).toContainText('Nothing matches.');
  await box.fill('panel');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  const some = await options.count();
  expect(some).toBeGreaterThan(2);
  expect(some).toBeLessThan(all);
  await box.press('ArrowDown'); // the arrows choose …
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(options.first()).toHaveAttribute('aria-selected', 'false');
  await box.press('ArrowUp');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await box.fill('left menu');
  await expect(options.first()).toContainText('Collapse or expand the left menu');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await box.press('Enter'); // … and Enter runs
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator('.app')).toHaveClass(/collapsed/);
  await expect(cursorIn(page, c, 'sh')).toBeFocused(); // back where it was

  // What was typed into the palette went nowhere else: the command line is as it was left.
  await page.keyboard.type('$((6 * 7))');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('palette-42');

  // Esc closes it, and so does the combo that opened it; the focus comes back both times.
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(cursorIn(page, c, 'sh')).toBeFocused();
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toHaveCount(0);
  await expect(cursorIn(page, c, 'sh')).toBeFocused();

  // A click on a row runs it too: unfold the menu again.
  await page.keyboard.press('Control+Shift+K');
  await palette(page).getByRole('combobox').fill('left menu');
  await palette(page).getByRole('option').first().click();
  await expect(page.locator('.app')).not.toHaveClass(/collapsed/);
});

test('every default shortcut works from a terminal, and none of them reaches the shell', async ({ page }) => {
  const c = cockpit.it;
  await openAt(page, c);
  const before = await panelBoxes(page);
  await page.keyboard.type('echo keys-'); // stays on the command line through all of it

  // Ctrl+Shift+arrows: the next and the previous panel, around the end.
  await page.keyboard.press('Control+Shift+ArrowRight');
  await expect(cursorIn(page, c, 'mgr')).toBeFocused(); // after the last panel comes the first
  await expect(roleRow(page, 'mgr')).toHaveClass(/focused/);
  await page.keyboard.press('Control+Shift+ArrowRight');
  await expect(cursorIn(page, c, 'wrk-alpha')).toBeFocused();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect(cursorIn(page, c, 'sh')).toBeFocused();

  // Ctrl+Shift+M: maximize, and back.
  await page.keyboard.press('Control+Shift+M');
  await expect(terminal(page, c, 'mgr')).toBeHidden();
  await expect.poll(async () => (await panelBoxes(page))[c.terminalId('sh')].width).toBeGreaterThan(before[c.terminalId('sh')].width + 300);
  await page.keyboard.press('Control+Shift+M');
  await expectSamePlaces(page, before);

  // Ctrl+Shift+F: the find bar of this terminal.
  const find = terminal(page, c, 'sh').getByLabel('Find in the history of this terminal');
  await page.keyboard.press('Control+Shift+F');
  await expect(find).toBeFocused();
  await find.press('Escape');
  await expect(cursorIn(page, c, 'sh')).toBeFocused();

  // Ctrl+Shift+G: the board, which takes the focus away from the terminal.
  await page.keyboard.press('Control+Shift+G');
  await expect(tab(page, 'board · e2e')).toBeVisible();
  await expect(page.getByText('The ledger is empty.')).toBeVisible();
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(0); // no terminal has the keyboard now

  // Ctrl+Shift+O: go to a role by name.
  await page.keyboard.press('Control+Shift+O');
  await expect(goToRole(page)).toBeVisible();
  await goToRole(page).getByRole('combobox').fill('sh');
  await expect(goToRole(page).getByRole('option').first()).toContainText('sh');
  await page.keyboard.press('Enter');
  await expect(goToRole(page)).toHaveCount(0);
  await expect(cursorIn(page, c, 'sh')).toBeFocused();

  // Ctrl+Shift+H: hide the focused panel; the role stays up.
  await page.keyboard.press('Control+Shift+H');
  await expect(terminal(page, c, 'sh')).toHaveCount(0);
  await expect(roleRow(page, 'sh')).toContainText('hidden');
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');

  // The command line in the shell is untouched: none of the presses above arrived there.
  await roleRow(page, 'sh').click();
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('$((1 + 1))');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('keys-2');
  expect(c.pane('sh').split('\n').map((line) => line.trim())).toContain('keys-2');
});

test('no shortcut acts behind a dialog', async ({ page }) => {
  const c = cockpit.it;
  await openAt(page, c);
  await page.locator('footer').getByRole('button', { name: 'Save layout…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Layouts of e2e' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+Shift+K');
  await page.keyboard.press('Control+Shift+H');
  await dialog.getByLabel('Name for the current arrangement').fill('still here'); // the dialog took the keys in its order
  await expect(palette(page)).toHaveCount(0);
  await expect(terminal(page, c, 'sh')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the manual draws the shortcuts on a keyboard', async ({ page }) => {
  const c = cockpit.it;
  await openAt(page, c);
  await page.keyboard.press('Control+Shift+K');
  await palette(page).getByRole('combobox').fill('Help: keyboard shortcuts');
  await page.keyboard.press('Enter');
  const manual = page.locator('.markdown.manual');
  await expect(page.locator('.help-path')).toHaveText('help/guide/shortcuts.md');
  await expect(manual.getByRole('heading', { level: 1 })).toHaveText('Keyboard shortcuts');
  const drawings = manual.locator('svg.kbd-svg');
  await expect(drawings.first()).toBeVisible();
  expect(await drawings.count()).toBeGreaterThanOrEqual(2);
  await expect(manual.locator('figure.kbd-fig figcaption').first()).toHaveText('The default shortcuts: hold Ctrl and Shift');
  const first = drawings.first();
  await expect(first).toHaveAttribute('aria-label', /^Keyboard drawing\. .*Ctrl\+Shift\+K: /);
  for (const key of ['K', 'O', 'M', 'H', 'F', 'G']) await expect(first.locator('g.k.hit').filter({ hasText: new RegExp(`^${key}`) })).toHaveCount(1);
  await expect(first.locator('g.k.hold')).not.toHaveCount(0); // the held modifiers are drawn too
  const size = await first.boundingBox();
  expect(size!.width).toBeGreaterThan(400);
  expect(size!.height).toBeGreaterThan(100);
  await expect(manual.locator('pre code.language-keyboard')).toHaveCount(0); // drawn, not left as a code block
});

test('a shortcut recorded on the Config page counts after Save, without a reload; Reset all brings the defaults back', async ({ page }) => {
  const c = cockpit.it;
  const file = join(c.configDir, 'shortcuts.yaml');
  await openAt(page, c);
  await railButton(page, 'Config').click();
  await page.getByRole('navigation', { name: 'Configuration files' }).getByRole('button', { name: /^Keyboard shortcuts/ }).click();
  const main = page.locator('.cfg-main');
  await expect(main).toContainText('All commands are on their defaults.');
  const row = main.locator('[data-command="palette.open"]');
  await expect(row.locator('.keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + K');

  await row.getByRole('button', { name: 'Record new' }).click();
  await expect(row.getByRole('status')).toContainText('Press the new combo for Command palette');
  await page.keyboard.press('Control+Shift+F'); // taken by another command
  await expect(row.getByRole('status')).toContainText('is the shortcut of "Find in the terminal".');
  await expect(row.getByRole('button', { name: /Move it here/ })).toBeVisible();
  await row.getByRole('button', { name: 'Record another' }).click();
  await page.keyboard.press('k'); // no Ctrl, Alt or Super: it would swallow typing
  await expect(row.getByRole('status')).toContainText('Press another.');
  await page.keyboard.press('Control+Shift+Y');
  await expect(row.locator('.keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + Y');
  await expect(row.locator('.tag.warn')).toHaveText('changed');
  await expect(main).toContainText('1 command changed.');
  await expect(main.locator('.cfg-head .tag.warn')).toHaveText('not saved');

  // Recorded is not saved: the old combo is still the one in force.
  expect(existsSync(file)).toBe(false);
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);

  await main.getByRole('button', { name: 'Create', exact: true }).click(); // the file did not exist yet
  await expect(toast(page)).toContainText('The change is in force.');
  expect(readFileSync(file, 'utf8')).toMatch(/palette\.open:\s*(\[\s*)?Ctrl\+Shift\+Y/);
  await expect(page.locator('footer .keys-hint .keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + Y'); // the bottom bar follows

  // In a terminal, with no reload in between: the new combo opens the palette, the old one is the terminal's again.
  await railButton(page, 'Workloads').click();
  await focusTerminal(page, c, 'mgr'); // the fake agent echoes lines: a `cat`
  await page.keyboard.press('Control+Shift+Y');
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).locator('.palette-foot .keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + Y');
  await page.keyboard.press('Escape');
  await expect(cursorIn(page, c, 'mgr')).toBeFocused();
  await page.keyboard.press('Control+Shift+K');
  await page.keyboard.type('after the old combo');
  await page.keyboard.press('Enter');
  await expect.poll(() => c.pane('mgr')).toContain('after the old combo');
  await expect(palette(page)).toHaveCount(0);

  // The manual's own list of the shortcuts in force names the change.
  await page.keyboard.press('Control+Shift+Y');
  await palette(page).getByRole('combobox').fill('Help: keyboard shortcuts');
  await page.keyboard.press('Enter');
  await expect(page.locator('.markdown.manual svg.kbd-svg[aria-label*="Ctrl+Shift+Y: "]')).not.toHaveCount(0);

  // Reset all takes every change out of the file; after Save the defaults are in force again.
  await page.keyboard.press('Control+Shift+Y');
  await palette(page).getByRole('combobox').fill('Change keyboard shortcuts');
  await page.keyboard.press('Enter');
  await expect(main.locator('[data-command="palette.open"] .keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + Y');
  await main.getByRole('button', { name: 'Reset all' }).click();
  await expect(main).toContainText('All commands are on their defaults.');
  await main.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(main.locator('.cfg-head .tag.warn')).toHaveCount(0);
  await expect(page.locator('footer .keys-hint .keys')).toHaveAttribute('aria-label', 'Ctrl + Shift + K');
  await page.keyboard.press('Control+Shift+K');
  await expect(palette(page)).toBeVisible();
  expect(readFileSync(file, 'utf8')).not.toContain('palette.open');
});
