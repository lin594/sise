import { expect, test, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, startLobbyAction } from "./helpers/game";

test.use({ hasTouch: true, isMobile: true });

async function openTable(page: Page, clockwise: boolean) {
  await page.addInitScript((clockwise) => {
    localStorage.setItem("sise_entry_name", "牌友");
    localStorage.setItem("sise_game_display_preferences_v2", JSON.stringify({
      skin: "puxian-house", tableLayout: "adaptive", reduceMotion: true,
      seatDirection: clockwise ? "clockwise" : "counterclockwise",
    }));
  }, clockwise);
  await page.goto("/?new=1&e2eDebug=1");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await page.evaluate(() => (window as any).__siseLocalTest.setupScenario("readable_exposed_groups"));
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getRoomState()?.lastAction))
    .toMatch(/^DEBUG: readable_exposed_groups#/);
  await expect(page.locator('.hand-card[data-card-id^="readable-hand-"]')).toHaveCount(1);
  await page.evaluate(() => {
    const bridge = (window as any).__siseLocalTest;
    const state = bridge.getRoomState();
    const players = [...state.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const self = players.findIndex(p => p.connected && !p.isConfiguredBot);
    const ring = [...players.slice(self), ...players.slice(0, self)];
    // Keep the yellow horse in hand and its public copy in the exposed row.
    const cards = ["red", "green", "white", "yellow"].flatMap(color =>
      ["shi", "xiang", "zu", "pao"].flatMap(type => Array.from({ length: ["xiang", "pao"].includes(type) ? 3 : 4 }, (_, i) =>
        ({ id: `${color}-${type}-${i}`, color, type }))));
    const fixture = ring.map((p, i) => ({
      ...p, discardPile: [
        ...cards.splice(0, 14),
        { id: `latest-${i}`, color: ["white", "red", "green", "yellow"][i], type: "ma" },
      ],
    }));
    bridge.applyRoomSnapshot({ stateRevision: state.stateRevision + 100, players: fixture.reverse() }, "explicit");
  });
  await expect(page.locator(".discard-token")).toHaveCount(60);
}

for (const [width, height] of [[375, 667], [568, 320]]) {
  test(`river history keeps seat order, matches and keyboard navigation at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openTable(page, width < height);
    const lanes = page.locator(".flow-card");
    await expect(lanes).toHaveCount(4);
    for (const lane of await lanes.all()) {
      await expect(lane.locator(".river-previews .card")).toHaveCount(2);
      await expect(lane.locator(".river-previews")).toBeVisible();
      await expect(lane.locator(".discard-token").last()).toBeInViewport({ ratio: 1 });
      const ids = await lane.locator(".discard-token").evaluateAll(cards => cards.slice(-3, -1).map(c => c.getAttribute("data-face-id")));
      expect(await lane.locator(".river-previews .card").evaluateAll(cards => cards.map(c => c.getAttribute("data-preview-card-id")))).toEqual(ids);
    }
    const hand = page.locator(".hand-card").first();
    await hand.tap();
    await expect(hand).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.discard-token.face-matched[data-face-id="latest-3"]')).toHaveCount(1);
    await expect(page.locator(".discard-token.face-matched")).toHaveCount(1);
    await expect(page.locator(".mini-card.face-matched")).toHaveCount(1);

    const lane = lanes.first();
    const trigger = lane.locator(".discard-strip");
    await lane.tap();
    const dialog = page.locator('main.layout [data-testid="river-history-dialog"]');
    await expect(dialog).toHaveRole("dialog");
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    const close = dialog.getByRole("button", { name: "关闭" });
    await expect(close).toBeFocused();
    await expect(close).toBeInViewport({ ratio: 1 });
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.height > bounds.width).toBe(width < height);
    await expect(dialog.locator(".river-label")).toHaveText(["上家来牌", "我的弃牌", "下家弃牌", "对家弃牌"]);
    const rows = dialog.getByRole("region");
    await expect(rows).toHaveCount(4);
    for (const [index, source] of [3, 0, 1, 2].entries()) {
      const row = rows.nth(index);
      await expect(row.locator(".river-face")).toHaveCount(15);
      await expect(row.locator(".newest")).toHaveAttribute("data-preview-card-id", `latest-${source}`);
    }
    await expect(dialog.locator(".face-matched")).toHaveAttribute("data-preview-card-id", "latest-3");
    await expect(page.locator('[data-face-id="latest-3"]')).toHaveCount(1);
    await page.keyboard.press("Shift+Tab");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows.first().locator(".newest")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("rivers.png"), mask: [page.locator(".seat-identity")] });
    await page.keyboard.press("Home");
    await expect(rows.first().locator(".river-face").first()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(close).toBeFocused();
    await page.touchscreen.tap(3, 3);
    await expect(dialog).toHaveCount(0);
    await expect(hand).toHaveAttribute("aria-pressed", "true");
    await hand.tap();
    await expect(page.locator(".face-matched")).toHaveCount(0);
  });
}
