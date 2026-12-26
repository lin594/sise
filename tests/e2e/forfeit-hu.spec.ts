import { expect, test, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, startLobbyAction } from "./helpers/game";

test.use({ hasTouch: true, isMobile: true });

async function prepare(page: Page, scenario: string) {
  await page.evaluate(name => (window as any).__siseLocalTest.setupScenario(name), scenario);
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getLastResult()))
    .toMatchObject({ scenario, ok: true });
}

for (const [width, height] of [[375, 667], [568, 320]]) {
  test(`declining Hu requires an explicit choice inside the table at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?e2eDebug=1");
    await startLobbyAction(page);
    await finishDeclarationIfNeeded(page);
    await prepare(page, "hu_upper_choice");
    const hu = page.getByTestId("action-hu");
    const dialog = page.getByTestId("forfeit-hu-dialog");
    const back = dialog.getByRole("button", { name: "返回胡牌" });
    const submit = dialog.getByRole("button", { name: "确定放弃" });
    await expect(hu).toBeEnabled();
    await page.getByTestId("action-peng").tap();
    await expect(back).toBeFocused();
    await expect(page.locator("main.layout [role=alertdialog]")).toHaveCount(1);
    const rect = (await dialog.boundingBox())!;
    expect(rect.height > rect.width).toBe(width < height);
    for (const button of [back, submit]) await expect(button).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Shift+Tab");
    await expect(submit).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(back).toBeFocused();
    await page.screenshot({ path: info.outputPath("hu-guard.png"), mask: [page.locator(".seat-name")] });
    await page.keyboard.press("Escape");
    await expect(hu).toBeFocused();
    await page.getByTestId("action-deferred-pass").tap();
    await expect(back).toBeFocused();
    await page.touchscreen.tap(10, 10);
    await expect(hu).toBeFocused();
    await expect(page.getByTestId("chi-choices").locator('[data-kind="jmp"]')).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("action-chi").tap();
    await back.tap();
    await expect(hu).toBeFocused();
    await page.getByTestId("action-peng").tap();
    await submit.tap();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("discard-confirm")).toBeVisible();
    await prepare(page, "draw_peng_settlement");
    await expect(hu).toBeEnabled();
    await page.getByTestId("action-pass").tap();
    await expect(dialog).toBeVisible();
    await prepare(page, "chi_before_kai");
    await expect(dialog).toHaveCount(0);
    await page.getByTestId("action-kai").tap();
    await expect(page.getByTestId("discard-confirm")).toBeVisible();
  });
}
