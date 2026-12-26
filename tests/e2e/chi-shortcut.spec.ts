import { expect, test, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, openGameAs, startLobbyAction } from "./helpers/game";

test.use({ hasTouch: true, isMobile: true });

async function enterScenario(page: Page, scenario: string, seniorMode = false): Promise<void> {
  await page.addInitScript(senior => {
    localStorage.setItem("sise_context_hints_v1", JSON.stringify({ enabled: false }));
    localStorage.setItem("sise_game_display_preferences_v2", JSON.stringify({ seniorMode: senior }));
  }, seniorMode);
  await openGameAs(page, "/?e2eDebug=1", "练习玩家");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await page.evaluate(name => (window as any).__siseLocalTest.setupScenario(name), scenario);
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getLastResult()))
    .toMatchObject({ scenario, ok: true });
}

test("a selected Chi needs two deliberate option activations and hand edits disarm it", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await enterScenario(page, "chi_unique_jmp");
  const option = page.getByTestId("chi-choices").locator('[data-kind="jmp"]');
  const chi = page.getByTestId("action-chi");
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await expect(chi).not.toHaveClass(/deferred-action/);
  await option.tap();
  await expect(option).toHaveAccessibleName(/再点即吃/);
  await expect(chi).toBeEnabled();

  const horse = page.getByTestId("hand-card-unique-yellow-ma");
  await horse.tap();
  await expect(option).toHaveAttribute("aria-pressed", "false");
  await horse.tap();
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await expect(option).not.toHaveAccessibleName(/再点即吃/);
  await option.press("Enter");
  await expect(option).toHaveAccessibleName(/再点即吃/);
  await expect(chi).toBeEnabled();
  await option.press("Enter");
  await expect(page.getByTestId("discard-confirm")).toBeVisible();
  await expect(horse).toHaveCount(0);
});

test("senior portrait Chi shortcut keeps deferred grab and Chi visibly distinct and commits once", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await enterScenario(page, "chi_before_peng", true);
  await expect(page.locator("main.layout")).toHaveAttribute("data-rotated-phone-portrait", "true");
  const choices = page.getByTestId("chi-choices");
  await expect(choices).toHaveClass(/large-choices/);
  const option = choices.locator('[data-kind="jmp"]');
  const grab = page.getByTestId("action-deferred-pass");
  const chi = page.getByTestId("action-chi");
  await expect(grab).toHaveText("抓");
  await expect(chi).toHaveText("吃");
  for (const button of [grab, chi]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(button).toHaveClass(/deferred-action/);
    expect(await button.evaluate(el => getComputedStyle(el, "::before").content)).toContain("预选");
  }
  await option.tap();
  await expect(option).toHaveAccessibleName(/再点即吃/);
  await expect(option).toBeInViewport({ ratio: 1 });
  const preview = option.locator("[data-preview-card-id]").first();
  expect(await preview.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(17);
  await page.screenshot({ path: info.outputPath("portrait-senior-chi.png") });
  await option.tap();
  await expect(page.getByTestId("discard-confirm")).toBeVisible();
  await expect(page.getByTestId("hand-card-claim-pao")).toHaveCount(0);
  await expect(page.locator('[data-testid^="hand-card-claim-ma"]')).toHaveCount(1);
  await expect(page.getByTestId("hand-card-claim-ju-0")).toHaveCount(1);
});
