// In a terminal: the find bar, a link that can be clicked, copy on a drag (plain, or with Shift), and paste on a middle click.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit, type Cockpit } from '../support/cockpit.js';
import { focusTerminal, menuItem, roleMenu, roleRow, screenOf, signIn, terminal, toast } from '../support/ui.js';

const cockpit = useCockpit('find', { up: ['sh'] });
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** Where a piece of text is drawn in a terminal: the box of its characters on the page. */
async function boxOfText(screen: Locator, text: string): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect(screen).toContainText(text);
  const box = await screen.evaluate((rows, wanted) => {
    for (const row of Array.from(rows.children)) {
      const at = (row.textContent ?? '').indexOf(wanted);
      if (at < 0) continue;
      // Walk the row's text nodes to the characters of the text.
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let seen = 0;
      let started = false;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.textContent?.length ?? 0;
        if (!started && at < seen + length) { range.setStart(node, at - seen); started = true; }
        if (started && at + wanted.length <= seen + length) { range.setEnd(node, at + wanted.length - seen); break; }
        seen += length;
      }
      const r = range.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return null;
  }, text);
  if (!box) throw new Error(`"${text}" is not on one row of the terminal`);
  return box;
}

async function openShell(page: Page, c: Cockpit): Promise<void> {
  // Every test starts on the live screen: a copy mode an earlier test left in tmux would swallow the keys.
  c.tmux(['send-keys', '-t', '=e2e__sh:', '-X', 'cancel']);
  await signIn(page, c);
  await roleRow(page, 'sh').click();
  await focusTerminal(page, c, 'sh');
}

test('the find bar searches the whole history in tmux, steps through the matches, and Esc goes back to the live screen', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  await page.keyboard.type("seq 1 300 | sed 's/^/row-/'; echo end-of-rows");
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('row-300');
  await expect(screenOf(page, c, 'sh')).not.toContainText('row-17'); // long gone from the screen

  const panel = terminal(page, c, 'sh');
  const box = panel.getByLabel('Find in the history of this terminal');
  await expect(box).toBeHidden();
  await page.keyboard.press('Control+Shift+F');
  await expect(box).toBeVisible();
  await expect(box).toBeFocused();
  const note = panel.locator('.term-find').getByRole('status');

  await box.fill('row-17');
  await box.press('Enter');
  await expect(note).toHaveText('11 matches'); // row-17 and row-170 … row-179
  await expect(screenOf(page, c, 'sh')).toContainText('row-179'); // tmux scrolled up to the newest match
  await expect(screenOf(page, c, 'sh')).not.toContainText('end-of-rows');
  await box.press('Enter'); // older
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{pane_in_mode} #{copy_cursor_line}'])).toMatch(/^1 row-178/);
  await panel.getByRole('button', { name: 'Next match, newer (Shift+Enter)' }).click();
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{copy_cursor_line}'])).toMatch(/^row-179/);

  await box.fill('no-such-text-anywhere');
  await box.press('Enter');
  await expect(note).toHaveText('no match');
  await expect(note).toHaveClass(/bad/);

  await box.press('Escape');
  await expect(box).toBeHidden();
  await expect(panel.locator('.xterm-helper-textarea')).toBeFocused();
  await expect(screenOf(page, c, 'sh')).toContainText('end-of-rows'); // the live screen again
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{pane_in_mode}']).trim()).toBe('0');
  await page.keyboard.type('echo typed-after-$((9 + 1))');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('typed-after-10');
});

test('the role menu opens the find bar too, and its × closes it', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  const panel = terminal(page, c, 'sh');
  await roleMenu(page, 'sh');
  await menuItem(page, 'Find in history…').click();
  const box = panel.getByLabel('Find in the history of this terminal');
  await expect(box).toBeFocused();
  await panel.getByRole('button', { name: 'Close and go back to the live screen (Esc)' }).click();
  await expect(box).toBeHidden();
});

/** Print a line with an address in the shell and hover it: where to click, once xterm.js has found the link. */
async function hoverLink(page: Page, c: Cockpit, url: string): Promise<{ x: number; y: number }> {
  await page.keyboard.type(`clear; printf '%s\\n' 'see ${url} for more'`);
  await page.keyboard.press('Enter');
  const screen = screenOf(page, c, 'sh');
  await expect(screen).toContainText(`see ${url} for more`);
  const box = await boxOfText(screen, `see ${url}`);
  const at = { x: box.x + box.width - 40, y: box.y + box.height / 2 }; // inside the address
  await page.mouse.move(at.x, at.y);
  await expect(terminal(page, c, 'sh').locator('.xterm-cursor-pointer')).toHaveCount(1); // the link is under the mouse
  return at;
}

test('a plain click on an http link in a terminal opens it in a new tab, which cannot reach the cockpit', async ({ page, context }) => {
  const c = cockpit.it;
  await openShell(page, c);
  const url = `${c.url}/?e2e-link=1`;
  const at = await hoverLink(page, c, url);
  const [opened] = await Promise.all([context.waitForEvent('page'), page.mouse.click(at.x, at.y)]);
  expect(opened.url()).toBe(url);
  await opened.waitForLoadState('domcontentloaded');
  expect(await opened.evaluate(() => window.opener)).toBeNull(); // noopener
  await opened.close();
});

test('a drag that ends on a link, and a Shift-click on it, open nothing', async ({ page, context }) => {
  const c = cockpit.it;
  await openShell(page, c);
  const at = await hoverLink(page, c, `${c.url}/?e2e-link=2`);
  const opened: string[] = [];
  context.on('page', (p) => opened.push(p.url()));
  await page.mouse.move(at.x - 90, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y, { steps: 5 });
  await page.mouse.up(); // released over the link: xterm.js reports it like a click
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  // Both are handled in the page at the release of the button; the shell answering after them proves they are done.
  await focusTerminal(page, c, 'sh');
  c.tmux(['send-keys', '-t', '=e2e__sh:', '-X', 'cancel']); // the drag was a selection for tmux
  await page.keyboard.type('echo still-$((1 + 1))-here');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('still-2-here');
  expect(opened).toEqual([]);
  expect(context.pages()).toHaveLength(1);
});

test('a Shift-drag selects in the terminal and puts the selection on the clipboard', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  await page.keyboard.type("clear; printf '%s\\n' 'take copy-me-12345 along'");
  await page.keyboard.press('Enter');
  const screen = screenOf(page, c, 'sh');
  const box = await boxOfText(screen, 'copy-me-12345');
  const y = box.y + box.height / 2;
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(toast(page)).toContainText('Copied 13 characters');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('copy-me-12345');
});

test('a plain drag selects in tmux and puts the selection on the clipboard; a middle click pastes it', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  await page.keyboard.type("clear; printf '%s\\n' 'take drag-me-67890 along'");
  await page.keyboard.press('Enter');
  const screen = screenOf(page, c, 'sh');
  const box = await boxOfText(screen, 'drag-me-67890');
  const y = box.y + box.height / 2;
  // tmux counts presses inside its double-click time (300 ms) together, whatever the button. A
  // test is that fast, a hand is not: let the click that gave the terminal the focus grow old.
  await page.waitForTimeout(400);
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 8 });
  await page.mouse.up();
  await expect(toast(page)).toContainText('Copied 13 characters');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('drag-me-67890');
  // The release of the button ended the selection: the pane is on its live screen again.
  await expect.poll(() => c.tmux(['display-message', '-p', '-t', '=e2e__sh:', '#{pane_in_mode}']).trim()).toBe('0');

  await page.keyboard.type('clear; echo pasted-');
  await page.waitForTimeout(400); // the same for the press that began the drag
  await page.mouse.click(box.x + 1, y, { button: 'middle' });
  // A browser on Linux may add a paste of its own to the click: it must not arrive a second time.
  await terminal(page, c, 'sh').locator('.xterm-helper-textarea').evaluate((area) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'from-the-browser');
    area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.keyboard.type('-end');
  await page.keyboard.press('Enter');
  await expect(screen).toContainText('pasted-drag-me-67890-end');
});

test('a program in a terminal cannot write the clipboard, and a paste by the keyboard still arrives', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  await page.evaluate(() => navigator.clipboard.writeText('mine-before'));
  // "stolen" as base64, in a clipboard sequence the program prints itself: tmux does not pass it on.
  await page.keyboard.type("clear; printf '\\033]52;c;c3RvbGVu\\007'; echo printed-$((4 + 4))");
  await page.keyboard.press('Enter');
  const screen = screenOf(page, c, 'sh');
  await expect(screen).toContainText('printed-8');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('mine-before');

  await page.keyboard.type('echo got-');
  await terminal(page, c, 'sh').locator('.xterm-helper-textarea').evaluate((area) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'by-keyboard');
    area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.keyboard.press('Enter');
  await expect(screen).toContainText('got-by-keyboard');
});

test('"Copy screen" and "Copy attach command" of the role menu fill the clipboard', async ({ page }) => {
  const c = cockpit.it;
  await openShell(page, c);
  await page.keyboard.type('clear; echo screen-$((20 + 3))-marker');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('screen-23-marker');
  await roleMenu(page, 'sh');
  await menuItem(page, 'Copy screen').click();
  await expect(toast(page)).toContainText('Copied the screen of sh');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('screen-23-marker');

  await roleMenu(page, 'sh');
  await menuItem(page, 'Copy attach command').click();
  await expect(toast(page)).toContainText('Copied: wrk attach e2e sh');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('wrk attach e2e sh');
});
