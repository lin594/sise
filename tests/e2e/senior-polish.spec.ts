import { expect, test, type Locator, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, stageDeclarationForTest, startLobbyAction } from "./helpers/game";

test.use({ hasTouch: true, isMobile: true });

async function setup(page: Page, scenario: string) {
  await page.evaluate(name => (window as any).__siseLocalTest.setupScenario(name), scenario);
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getLastResult()))
    .toMatchObject({ scenario, ok: true });
}

async function minimumFont(element: Locator, pixels: number) {
  await expect(element).toBeVisible();
  await expect.poll(() => element.evaluate(el => parseFloat(getComputedStyle(el).fontSize)))
    .toBeGreaterThanOrEqual(pixels);
}

for (const [width, height] of [[375, 667], [568, 320]] as const) {
  test(`senior paging, voice prompt and table labels remain readable at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      localStorage.setItem("sise_game_display_preferences_v2", JSON.stringify({
        skin: "puxian-house", doubleClickDiscard: true,
      }));
      localStorage.setItem("sise_context_hints_v1", '{"enabled":false}');
      Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: class {} });
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {} } });
    });
    await page.goto("/?e2eDebug=1");
    const senior = page.getByTestId("senior-mode-entry");
    await senior.press("Enter");
    const offer = page.getByTestId("senior-voice-offer");
    await expect(offer).toHaveCSS("z-index", "120");
    const decline = offer.getByRole("button", { name: "暂不开启" });
    await expect(decline).toBeInViewport({ ratio: 1 });
    await decline.tap();
    await expect(senior).toBeFocused();
    await startLobbyAction(page);
    await finishDeclarationIfNeeded(page);
    await setup(page, "chi_local_upper_full_hand");
    await expect(page.locator("main.layout")).toHaveAttribute("data-rotated-phone-portrait", String(width < height));
    const range = page.getByTestId("hand-visible-range");
    await minimumFont(range, 14);
    await minimumFont(page.getByTestId("decision-countdown"), 15);
    await minimumFont(page.locator(".large-choices .chi-faces .text-top").first(), 16);
    const next = page.getByTestId("hand-scroll-next");
    const prev = page.getByTestId("hand-scroll-prev");
    for (const button of [next, prev, page.getByTestId("action-chi")]) {
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    const intersects = () => range.evaluate(el => {
      const a = el.getBoundingClientRect();
      return [...document.querySelectorAll(".hand-scroll-tools button, .hand-card")].some(item => {
        const b = item.getBoundingClientRect();
        return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      });
    });
    await expect.poll(intersects).toBe(false);
    await expect(range).toContainText(/^1–/);
    await next.tap();
    await expect(range).not.toContainText(/^1–/);
    await expect.poll(intersects).toBe(false);
    await page.screenshot({ path: info.outputPath("senior-paging.png"), mask: [page.locator(".seat-name")] });
    await prev.press("Enter");
    await expect(range).toContainText(/^1–/);
    await page.getByTestId("game-settings").click();
    await page.getByTestId("settings-category-assist").click();
    await expect(page.getByTestId("double-click-discard")).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-panel")).toHaveCount(0);
    await setup(page, "discard_public");
    await minimumFont(page.locator(".paper-flow-caption:visible").first(), 14);
    await stageDeclarationForTest(page);
    await minimumFont(page.getByTestId("declaration-guidance"), 15);
    await expect(page.getByTestId("confirm-declaration")).toBeInViewport({ ratio: 1 });
    await senior.press("Enter");
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem("sise_game_display_preferences_v2")!).doubleClickDiscard,
    )).toBe(true);
  });
}
