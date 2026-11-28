// The model source: Claude Code or a local model, chosen in the app settings and per
// workload; the roles then pick a model from the list of that source. The local model
// server is a stand-in started here, so the lists do not depend on this host.
import { mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { railButton, signIn, toast } from '../support/ui.js';

const cockpit = useCockpit('models');

const server = http.createServer((req, res) => {
  const found = req.url === '/api/tags';
  res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
  res.end(found ? JSON.stringify({ models: [
    { name: 'stub-coder:7b', size: 4683087561, details: { parameter_size: '7.6B' } },
    { name: 'stub-big:31b', size: 19868981791, details: { parameter_size: '31.3B' } },
  ] }) : '{}');
});
let url = '';
test.beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.close(); });

const files = (page: Page): Locator => page.getByRole('navigation', { name: 'Configuration files' });
const main = (page: Page): Locator => page.locator('.cfg-main');
/** The row of a form field, by the key shown beside its label. */
const row = (scope: Locator, key: string): Locator => scope.locator('.cfg-row').filter({ has: scope.page().locator('.cfg-label code', { hasText: new RegExp(`^${key.replace('.', '\\.')}$`) }) });
/** The workload's own config panel, opened from its tree. */
const wl = (page: Page): Locator => page.locator('.info-panel.wl-cfg');
const save = async (page: Page, scope: Locator = main(page)): Promise<void> => {
  await scope.getByRole('button', { name: /^(Save|Create)$/ }).click();
  await expect(scope.locator('.cfg-head .tag.warn, .info-head .tag.warn')).toHaveCount(0); // "not saved" is gone: the file is written
  await expect(toast(page).last()).toContainText('Saved');
};
/** A picture for a person to look at, when SOLWRK_E2E_SHOTS names a folder. */
const shot = async (page: Page, name: string, at?: Locator): Promise<void> => {
  const dir = process.env.SOLWRK_E2E_SHOTS;
  if (!dir) return;
  if (at) await at.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
};

test('the app settings choose the source and the default local model; a workload and its roles pick from that source', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await railButton(page, 'Config').click();

  // The local layer: the source, the server, then a model from the server's list.
  await files(page).locator('.cfg-local').getByRole('button', { name: /^App settings/ }).click();
  const source = row(main(page), 'model_source');
  await expect(source.getByRole('combobox')).toHaveValue('');
  await expect(source).toContainText('Not set here: Claude Code applies');
  await source.getByRole('combobox').selectOption({ label: 'Local model' });
  await row(main(page), 'local_model_url').getByRole('textbox').fill(url);
  await save(page); // the lists are read from the address that is saved
  const model = row(main(page), 'local_model').getByRole('combobox');
  await expect(model.locator('option')).toContainText(['not set here (no default local model)', 'stub-big:31b  (31.3B, 19.9 GB)', 'stub-coder:7b  (7.6B, 4.7 GB)', 'Other… (type a name)']);
  await model.selectOption('stub-coder:7b');
  await shot(page, 'models-app-settings', source);
  await save(page);
  expect(readFileSync(join(c.configDir, 'config.yaml'), 'utf8')).toBe(`model_source: local\nlocal_model_url: ${url}\nlocal_model: stub-coder:7b\n`);

  // The workload: the source in force is the app setting; the roles list the local models.
  await railButton(page, 'Workloads').click();
  await page.getByTestId('workload-config-e2e').click();
  const defaults = row(wl(page), 'defaults.model_source');
  await expect(defaults.getByRole('combobox').locator('option')).toHaveText(['app setting (Local model)', 'Claude Code', 'Local model']);
  await expect(row(wl(page), 'defaults.model').getByRole('combobox').locator('option').first()).toHaveText('not set (stub-coder:7b, from the app settings)');
  const mgr = wl(page).locator('.cfg-card').filter({ has: page.locator('summary b', { hasText: /^mgr$/ }) });
  const mgrModel = row(mgr, 'model').getByRole('combobox');
  await expect(mgrModel.locator('option')).toContainText(['default (stub-coder:7b, from the app settings)', 'stub-big:31b', 'stub-coder:7b', 'Other…']);
  await mgrModel.selectOption('stub-big:31b');
  await shot(page, 'models-workload-local', defaults);
  await save(page, wl(page));
  expect(readFileSync(c.file, 'utf8')).toContain('model: stub-big:31b');

  // Started now, each agent is Claude Code pointed at the local server, with its model.
  c.up(['mgr', 'wrk-alpha']);
  await expect.poll(() => c.pane('mgr')).toContain(`local=${url} token=ollama`);
  expect(c.pane('mgr')).toContain('model=stub-big:31b');
  await expect.poll(() => c.pane('wrk-alpha')).toContain('model=stub-coder:7b');
  c.down();

  // This workload back on Claude Code: the lists change, and the local model left in mgr is not offered as a Claude one.
  await defaults.getByRole('combobox').selectOption({ label: 'Claude Code' });
  await expect(mgrModel.locator('option')).toContainText(['default (Claude\'s own default)', 'stub-big:31b', 'fable', 'opus', 'sonnet', 'haiku']);
  await mgrModel.selectOption('opus');
  // Other…: a name that is not in the list
  const wrk = wl(page).locator('.cfg-card').filter({ has: page.locator('summary b', { hasText: /^wrk$/ }) });
  await row(wrk, 'model').getByRole('combobox').selectOption({ label: 'Other… (type a name)' });
  await row(wrk, 'model').getByRole('textbox').fill('claude-opus-5-5');
  await shot(page, 'models-workload-claude', defaults);
  await save(page, wl(page));
  const text = readFileSync(c.file, 'utf8');
  expect(text).toContain('model_source: claude');
  expect(text).toContain('model: opus');
  expect(text).toContain('model: claude-opus-5-5');
  c.up(['mgr']);
  await expect.poll(() => c.pane('mgr')).toContain('model=opus');
  expect(c.pane('mgr')).not.toContain('local=');
  c.down();
});

test('a local server that does not answer is said so, and a model can still be typed', async ({ page }) => {
  const c = cockpit.it;
  const gone = http.createServer();
  await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done));
  const closed = `http://127.0.0.1:${(gone.address() as AddressInfo).port}`;
  await new Promise((done) => gone.close(done));
  const doc = (await c.api('GET', '/api/config/doc?layer=local&id=config.yaml')).json.data;
  expect((await c.api('PUT', '/api/config/doc', { layer: 'local', id: 'config.yaml', text: `model_source: local\nlocal_model_url: ${closed}\n`, sha: doc.sha })).status).toBe(200);

  await signIn(page, c);
  await railButton(page, 'Config').click();
  await files(page).locator('.cfg-local').getByRole('button', { name: /^App settings/ }).click();
  const model = row(main(page), 'local_model');
  await expect(model).toContainText(`The local model server at ${closed} could not be asked (nothing listens there). A model name can still be typed (Other…).`);
  await model.getByRole('combobox').selectOption({ label: 'Other… (type a name)' });
  await model.getByRole('textbox').fill('typed:1b');
  await shot(page, 'models-server-down', row(main(page), 'model_source'));
  await save(page);
  expect(readFileSync(join(c.configDir, 'config.yaml'), 'utf8')).toContain('local_model: typed:1b');
});
