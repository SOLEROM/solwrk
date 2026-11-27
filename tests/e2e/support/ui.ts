// What the specs do again and again in the page: sign in, find a role, a terminal, a menu.
import { expect, type Locator, type Page } from '@playwright/test';
import type { Cockpit } from './cockpit.js';

/** Open the sign-in link and wait until the cockpit is live and shows the workload. */
export async function signIn(page: Page, cockpit: Cockpit): Promise<void> {
  await page.goto(cockpit.link);
  await expect(page.locator('header .chip')).toContainText('signed in');
  await expect(page.locator('header .link')).toHaveText('live');
  await expect(workloadRow(page, cockpit.name)).toBeVisible();
}

/** A view of the left menu: Workloads, Skills, Config or Help. */
export const railButton = (page: Page, name: 'Workloads' | 'Skills' | 'Config' | 'Help'): Locator =>
  page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name, exact: true });
export const workloadRow = (page: Page, id: string): Locator => page.getByTestId(`workload-${id}`);
/** A role's row in the tree. */
export const roleRow = (page: Page, id: string): Locator => page.getByTestId(`role-${id}`);
/** A role's terminal panel. */
export const terminal = (page: Page, cockpit: Cockpit, role: string): Locator => page.getByTestId(cockpit.terminalId(role));
/** The text a terminal panel shows (xterm.js draws rows as DOM here). */
export const screenOf = (page: Page, cockpit: Cockpit, role: string): Locator => terminal(page, cockpit, role).locator('.xterm-rows');
/** The tab of a panel in the dock, by its title. */
export const tab = (page: Page, title: string): Locator => page.locator('.dv-tab', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
/** The context menu. An open submenu lies inside it, so its entries are found through this too. */
export const menu = (page: Page): Locator => page.getByRole('menu').first();
export const menuItem = (page: Page, name: string | RegExp): Locator => menu(page).getByRole('menuitem', { name, exact: true });
export const confirmBox = (page: Page): Locator => page.getByRole('alertdialog');
export const toast = (page: Page): Locator => page.getByTestId('toast');

/** Open the menu of a role with a real right-click on its row. */
export async function roleMenu(page: Page, id: string): Promise<Locator> {
  await roleRow(page, id).click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  return menu(page);
}
/** Open the `⋯` menu of the workload. */
export async function workloadMenu(page: Page, id: string): Promise<Locator> {
  await workloadRow(page, id).getByRole('button', { name: `Layouts and lifecycle of ${id}` }).click();
  await expect(menu(page)).toBeVisible();
  return menu(page);
}
/** Open the Skills submenu of the workload's `⋯` menu, with a click on its entry. */
export async function skillsMenu(page: Page, id: string): Promise<Locator> {
  await workloadMenu(page, id);
  await menuItem(page, 'Skills').click();
  const sub = page.getByRole('menu', { name: 'Skills' });
  await expect(sub).toBeVisible();
  return sub;
}
/** Press the button of the question that is open. */
export async function answer(page: Page, action: string): Promise<void> {
  await confirmBox(page).getByRole('button', { name: action, exact: true }).click();
  await expect(confirmBox(page)).toBeHidden();
}

/** Put the keyboard into a role's terminal: a click on it, as a user would. */
export async function focusTerminal(page: Page, cockpit: Cockpit, role: string): Promise<void> {
  const panel = terminal(page, cockpit, role);
  await panel.locator('.xterm-screen').click();
  await expect(panel.locator('.xterm-helper-textarea')).toBeFocused();
}

/** The ids of the open dock panels, in the order of the store, and where each one is. */
export async function panelBoxes(page: Page): Promise<Record<string, { x: number; y: number; width: number; height: number }>> {
  return page.evaluate(() => {
    const out: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.term-panel[data-testid]'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out[el.dataset.testid as string] = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    }
    return out;
  });
}

/**
 * The panels are where they were: the same ones, each within two pixels of its old place and
 * size (Dockview rounds the split sizes anew when it builds an arrangement).
 */
export async function expectSamePlaces(page: Page, before: Record<string, { x: number; y: number; width: number; height: number }>): Promise<void> {
  await expect.poll(async () => {
    const now = await panelBoxes(page);
    const ids = Object.keys(now).sort();
    if (ids.join() !== Object.keys(before).sort().join()) return `panels: ${ids.join(', ')}`;
    const off = ids.filter((id) => (['x', 'y', 'width', 'height'] as const).some((k) => Math.abs(now[id][k] - before[id][k]) > 2));
    return off.length === 0 ? 'same' : `moved: ${off.map((id) => `${id} ${JSON.stringify(now[id])} was ${JSON.stringify(before[id])}`).join('; ')}`;
  }).toBe('same');
}

/** The arrangement the backend has stored for the workload: its open panels and its hidden ones. */
export async function storedLayout(cockpit: Cockpit): Promise<{ panels: string[]; hidden: string[] }> {
  const data = (await cockpit.api('GET', `/api/layouts/ws.${cockpit.name}`)).json?.data as { panels?: Record<string, unknown>; hidden?: { id: string }[] } | null;
  return { panels: Object.keys(data?.panels ?? {}).sort(), hidden: (data?.hidden ?? []).map((h) => h.id).sort() };
}
