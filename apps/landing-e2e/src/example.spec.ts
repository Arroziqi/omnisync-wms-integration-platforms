import { test, expect } from '@playwright/test';

test('the landing page opens the demo dashboard without a login', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Open live demo' }).first().click();
  await expect(page).toHaveURL(/\/demo\/dashboard$/);
  await expect(page.getByText(/Sample data running in your browser/)).toBeVisible();
});
