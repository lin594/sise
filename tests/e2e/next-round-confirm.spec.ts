import { openGameAs, startLobbyAction, finishDeclarationIfNeeded } from "./helpers/game";
import { expect, test } from "@playwright/test";

test("a friend-room host confirms before pulling other players out of settlement", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const hostContext = await browser.newContext({ viewport: { width: 568, height: 320 } });
  const guestContext = await browser.newContext({ viewport: { width: 667, height: 375 } });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();

  try {
    await openGameAs(host, "/?e2eDebug=1", "续局房主");
    await host.getByTestId("mode-friends").click();
    await expect(host.getByTestId("seat-grid")).toBeVisible();

    await openGameAs(guest, host.url(), "看分牌友");
    await guest.getByTestId("claim-seat-1").click();
    await host.getByTestId("fill-bots").click();
    await guest.getByTestId("lobby-ready").click();
    await expect(host.getByTestId("lobby-start")).toBeEnabled();
    await startLobbyAction(host);

    await Promise.all([finishDeclarationIfNeeded(host), finishDeclarationIfNeeded(guest)]);

    const usedDebugScenario = await host.evaluate(() => {
      const bridge = (window as Window & {
        __siseLocalTest?: { setupScenario: (scenario: string) => void };
      }).__siseLocalTest;
      if (!bridge) {
        return false;
      }
      bridge.setupScenario("settlement_hu");
      return true;
    });

    if (!usedDebugScenario) {
      for (const player of [host, guest]) {
        await player.getByTestId("game-auto-play").click();
        await player.getByTestId("confirm-auto-play").click();
        await expect(player.getByTestId("game-auto-play")).toHaveAttribute("aria-pressed", "true");
      }
    }

    await expect(host.getByTestId("settlement-panel")).toHaveAttribute("aria-busy", "false", { timeout: 180_000 });
    await expect(guest.getByTestId("settlement-panel")).toHaveAttribute("aria-busy", "false", { timeout: 180_000 });
    const nextRoundTrigger = host.getByTestId("next-round-trigger");
    await nextRoundTrigger.click();

    const dialog = host.getByRole("dialog", { name: "现在开始下一局？" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("其他牌友会立即离开本局结算");
    await expect(dialog).toContainText("看分牌友还在看结算");
    await expect(host.getByTestId("cancel-next-round")).toBeFocused();
    await host.keyboard.press("Shift+Tab");
    await expect(host.getByTestId("confirm-next-round")).toBeFocused();
    await host.keyboard.press("Tab");
    await expect(host.getByTestId("cancel-next-round")).toBeFocused();

    const dialogGeometry = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        insideViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
        cancelHeight: element.querySelector<HTMLElement>("[data-testid='cancel-next-round']")?.getBoundingClientRect().height ?? 0,
        confirmHeight: element.querySelector<HTMLElement>("[data-testid='confirm-next-round']")?.getBoundingClientRect().height ?? 0,
      };
    });
    expect(dialogGeometry.insideViewport).toBe(true);
    expect(dialogGeometry.cancelHeight).toBeGreaterThanOrEqual(44);
    expect(dialogGeometry.confirmHeight).toBeGreaterThanOrEqual(44);
    await host.screenshot({ path: testInfo.outputPath("friend-next-round-confirm-568x320.png") });

    await host.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(nextRoundTrigger).toBeFocused();
    await expect(host.getByTestId("settlement-panel")).toBeVisible();
    await expect(guest.getByTestId("settlement-panel")).toBeVisible();

    await expect(host.getByTestId("friend-settlement-progress")).toContainText("已看完 3/4");
    await guest.getByTestId("settlement-mark-read").click();
    await expect(host.getByTestId("friend-settlement-progress")).toContainText("已看完 4/4");
    await guest.reload();
    await expect(guest.getByTestId("settlement-waiting-host")).toHaveText("已看完 · 等待房主开局");
    await expect(guest.getByTestId("settlement-scroll-region")).toBeVisible();
    await guest.screenshot({ path: testInfo.outputPath("friend-settlement-read-667x375.png") });
    await nextRoundTrigger.click();
    await expect(dialog).toHaveCount(0);
    await expect(host.getByTestId("settlement-panel")).toHaveCount(0, { timeout: 20_000 });
    await expect(guest.getByTestId("settlement-panel")).toHaveCount(0, { timeout: 20_000 });
    await expect(host.getByTestId("game-board")).toBeVisible();
    await expect(guest.getByTestId("game-board")).toBeVisible();
  } finally {
    await guestContext.close();
    await hostContext.close();
  }
});
