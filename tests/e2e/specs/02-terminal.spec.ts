// Open a role, type, and see the output: in a shell and in an agent (the fake `claude`).
import { expect, test } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { focusTerminal, roleRow, screenOf, signIn, tab, terminal } from '../support/ui.js';

const cockpit = useCockpit('terminal', { up: true });

test('a click on a role opens its terminal; what is typed runs there and its output is shown', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'sh').click();
  await expect(tab(page, 'sh')).toBeVisible();
  await expect(roleRow(page, 'sh')).toHaveAttribute('data-runtime', 'up');
  await focusTerminal(page, c, 'sh');
  await page.keyboard.type('echo e2e-$((40 + 2))-typed');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'sh')).toContainText('e2e-42-typed'); // the output, not the echo of the keys
  // It really ran in the role's tmux session, not in the page.
  await expect.poll(() => c.pane('sh')).toContain('e2e-42-typed');
});

test('an agent shows how it was launched, and takes typing', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'mgr').click();
  await expect(screenOf(page, c, 'mgr')).toContainText('FAKE-CLAUDE');
  await expect(screenOf(page, c, 'mgr')).toContainText('name=e2e-mgr');
  await focusTerminal(page, c, 'mgr');
  await page.keyboard.type('hello from the browser');
  await page.keyboard.press('Enter');
  await expect.poll(() => c.pane('mgr').split('\n').filter((line) => line.trim() === 'hello from the browser').length).toBe(2); // typed, and echoed by the program
});

test('input goes to the focused panel only, and output written elsewhere arrives', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'sh').click();
  await roleRow(page, 'wrk-alpha').click();
  await focusTerminal(page, c, 'wrk-alpha');
  await page.keyboard.type('only-for-alpha');
  await page.keyboard.press('Enter');
  await expect(screenOf(page, c, 'wrk-alpha')).toContainText('only-for-alpha');
  await expect(screenOf(page, c, 'sh')).not.toContainText('only-for-alpha');
  // Output that does not come from this browser (another client of the same tmux session).
  c.send('sh', 'echo from-$((1 + 1))-outside');
  await expect(screenOf(page, c, 'sh')).toContainText('from-2-outside');
});

test('a role that is not running opens as "not running" and starts nothing', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await roleRow(page, 'wrk-beta').click();
  await expect(terminal(page, c, 'wrk-beta')).toContainText('not running');
  await expect(terminal(page, c, 'wrk-beta')).toContainText('Opening this panel started nothing');
  expect(c.sessions()).not.toContain('e2e__wrk-beta');
});
