// The Skills submenu of a workload's `⋯` menu: nine skills in the order of a team's life,
// by pointer and by keyboard. One of the new ones is started, and started again while it
// runs. A role's menu starts tune-prompt and why-stuck with that role handed over.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { WORKLOAD_SKILLS } from '../../../shared/src/skillstart.js';
import { useCockpit } from '../support/cockpit.js';
import { menu, menuItem, roleMenu, signIn, skillsMenu, tab, toast, workloadMenu } from '../support/ui.js';

const cockpit = useCockpit('skillsmenu');
test.describe.configure({ mode: 'serial' }); // a later test finds the sessions of the earlier ones

const LABELS = ['Add a role…', 'Plan the board…', 'Review workload…', 'Tune a prompt…', 'Why stuck…', 'Groom the board…', 'Triage findings…', 'Status report…', 'Handoff note…'];
const skillTerminal = (page: Page, socket: string, id: string): Locator => page.getByTestId(`other:${socket}/skill-${id}`);
const values = (c: { tmux(args: string[]): string }, id: string): string => c.tmux(['show-environment', '-t', `=skill-${id}`]);
const created = (c: { tmux(args: string[]): string }, id: string): string => c.tmux(['display-message', '-p', '-t', `=skill-${id}:`, '#{session_created}']).trim();

test('the workload menu has one Skills entry; its submenu lists the nine skills and starts one', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  expect(c.sessions()).toEqual([]);
  expect(WORKLOAD_SKILLS.map((e) => e.label)).toEqual(LABELS);

  // closed, the menu shows no skill of its own: one entry, after the lifecycle and before "Remove"
  await workloadMenu(page, 'e2e');
  const outer = (await menu(page).getByRole('menuitem').allTextContents()).map((label) => label.replace('▸', ''));
  expect(outer.filter((label) => LABELS.includes(label))).toEqual([]);
  expect(outer.indexOf('Skills')).toBeGreaterThan(outer.indexOf('Stop all…'));
  expect(outer.indexOf('Skills')).toBe(outer.length - 2);
  await expect(menuItem(page, 'Skills')).toHaveAttribute('aria-expanded', 'false');

  // the pointer on the entry opens the submenu, beside the menu and inside the window
  await menuItem(page, 'Skills').hover();
  const sub = page.getByRole('menu', { name: 'Skills' });
  await expect(sub).toBeVisible();
  await expect(menuItem(page, 'Skills')).toHaveAttribute('aria-expanded', 'true');
  expect(await sub.getByRole('menuitem').allTextContents()).toEqual(LABELS);
  const [box, parent] = [await sub.boundingBox(), await menu(page).boundingBox()];
  expect(box!.x).toBeGreaterThanOrEqual(parent!.x + parent!.width - 8);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(900);

  await menuItem(page, 'Why stuck…').click();
  await expect(menu(page)).toBeHidden();
  await expect(toast(page)).toContainText('why-stuck started for e2e.');
  await expect(toast(page)).toContainText('It changes nothing.');
  await expect(tab(page, 'skill · why-stuck')).toBeVisible();
  // The fake claude prints how it was launched: a reader, with no tool that writes.
  const rows = skillTerminal(page, c.socket, 'why-stuck').locator('.xterm-rows');
  await expect(rows).toContainText('name=skill-why-stuck');
  await expect(rows).toContainText('mode=default');
  await expect(rows).toContainText('Bash(wrk status *)');
  expect(c.sessions()).toEqual(['skill-why-stuck']); // one session, and no role of the team was started
  expect(values(c, 'why-stuck')).toContain(`"workload":${JSON.stringify(c.root)}`);
  expect(values(c, 'why-stuck')).toContain('"file":""');
  expect(values(c, 'why-stuck')).toContain('"role":""'); // from the workload's menu no role is named
});

test('started again while it runs, the entry opens the session and says that it must be stopped first', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  const started = created(c, 'why-stuck');

  await skillsMenu(page, 'e2e');
  await menuItem(page, 'Why stuck…').click();
  await expect(toast(page)).toContainText('why-stuck is running already, possibly for another workload.');
  await expect(toast(page)).toContainText('To find out why a role is stuck in e2e, stop that session first (Skills › why-stuck › Stop…), then choose "Why stuck…" again.');
  await expect(skillTerminal(page, c.socket, 'why-stuck')).toBeVisible();
  await toast(page).click(); // a click takes the note away

  // the palette command of the same name takes the same path
  await page.keyboard.press('Control+Shift+K');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('Why stuck');
  await expect(palette.getByRole('option').first()).toContainText('Why stuck…');
  await palette.getByRole('option').first().click();
  await expect(toast(page)).toContainText('why-stuck is running already');
  await toast(page).click();

  expect(c.sessions()).toEqual(['skill-why-stuck']);
  expect(created(c, 'why-stuck')).toBe(started); // not started anew
});

test('the submenu is used from the keyboard as the rest of the menu is', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await workloadMenu(page, 'e2e');
  const sub = page.getByRole('menu', { name: 'Skills' });

  // Right on the entry opens the submenu with the focus on its first entry; Left goes back and closes it
  await menuItem(page, 'Skills').focus();
  await page.keyboard.press('ArrowRight');
  await expect(sub).toBeVisible();
  await expect(menuItem(page, 'Add a role…')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(sub).toBeHidden();
  await expect(menuItem(page, 'Skills')).toBeFocused();
  await expect(menu(page)).toBeVisible(); // the menu itself stays

  // Enter opens it too; Tab walks its entries; Enter starts the one that has the focus
  await page.keyboard.press('Enter');
  await expect(menuItem(page, 'Add a role…')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(menuItem(page, 'Review workload…')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect(toast(page)).toContainText('review-workload started for e2e.');
  await expect(tab(page, 'skill · review-workload')).toBeVisible();
  expect(c.sessions().sort()).toEqual(['skill-review-workload', 'skill-why-stuck']); // each skill has its own session
  await toast(page).click();

  // Esc closes the menu with its submenu, and starts nothing
  await skillsMenu(page, 'e2e');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  expect(c.sessions().sort()).toEqual(['skill-review-workload', 'skill-why-stuck']);
});

test('a role\'s menu starts tune-prompt and why-stuck with the role handed over', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);

  // a shell has no prompt to tune
  await roleMenu(page, 'sh');
  await expect(menuItem(page, 'Why is this role stuck…')).toBeVisible();
  await expect(menuItem(page, 'Tune this role\'s prompt…')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();

  // one front of a worker role: tune-prompt gets the id of the workload file, whose prompt the fronts share
  await roleMenu(page, 'wrk-alpha');
  await menuItem(page, 'Tune this role\'s prompt…').click();
  await expect(toast(page)).toContainText('tune-prompt started for e2e.');
  await expect(tab(page, 'skill · tune-prompt')).toBeVisible();
  await expect(skillTerminal(page, c.socket, 'tune-prompt').locator('.xterm-rows')).toContainText('mode=acceptEdits');
  expect(values(c, 'tune-prompt')).toContain('"role":"wrk"');
  expect(values(c, 'tune-prompt')).toContain(`"workload":${JSON.stringify(c.root)}`);
  expect(values(c, 'tune-prompt')).toContain('"problem":""'); // the other parameters keep their defaults
  expect((await c.api('GET', '/api/skills/tune-prompt')).json.data.values.role).toBe(''); // and nothing is saved
  await toast(page).click();

  // why-stuck runs since the first test, for no role: the entry opens that session and starts nothing
  const started = created(c, 'why-stuck');
  await roleMenu(page, 'wrk-alpha');
  await menuItem(page, 'Why is this role stuck…').click();
  await expect(toast(page)).toContainText('why-stuck is running already, possibly for another workload.');
  expect(created(c, 'why-stuck')).toBe(started);
  expect(values(c, 'why-stuck')).toContain('"role":""');
  await toast(page).click();

  // stopped, it starts for this role: the id of the one session, front included
  expect((await c.api('POST', '/api/skills/why-stuck/stop', {})).json.data.output).toContain('stopped');
  await expect.poll(() => c.sessions().sort()).toEqual(['skill-review-workload', 'skill-tune-prompt']);
  await roleMenu(page, 'wrk-alpha');
  await menuItem(page, 'Why is this role stuck…').click();
  await expect(toast(page)).toContainText('why-stuck started for e2e.');
  expect(values(c, 'why-stuck')).toContain('"role":"wrk-alpha"');
  expect(c.sessions().sort()).toEqual(['skill-review-workload', 'skill-tune-prompt', 'skill-why-stuck']); // no role was started
});
