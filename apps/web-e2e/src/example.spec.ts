import { test, expect } from '@playwright/test';

test('visitors without a session are sent to the login page', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});
