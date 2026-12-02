import { expect, test } from "@playwright/test";
import { startLobbyAction, finishDeclarationIfNeeded } from "./helpers/game";

for (const viewport of [{ width: 568, height: 320 }, { width: 375, height: 667 }, { width: 1280, height: 800 }]) {
  test(`server-issued kan protection survives refresh at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?e2eDebug=1');
    await startLobbyAction(page);
    await finishDeclarationIfNeeded(page);
    await page.evaluate(() => (window as any).__siseLocalTest.setupScenario('protected_kan_discard'));
    const protectedCards = page.locator('.hand button').filter({ has: page.locator('[data-face-id^="protected-kan-"]') });
    const legal = page.locator('.hand button').filter({ has: page.locator('[data-face-id="legal-discard"]') });
    await expect(protectedCards).toHaveCount(3);
    for (const card of await protectedCards.all()) {
      await expect(card).toBeEnabled();
      await expect(card).toHaveAccessibleName(/规则保护，不能打出$/);
      await expect(card).not.toContainText('留');
    }
    const status = page.getByTestId('discard-protection-status');
    const discard = page.getByTestId('discard-confirm');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await legal.press('Enter');
    await expect(discard).toBeEnabled();
    await protectedCards.first().press('Enter');
    await expect(status).toContainText('本局须保 1 坎');
    await expect(protectedCards.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(discard).toBeDisabled();

    for (const id of ['protected-general', 'protected-gold']) {
      const special = page.getByTestId(`hand-card-${id}`);
      await special.click();
      await expect(status).toHaveText('将牌和金条不能当普通弃牌打出');
      await expect(status).toBeInViewport({ ratio: 1 });
      await expect(special).toHaveAttribute('aria-pressed', 'false');
      await expect(discard).toBeDisabled();
    }

    await legal.click();
    await expect(status).toBeEmpty();
    await expect(legal).toHaveClass(/discard-selected/);
    await page.reload();
    await expect(protectedCards).toHaveCount(3);
    await protectedCards.first().click();
    await expect(status).toContainText('本局须保 1 坎');
    await page.evaluate(() => (window as any).__siseLocalTest.setupScenario('staged_declaration'));
    await expect(page.getByTestId('confirm-declaration')).toBeEnabled();
    await expect(status).toBeEmpty();
  });
}
