// Notifications: the switch, the count in the tab title and the browser notification while
// the tab is in the background, for a role that exits by itself or starts to need you; and
// nothing for a deliberate stop.
//
// Headless Chromium has no second window to give the keyboard to, and Playwright keeps every
// page "focused". So the one thing set by hand here is what `document.hasFocus()` answers;
// the page's own code decides everything else. The Notification constructor is the browser's
// real one, wrapped only to write down what was shown.
import { expect, test, type Page } from '@playwright/test';
import { useCockpit, type Cockpit } from '../support/cockpit.js';
import { answer, menuItem, roleMenu, roleRow, signIn, terminal, toast } from '../support/ui.js';

const cockpit = useCockpit('notify');

interface Shown { title: string; body: string; tag: string }
declare global {
  interface Window { e2eBackground: boolean; e2eShown: Shown[]; e2eNotices: Notification[] }
}

async function open(page: Page, c: Cockpit): Promise<void> {
  await page.addInitScript(() => {
    window.e2eBackground = false;
    window.e2eShown = [];
    window.e2eNotices = [];
    Document.prototype.hasFocus = () => !window.e2eBackground;
    const Real = window.Notification;
    if (typeof Real === 'function') {
      window.Notification = class extends Real {
        constructor(title: string, options?: NotificationOptions) {
          super(title, options);
          window.e2eShown.push({ title, body: options?.body ?? '', tag: options?.tag ?? '' });
          window.e2eNotices.push(this);
        }
      };
    }
  });
  await signIn(page, c);
  for (const role of ['mgr', 'wrk-alpha', 'sh']) await expect(roleRow(page, role)).toHaveAttribute('data-runtime', 'up');
}
const toBackground = (page: Page): Promise<void> => page.evaluate(() => { window.e2eBackground = true; window.dispatchEvent(new Event('blur')); });
const comeBack = (page: Page): Promise<void> => page.evaluate(() => { window.e2eBackground = false; window.dispatchEvent(new Event('focus')); });
const shown = (page: Page): Promise<Shown[]> => page.evaluate(() => window.e2eShown);
const notify = (page: Page) => page.locator('header button.notify');
/** Draw the menu Claude asks a permission with into the agent's terminal (the fake `claude` echoes it). */
function ask(c: Cockpit): void {
  for (const line of ['Do you want to proceed?', '❯ 1. Yes', '  2. No']) c.send('mgr', line);
}

test.beforeEach(() => {
  const c = cockpit.it;
  c.wrk(['restart', c.file, 'mgr']); // a clean screen: no question from the test before
  c.up(['wrk-alpha', 'sh']); // started, or started again after it exited
});

test.describe('with the browser permission', () => {
  test.use({ permissions: ['notifications'] });

  test('the switch turns on and off, says what it does, and is remembered over a reload', async ({ page }) => {
    await open(page, cockpit.it);
    expect(await page.evaluate(() => Notification.permission)).toBe('granted');
    await expect(notify(page)).toHaveText('notify: off');
    await expect(notify(page)).toHaveAttribute('aria-pressed', 'false');
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: on');
    await expect(notify(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(toast(page)).toContainText('Notifications are on: a browser notification and a count in the tab title');
    await page.reload();
    await expect(notify(page)).toHaveText('notify: on');
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: off');
    await page.reload();
    await expect(notify(page)).toHaveText('notify: off');
  });

  test('in the background, a role that exits and one that needs you are counted in the title and shown as notifications', async ({ page }) => {
    const c = cockpit.it;
    await open(page, c);
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: on');
    await expect(page).toHaveTitle('solWrk cockpit');

    await toBackground(page);
    c.send('sh', 'exit 5');
    await expect(page).toHaveTitle('(1) solWrk cockpit');
    expect(await shown(page)).toEqual([
      { title: 'sh exited (status 5) · e2e', body: 'The session is kept: its last screen can still be read.', tag: `solwrk:${c.terminalId('sh')}` },
    ]);

    ask(c);
    await expect(page).toHaveTitle('(2) solWrk cockpit');
    expect((await shown(page))[1]).toEqual({ title: 'mgr needs you · e2e', body: 'Do you want to proceed?', tag: `solwrk:${c.terminalId('mgr')}` });
    await expect(roleRow(page, 'mgr')).toContainText('needs you');
    await expect(page.locator('header .needs-badge')).toHaveText('1 waiting for you');

    // Coming back takes the count off; a click on a notification would have opened the role.
    await comeBack(page);
    await expect(page).toHaveTitle('solWrk cockpit');
    await page.evaluate(() => window.e2eNotices[1].onclick?.(new Event('click')));
    await expect(terminal(page, c, 'mgr')).toBeVisible();
    expect(await shown(page)).toHaveLength(2);
  });

  test('a stop or a restart you asked for, and a `wrk down` from a shell, tell nothing', async ({ page }) => {
    const c = cockpit.it;
    await open(page, c);
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: on');
    await toBackground(page);

    await roleMenu(page, 'wrk-alpha');
    await menuItem(page, 'Restart role…').click();
    await answer(page, 'Restart');
    await expect(toast(page)).toContainText('Restart: done');
    await roleMenu(page, 'wrk-alpha');
    await menuItem(page, 'Stop role…').click();
    await answer(page, 'Stop');
    await expect(roleRow(page, 'wrk-alpha')).toHaveAttribute('data-runtime', 'missing');
    c.down(['sh']);
    await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'missing');
    // The page has taken in every one of these changes (the rows show them), and told none.
    await expect(page).toHaveTitle('solWrk cockpit');
    expect(await shown(page)).toEqual([]);
  });

  test('nothing is told while you look at the cockpit, nor with the switch off', async ({ page }) => {
    const c = cockpit.it;
    await open(page, c);
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: on');
    c.send('sh', 'exit 4'); // in the foreground
    await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'exited');
    await expect(page).toHaveTitle('solWrk cockpit');

    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: off');
    await toBackground(page);
    c.send('wrk-alpha', 'x'); // the agent takes a line …
    c.tmux(['send-keys', '-t', '=e2e__wrk-alpha:', 'C-d']); // … and ends at the end of its input
    await expect(roleRow(page, 'wrk-alpha')).toHaveAttribute('data-runtime', 'exited');
    await expect(page).toHaveTitle('solWrk cockpit');
    expect(await shown(page)).toEqual([]);
  });
});

test.describe('without the browser permission', () => {
  test('the switch says "title only", and the count in the title still works', async ({ page }) => {
    const c = cockpit.it;
    await open(page, c);
    await notify(page).click();
    await expect(notify(page)).toHaveText('notify: title only');
    await expect(notify(page)).toHaveClass(/warn/);
    await expect(toast(page)).toContainText('Notifications are on, but only as a count in the tab title.');
    await toBackground(page);
    c.send('sh', 'exit 2');
    await expect(page).toHaveTitle('(1) solWrk cockpit');
    expect(await shown(page)).toEqual([]); // no notification was even tried
    await comeBack(page);
    await expect(page).toHaveTitle('solWrk cockpit');
  });
});
