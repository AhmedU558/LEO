import { test, expect } from '@playwright/test';

test.describe('Regression Tests — Cross-Feature Verification', () => {
  // === STATS PANEL ===

  test('StatsPanel is visible on pages outside the conversation (desktop)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await page.waitForSelector('[data-testid="rail"]', { timeout: 10000 });

    const allAsides = page.locator('aside');
    const asideCount = await allAsides.count();
    expect(asideCount).toBeGreaterThanOrEqual(1);
  });

  // === MINI CHAT ===

  test('MiniChat float button is visible on non-chat pages', async ({ page }) => {
    // MiniChat is hidden on "/" (ChatPage) and on mobile
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await page.waitForTimeout(2000);

    const chatButton = page.locator('[aria-label="Open chat"]');
    // On /dashboard, MiniChat should be visible (float button)
    await expect(chatButton).toBeVisible({ timeout: 5000 });
  });

  test('MiniChat is hidden on ChatPage (/)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForTimeout(2000);

    const chatButton = page.locator('[aria-label="Open chat"]');
    const count = await chatButton.count();
    // Should NOT be visible on the main chat page
    expect(count).toBe(0);
  });

  test('MiniChat opens and closes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await page.waitForTimeout(2000);

    const chatButton = page.locator('[aria-label="Open chat"]');
    if ((await chatButton.count()) === 0) {
      test.skip();
      return;
    }

    // Open MiniChat
    await chatButton.click();
    await page.waitForTimeout(500);

    // Close button should appear
    const closeButton = page.locator('[aria-label="Close chat"]');
    await expect(closeButton).toBeVisible({ timeout: 3000 });

    // Close MiniChat
    await closeButton.click();
    await page.waitForTimeout(500);

    // Float button should reappear
    await expect(chatButton).toBeVisible({ timeout: 3000 });
  });

  // === PHONE ===

  test('the five places are a bottom bar on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const rail = page.locator('[data-testid="rail"]');
    await expect(rail).toBeVisible({ timeout: 10000 });
    await expect(rail.locator('a[href]')).toHaveCount(5);
    expect((await rail.boundingBox())!.y).toBeGreaterThan(700);
  });

  // === CONSOLE ERRORS (GLOBAL) ===

  test('no console errors on initial page load', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto('/');
    await page.waitForTimeout(3000);

    const realErrors = consoleErrors.filter(
      (e) =>
        !e.includes('favicon') &&
        !e.includes('net::ERR') &&
        !e.includes('WebSocket') &&
        !e.includes('404') &&
        !e.includes('Failed to fetch')
    );
    expect(realErrors.length).toBe(0);
  });

  test('no console errors on /dashboard', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto('/dashboard');
    await page.waitForTimeout(3000);

    const realErrors = consoleErrors.filter(
      (e) =>
        !e.includes('favicon') &&
        !e.includes('net::ERR') &&
        !e.includes('WebSocket') &&
        !e.includes('404') &&
        !e.includes('Failed to fetch')
    );
    expect(realErrors.length).toBe(0);
  });

  // === NAVIGATION CROSS-CHECK ===

  test('navigating between pages keeps the five places', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('[data-testid="rail"]', { timeout: 10000 });

    // Navigate to dashboard
    await page.goto('/dashboard');
    await page.waitForTimeout(1000);
    await expect(page.locator('[data-testid="rail"]')).toBeVisible();

    // Navigate to appearance
    await page.goto('/settings/layout');
    await page.waitForTimeout(1000);
    await expect(page.locator('[data-testid="rail"]')).toBeVisible();

    // Navigate back home
    await page.goto('/');
    await page.waitForTimeout(1000);
    await expect(page.locator('[data-testid="rail"]')).toBeVisible();
  });

  test('Ctrl+K works from any page', async ({ page }) => {
    // Test from dashboard
    await page.goto('/dashboard');
    await page.waitForTimeout(2000);

    await page.keyboard.press('Control+k');
    const dialog = page.locator('[role="dialog"][aria-modal="true"]');
    await expect(dialog).toBeVisible({ timeout: 3000 });

    // Close
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible({ timeout: 3000 });

    // Test from appearance
    await page.goto('/settings/layout');
    await page.waitForTimeout(2000);

    await page.keyboard.press('Control+k');
    await expect(dialog).toBeVisible({ timeout: 3000 });
  });
});
