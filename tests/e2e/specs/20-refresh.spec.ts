// The Refresh button of a workload: the project is read again, also where the poll sees no change.
import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { useCockpit } from '../support/cockpit.js';
import { roleRow, signIn, toast, workloadMenu, menuItem } from '../support/ui.js';

const cockpit = useCockpit('refresh');

test('Refresh reads a workload file again that changed without a new timestamp', async ({ page }) => {
  const c = cockpit.it;
  await signIn(page, c);
  await expect(roleRow(page, 'mgr')).toBeVisible();

  // Whole seconds, so that the same time can be put back on every file system.
  const stamp = new Date(Math.floor(statSync(c.file).mtimeMs / 1000) * 1000);
  utimesSync(c.file, stamp, stamp);
  await page.getByTestId('workload-refresh-e2e').click();
  await expect(toast(page).last()).toContainText('Refreshed e2e');

  writeFileSync(c.file, `${readFileSync(c.file, 'utf8').trimEnd()}\n  - id: later\n    kind: shell\n`);
  utimesSync(c.file, stamp, stamp);
  await page.waitForTimeout(1500); // some polls go by: the file looks unchanged to them
  await expect(roleRow(page, 'later')).toHaveCount(0);

  await page.getByTestId('workload-refresh-e2e').click();
  await expect(roleRow(page, 'later')).toBeVisible();
  await expect(page.getByTestId('workload-e2e')).toHaveAttribute('aria-current', 'true'); // the click did not fold or switch the workload

  // The same from the menu.
  await workloadMenu(page, 'e2e');
  await menuItem(page, 'Refresh').click();
  await expect(toast(page).last()).toContainText('Refreshed e2e');
});
