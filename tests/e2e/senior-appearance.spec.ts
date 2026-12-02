import { expect, test } from "@playwright/test";
import { resolveTableLayout } from "../../client/src/utils/appearance";
import { startLobbyAction } from "./helpers/game";

const preferencesKey = "sise_game_display_preferences_v2";

test("长辈版可以在大厅开启，在设置里关闭，原有显示偏好和刷新后的选择均保留", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      skin: "licheng-water", ownCards: "long", tableCards: "long", handLayout: "single", tableLayout: "classic", showCardColorAssist: true,
    }));
  }, preferencesKey);
  await page.goto("/");
  const entry = page.getByTestId("senior-mode-entry");
  await expect(entry).toHaveAttribute("aria-pressed", "false");
  await entry.click();
  await page.reload();
  await expect(entry).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("game-settings").click();
  if (!await page.getByTestId("senior-mode-setting").isVisible()) await page.getByTestId("settings-category-appearance").click();
  const setting = page.getByTestId("senior-mode-setting");
  await expect(setting).toHaveAttribute("aria-checked", "true");
  await setting.click();
  await page.reload();
  await expect(entry).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("main.layout")).toHaveAttribute("data-card-color-assist", "true");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), preferencesKey)).toMatchObject({
    seniorMode: false, skin: "licheng-water", ownCards: "long", tableCards: "long", handLayout: "single", tableLayout: "classic", showCardColorAssist: true,
  });
});

test("长辈版放大实际牌桌，二十张手牌在手机上可翻到末张并返回", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/?e2eDebug=1");
  await startLobbyAction(page);
  await page.evaluate(() => (window as any).__siseLocalTest.setupScenario("chi_local_upper_full_hand"));
  const hand = page.locator(".hand-card"), pending = page.locator(".response-card-face");
  await expect(hand).toHaveCount(20);
  await expect(page.getByTestId("action-chi")).toBeEnabled();
  const entry = page.getByTestId("senior-mode-entry");
  await entry.click();
  await expect(page.locator("main.layout")).toHaveAttribute("data-card-color-assist", "true");
  for (const [width, height] of [[844, 390], [568, 320], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("main.layout")).toHaveAttribute("data-effective-viewport", `${width}x${height}`);
    await expect(page.getByTestId("game-board")).toHaveAttribute("data-table-layout", resolveTableLayout("adaptive", width, height));
    await expect(page.getByTestId("game-board")).toHaveAttribute("data-layout-pending", "false");
    await expect(hand.first().locator(".card")).toHaveAttribute("data-card-mode", "large");
    await expect(pending).toHaveAttribute("data-card-mode", "large");
    const measurements = async () => page.evaluate(() => {
      const board = document.querySelector(".board")!, box = board.getBoundingClientRect();
      const table = board.querySelector(".table")!.getBoundingClientRect();
      const read = (selector: string) => {
        const el = board.querySelector(selector)!;
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height, font: parseFloat(getComputedStyle(el).fontSize), insideFelt: r.top >= table.top - 1 && r.bottom <= table.bottom + 1, inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 };
      };
      const handCards = [...board.querySelectorAll(".hand-card")];
      const readableSeal = (face: Element) => {
        const glyph = face.querySelector(".text-top")!.getBoundingClientRect();
        const seal = face.querySelector(".color-seal")!.getBoundingClientRect();
        return seal.height > 0 && (seal.top >= glyph.bottom - 1 || seal.left >= glyph.right - 1);
      };
      const handRegions = [".hand", ".hand-viewport", ".self-hand-card"].map(s => board.querySelector(s)!.getBoundingClientRect());
      const allHandHeightsFit = handCards.every(card => {
        const r = card.getBoundingClientRect();
        return handRegions.every(view => r.top >= view.top - 1 && r.bottom <= view.bottom + 1);
      });
      return {
        allHandHeightsFit,
        sealFits: readableSeal(handCards[0]) && readableSeal(board.querySelector(".response-card-face")!),
        hand: read(".hand-card"), handInk: read(".hand-card .text-top"), target: read(".response-card-face"),
        targetInk: read(".response-card-face .text-top"), name: read(".player-left .seat-name"),
        count: read(".player-left .hand-count-badge"), chi: read("[data-testid=action-chi]"),
      };
    });
    await expect(async () => {
      const m = await measurements();
      expect(m.hand.w).toBeGreaterThanOrEqual(48);
      expect(m.hand.h).toBeGreaterThanOrEqual(48);
      expect(m.hand.inside).toBe(true);
      expect(m.allHandHeightsFit).toBe(true);
      expect(m.sealFits).toBe(true);
      expect(m.handInk.font).toBeGreaterThanOrEqual(30);
      expect(m.target.w).toBeGreaterThanOrEqual(44);
      expect(m.target.insideFelt).toBe(true);
      expect(m.targetInk.font).toBeGreaterThanOrEqual(28);
      expect(m.name.font).toBeGreaterThanOrEqual(16);
      expect(m.count.font).toBeGreaterThanOrEqual(15);
      expect(m.chi.w).toBeGreaterThanOrEqual(48);
      expect(m.chi.h).toBeGreaterThanOrEqual(48);
    }).toPass({ timeout: 4000 });
    if (width < 1000) {
      const next = page.getByTestId("hand-scroll-next"), prev = page.getByTestId("hand-scroll-prev");
      await expect(next).toBeVisible();
      for (let n = 0; n < 8 && await next.isEnabled(); n++) await next.click();
      await expect(next).toBeDisabled();
      await expect.poll(() => hand.last().evaluate(el => {
        const r = el.getBoundingClientRect(), viewport = el.closest(".hand-viewport")!.getBoundingClientRect();
        return r.left >= viewport.left - 1 && r.right <= viewport.right + 1;
      })).toBe(true);
      for (let n = 0; n < 8 && await prev.isEnabled(); n++) await prev.click();
      await expect(prev).toBeDisabled();
    }
    await page.screenshot({ path: testInfo.outputPath(`senior-${width}x${height}.png`) });
  }
  await entry.click();
  await expect(hand.first().locator(".card")).toHaveAttribute("data-card-mode", "long");
  await expect(page.locator(".hand-viewport.single-line")).toBeVisible();
  await expect(page.locator("main.layout")).toHaveAttribute("data-card-color-assist", "false");
});

for (const [width, height] of [[568, 320], [320, 568]]) {
  test(`窄屏大厅的长辈版与安装入口可以分别点中 ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByTestId("mode-practice_bots")).toBeVisible();
    await page.evaluate(() => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      Object.assign(event, {
        prompt: async () => { sessionStorage.setItem("senior-install-prompted", "true"); },
        userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }),
      });
      window.dispatchEvent(event);
    });
    const entry = page.getByTestId("senior-mode-entry"), install = page.getByTestId("pwa-install-entry");
    await expect(install).toBeVisible();
    for (const control of [entry, install]) {
      await expect.poll(() => control.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })).toBe(true);
    }
    await entry.click();
    await expect(entry).toHaveAttribute("aria-pressed", "true");
    await install.click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("senior-install-prompted"))).toBe("true");
    await entry.click();
    await expect(entry).toHaveAttribute("aria-pressed", "false");
  });
}

for (const enable of [true, false]) {
  test(`首次开启长辈版可选择语音，${enable ? "开启" : "暂不开启"}后不会重复询问`, async ({ page }, info) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.addInitScript(() => {
      Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: class {} });
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {} } });
    });
    await page.goto("/");
    const entry = page.getByTestId("senior-mode-entry");
    const offer = page.getByTestId("senior-voice-offer");
    await entry.focus();
    await entry.press("Enter");
    await expect(entry).toBeFocused();
    await expect(offer).toBeVisible();
    await page.screenshot({ path: info.outputPath("senior-voice-offer-568x320.png") });
    await offer.getByRole("button", { name: enable ? "开启语音" : "暂不开启", exact: true }).click();
    await expect(entry).toBeFocused();
    await expect(offer).toHaveCount(0);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).spokenTurnGuidance, preferencesKey)).toBe(enable);
    await page.reload();
    await entry.click();
    await entry.click();
    await expect(offer).toHaveCount(0);
  });
}
