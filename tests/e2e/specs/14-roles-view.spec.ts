// The roles view: the definition of every role, from the tree and from the palette, with the
// boot turn and the prompt filled in, and the way to the workload's config panel.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { signIn, tab, toast } from '../support/ui.js';

const cockpit = useCockpit('rolesview');
const SHOT = process.env.SOLWRK_E2E_SHOT; // a file to save a picture of the panel to, when set

const panel = (page: Page): Locator => page.locator('.info-panel.roles');
const card = (page: Page, id: string): Locator => page.getByTestId(`role-def-${id}`);
const fact = (page: Page, id: string, name: string): Locator => card(page, id).locator('.role-facts > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd');

async function openRoles(page: Page): Promise<void> {
  await signIn(page, cockpit.it);
  await page.getByTestId('roles-view-e2e').click();
  await expect(tab(page, 'roles · e2e')).toBeVisible();
  await expect(card(page, 'mgr')).toBeVisible();
}

test('each role has a line in the table and a card with its parameters', async ({ page }) => {
  await openRoles(page);
  await expect(panel(page).locator('.roles-table tbody tr td:first-child')).toHaveText([/^\s*mgr · pin$/, /wrk-alpha$/, /wrk-beta$/, /sh$/, /quick$/]);
  await expect(fact(page, 'mgr', 'Runs as')).toContainText('claude --name e2e-mgr');
  await expect(fact(page, 'mgr', 'Permission mode')).toHaveText('acceptEdits');
  await expect(fact(page, 'mgr', 'Tools').locator('.skill-tool')).toHaveText(['Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob']);
  await expect(fact(page, 'mgr', 'Pinned')).toContainText('yes');
  await expect(fact(page, 'wrk-beta', 'Front')).toContainText('beta');
  await expect(fact(page, 'wrk-beta', 'Starts with the team')).toContainText('no');
  await expect(card(page, 'wrk-beta')).toContainText('not in the default start');
  await expect(fact(page, 'quick', 'Runs')).toHaveText('echo bye; exit 3');
  await expect(card(page, 'sh').locator('h4')).toHaveText(['Started with']); // a shell has no prompt and no boot turn
  await expect(card(page, 'mgr').locator('pre').last()).toContainText('claude --name e2e-mgr --permission-mode acceptEdits');
});

test('the prompt opens with its variables filled in', async ({ page }) => {
  await openRoles(page);
  const worker = card(page, 'wrk-alpha');
  await expect(worker.locator('.role-prompt')).toHaveCount(0);
  await worker.getByRole('button', { name: /^Show \(\d+ lines\)$/ }).click();
  await expect(worker.locator('.role-prompt')).toContainText('e2e-mgr'); // the manager's name, from {{mgr}}
  await expect(worker.locator('.role-prompt')).not.toContainText('{{');
  if (SHOT) await panel(page).screenshot({ path: SHOT });
  await worker.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(worker.locator('.role-prompt')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Show all prompts' }).click();
  await expect(panel(page).locator('.role-prompt')).toHaveCount(3);
});

test('the palette opens the view, and Edit in Config leads to the workload file', async ({ page }) => {
  await signIn(page, cockpit.it);
  await page.keyboard.press('Control+Shift+K');
  await page.keyboard.type('roles view');
  await page.keyboard.press('Enter');
  await expect(tab(page, 'roles · e2e')).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Edit in Config' }).click();
  await expect(page.locator('.info-panel.wl-cfg .info-head .path')).toContainText('workload.yaml');
});
