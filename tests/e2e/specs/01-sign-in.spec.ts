// Sign in: the link of run.sh, the token by hand, and the refusal without it.
import { expect, test } from '@playwright/test';
import { TOKEN, useCockpit } from '../support/cockpit.js';
import { roleRow, signIn, workloadRow } from '../support/ui.js';

const cockpit = useCockpit('signin');

test('the backend refuses a request without the token, with a wrong one, and from a foreign origin', async () => {
  const c = cockpit.it;
  expect((await c.api('GET', '/api/workloads', undefined, { token: null })).status).toBe(401);
  expect((await c.api('GET', '/api/workloads', undefined, { token: 'not-the-token' })).status).toBe(401);
  expect((await c.api('GET', `/api/workloads?token=${TOKEN}`, undefined, { token: null })).status).toBe(401); // never taken from the address
  expect((await c.api('GET', '/api/workloads')).status).toBe(200);
  expect((await c.api('PUT', '/api/menu', { open: null }, { origin: 'http://127.0.0.1:1' })).status).toBe(403);
});

test('a browser without the token is asked for it and sees no workload', async ({ page }) => {
  const refused: number[] = [];
  page.on('response', (res) => { if (new URL(res.url()).pathname.startsWith('/api/')) refused.push(res.status()); });
  await page.goto(cockpit.it.url);
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('header .chip')).toContainText('signed out');
  await expect(workloadRow(page, 'e2e')).toHaveCount(0);
  expect(refused.filter((status) => status === 200)).toEqual([]); // nothing was answered

  // A wrong token is refused by the backend: the dialog is back, and the token is not kept.
  await dialog.getByLabel('Access token').fill('wrong-token-wrong-token-wrong-token-1234');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('header .chip')).toContainText('signed out');
  expect(await page.evaluate(() => window.localStorage.getItem('solwrk.token'))).toBeNull();
  expect(refused).toContain(401);

  // The right one, pasted by hand.
  await page.getByRole('dialog', { name: 'Sign in' }).getByLabel('Access token').fill(TOKEN);
  await page.getByRole('dialog', { name: 'Sign in' }).getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('header .chip')).toContainText('signed in');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(workloadRow(page, 'e2e')).toBeVisible();
});

test('the sign-in link signs in, takes the token out of the address, and a reload stays signed in', async ({ page }) => {
  await signIn(page, cockpit.it);
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(() => document.cookie)).toBe(''); // the token is never a cookie
  await expect(roleRow(page, 'mgr')).toBeVisible();
  await expect(roleRow(page, 'mgr')).toHaveAttribute('data-runtime', 'missing');
  await page.reload();
  await expect(page.locator('header .chip')).toContainText('signed in');
  await expect(page.locator('header .link')).toHaveText('live');
  await expect(roleRow(page, 'wrk-alpha')).toBeVisible();
});

test('a WebSocket without the token is refused', async ({ page }) => {
  await page.goto(cockpit.it.url); // same origin, no token
  const opened = await page.evaluate(() => new Promise<string>((done) => {
    const ws = new WebSocket(`ws://${window.location.host}/ws/events`, ['solwrk', 'solwrk.auth.nope']);
    ws.onopen = () => done('open');
    ws.onerror = () => done('refused');
  }));
  expect(opened).toBe('refused');
});
