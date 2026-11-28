// The frame of the config forms: sections as cards, fields that use the width of the panel,
// a list of the sections that jumps to them, and a search that keeps the matching settings.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { railButton, signIn, tab } from '../support/ui.js';

const cockpit = useCockpit('configform');

const panel = (page: Page): Locator => page.locator('.info-panel.wl-cfg');
const nav = (scope: Locator): Locator => scope.getByRole('navigation', { name: 'Sections of this file' });
const section = (scope: Locator, title: string): Locator => scope.locator('.cfg-section').filter({ has: scope.page().locator('.cfg-section-head h3', { hasText: new RegExp(`^${title}$`) }) });
const role = (scope: Locator, id: string): Locator => scope.locator('.cfg-card').filter({ has: scope.page().locator('summary b', { hasText: new RegExp(`^${id}$`) }) });
/** A picture for a person to look at, when SOLWRK_E2E_SHOTS names a folder. */
const shot = async (page: Page, name: string): Promise<void> => {
  const dir = process.env.SOLWRK_E2E_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
};

async function openWorkloadFile(page: Page): Promise<void> {
  await signIn(page, cockpit.it);
  await page.getByTestId('workload-config-e2e').click();
  await expect(tab(page, 'config · e2e')).toBeVisible();
  await expect(section(panel(page), 'Workload')).toBeVisible();
}

test('the workload form: cards, wide fields, and a section list that jumps to a role', async ({ page }) => {
  await openWorkloadFile(page);
  const p = panel(page);
  await expect(nav(p).getByRole('button')).toContainText(['Workload', 'Defaults', 'Task board', 'State folders', 'Roles', 'mgr']);

  // A long text gets the width of the card, not the browser's twenty columns.
  const boot = role(p, 'mgr').getByLabel('Boot turn');
  const card = await role(p, 'mgr').boundingBox();
  const field = await boot.boundingBox();
  expect(field!.width).toBeGreaterThan(Math.min(860, card!.width) * 0.85);

  // The list brings a section into view and marks where the page is.
  await nav(p).getByRole('button', { name: /^Layout presets/ }).click();
  await expect(section(p, 'Layout presets')).toBeInViewport();
  await nav(p).getByRole('button', { name: /^mgr/ }).click();
  await expect(role(p, 'mgr').locator('summary')).toBeInViewport();
  await expect(nav(p).getByRole('button', { name: /^mgr/ })).toHaveAttribute('aria-current', 'true');
  await shot(page, 'config-form-workload');
});

test('the search keeps the settings that match, and a role found by its id keeps all its fields', async ({ page }) => {
  await openWorkloadFile(page);
  const p = panel(page);
  const search = nav(p).getByRole('searchbox');
  await search.fill('permission');
  await expect(p.locator('.cfg-row:visible .cfg-label code')).toHaveText(Array(await p.locator('.cfg-row:visible').count()).fill(/permission_mode$/));
  await expect(section(p, 'Workload')).toBeHidden();
  await expect(section(p, 'State folders')).toBeHidden();
  await expect(section(p, 'Defaults')).toBeVisible();
  await shot(page, 'config-form-search');

  await search.fill('mgr');
  await expect(role(p, 'mgr').getByLabel('Boot turn')).toBeVisible();
  await expect(role(p, 'sh')).toBeHidden();

  await search.fill('no such setting');
  await expect(p).toContainText('Nothing matches “no such setting”.');
  await search.fill('');
  await expect(section(p, 'Workload')).toBeVisible();
  await expect(section(p, 'State folders')).toBeVisible();
});

test('the app settings have the same frame, and a narrow panel drops the list but keeps the search', async ({ page }) => {
  await signIn(page, cockpit.it);
  await railButton(page, 'Config').click();
  const main = page.locator('.cfg-main');
  await expect(nav(main).getByRole('button')).toContainText(['Workloads', 'Models', 'Cockpit', 'Terminal panels', 'Network']);
  await nav(main).getByRole('searchbox').fill('model');
  await expect(section(main, 'Models')).toBeVisible();
  await expect(section(main, 'Network')).toBeHidden();
  await shot(page, 'config-form-settings');

  await page.setViewportSize({ width: 820, height: 800 });
  await expect(nav(main).getByRole('searchbox')).toBeVisible();
  await expect(nav(main).getByRole('button').first()).toBeHidden();
  await expect(section(main, 'Models')).toBeVisible();
});
