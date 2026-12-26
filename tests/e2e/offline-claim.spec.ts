import { expect, test } from "@playwright/test";
import { finishDeclarationIfNeeded } from "./helpers/game";

test.use({ hasTouch: true, isMobile: true });

// Replay actual shuffles with an upstream discard, a Chi preview and a
// competing claim. No fixture replaces the offline session or its choices.
for (const [action, seed] of [["peng", 364], ["kai", 2983]] as const) {
  test(`offline ${action} releases the Chi draft and keeps paging readable`, async ({ page }, info) => {
    await page.setViewportSize(action === "kai" ? { width: 375, height: 667 } : { width: 568, height: 320 });
    await page.addInitScript(() => {
      localStorage.setItem("sise_entry_name", "练习玩家");
      localStorage.setItem("sise_context_hints_v1", '{"enabled":false}');
    });
    await page.goto("/?e2eDebug=1");
    await page.evaluate(seed => {
      let n: number = seed;
      Math.random = () => ((n = (n * 1664525 + 1013904223) >>> 0) / 4294967296);
    }, seed);
    await page.context().setOffline(true);
    await page.getByTestId("mode-practice_bots").tap();
    await finishDeclarationIfNeeded(page);
    const claim = page.getByTestId("action-" + action);
    await expect(claim).toBeEnabled({ timeout: 15_000 });
    await expect(page.locator('.chi-choice[data-kind="pair"]')).toHaveCount(0);
    const option = page.locator(action === "peng" ? '.chi-choice[data-kind="jmp"]' : '.chi-choice[data-kind="jsx"]');
    if (await option.getAttribute("aria-pressed") !== "true") await option.tap();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await claim.tap();
    const submit = page.getByTestId("discard-confirm");
    await expect(submit).toBeVisible();
    await expect(submit).toBeDisabled();
    const after = await page.evaluate(() => {
      const bridge = (window as any).__siseLocalTest;
      const state = bridge.getRoomState();
      return { room: state.roomId, response: state.responseCard?.id, target: state.targetCard?.id,
        legal: bridge.getDecisionTimer().legalDiscardCardIds };
    });
    expect(after.room).toBe("offline-practice");
    expect(after.response).toBeFalsy();
    expect(after.target).toBeFalsy();
    expect(after.legal.length).toBeGreaterThan(0);
    await expect(page.locator('.hand-card[aria-pressed="true"]')).toHaveCount(0);
    const card = page.getByTestId("hand-card-" + after.legal[0]);
    await card.tap();
    await expect(submit).toBeEnabled();
    const range = page.getByTestId("hand-visible-range");
    await expect(range).toBeInViewport({ ratio: 1 });
    await expect.poll(() => range.evaluate(el => {
      const a = el.getBoundingClientRect();
      return [...document.querySelectorAll(".hand-card")].some(item => {
        const b = item.getBoundingClientRect();
        return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      });
    })).toBe(false);
    await page.screenshot({ path: info.outputPath(action + ".png"), mask: [page.locator(".seat-name")] });
    await submit.tap();
    await expect(card).toHaveCount(0);
  });
}
