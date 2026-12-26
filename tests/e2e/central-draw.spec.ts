import { startLobbyAction, finishDeclarationIfNeeded } from "./helpers/game";
import { revealSetting } from "./helpers/settings";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });

type RectSnapshot = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type GlyphRatio = {
  width: number;
  height: number;
};

type MeldHandoff = {
  done: boolean;
  histories: Record<string, RectSnapshot[]>;
  layoutSizes: Record<string, Array<{ width: number; height: number }>>;
  lastFlights: Record<string, RectSnapshot>;
  targets: Record<string, RectSnapshot>;
  handCounts: Record<string, number>;
  visibleCounts: Record<string, number>;
  targetModes: Record<string, string | null>;
  lastFlightGlyphRatios: Record<string, GlyphRatio>;
  targetGlyphRatios: Record<string, GlyphRatio>;
};

async function start(page: Page, scenario: string) {
  await page.goto("/?e2eDebug=1");

  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await page.evaluate((name) => {
    (window as any).__drawStages = [];
    new MutationObserver(() => {
      const stage = document.querySelector('[data-transition-kind="draw"][data-transition-card-id^="draw-ma"]')?.getAttribute("data-transition-stage");
      if (stage && !(window as any).__drawStages.includes(stage)) (window as any).__drawStages.push(stage);
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-transition-stage"] });
    (window as any).__siseLocalTest.setupScenario(name);
  }, scenario);
}

async function selectTableCardMode(page: Page, mode: "large" | "long") {
  await page.getByTestId("game-settings").click();
  await revealSetting(page, `card-mode-table-${mode}`);
  await page.getByTestId(`card-mode-table-${mode}`).click();
  await page.getByRole("button", { name: "关闭设置" }).click();
  await expect(page.getByTestId("pending-card").locator(`[data-card-mode="${mode}"]`)).toBeVisible();
}

async function recordPengHandoff(page: Page, expectedIds: string[], completionTimeout = 10_000): Promise<MeldHandoff> {
  await page.evaluate((ids) => {
    const trackingWindow = window as any;
    const result: MeldHandoff & { seen: boolean } = {
      seen: false,
      done: false,
      histories: {},
      layoutSizes: {},
      lastFlights: {},
      targets: {},
      handCounts: {},
      visibleCounts: {},
      targetModes: {},
      lastFlightGlyphRatios: {},
      targetGlyphRatios: {},
    };
    trackingWindow.__siseMeldHandoff = result;

    const rectOf = (element: Element): RectSnapshot => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    const elementsWithId = (selector: string, id: string): HTMLElement[] =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter((element) => element.dataset.faceId === id);
    const isVisible = (element: HTMLElement): boolean => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && Number(style.opacity) > 0
        && rect.width > 0
        && rect.height > 0;
    };
    const glyphRatio = (card: HTMLElement): GlyphRatio => {
      const cardRect = card.getBoundingClientRect();
      const glyph = card.querySelector<HTMLElement>(".text-top")!;
      const glyphRange = document.createRange();
      glyphRange.selectNodeContents(glyph);
      const glyphRect = glyphRange.getBoundingClientRect();
      return {
        width: glyphRect.width / cardRect.width,
        height: glyphRect.height / cardRect.height,
      };
    };

    const sample = () => {
      const flights = Array.from(document.querySelectorAll<HTMLElement>('[data-transition-kind="meld"]'));
      if (flights.length > 0) {
        result.seen = true;
        for (const flight of flights) {
          const id = flight.dataset.transitionCardId;
          if (!id || !ids.includes(id)) continue;
          const snapshot = rectOf(flight);
          (result.histories[id] ??= []).push(snapshot);
          (result.layoutSizes[id] ??= []).push({
            width: flight.offsetWidth,
            height: flight.offsetHeight,
          });
          result.lastFlights[id] = snapshot;
          const face = flight.querySelector<HTMLElement>("[data-face-id]");
          if (face) result.lastFlightGlyphRatios[id] = glyphRatio(face);
        }
      } else if (result.seen) {
        for (const id of ids) {
          const targets = elementsWithId(".self-groups-card .group-block-list [data-face-id]", id);
          if (targets[0]) {
            result.targets[id] = rectOf(targets[0]);
            result.targetModes[id] = targets[0].dataset.cardMode ?? null;
            result.targetGlyphRatios[id] = glyphRatio(targets[0]);
          }
          result.handCounts[id] = elementsWithId(".hand-card [data-face-id]", id).length;
          result.visibleCounts[id] = elementsWithId("[data-face-id]", id).filter(isVisible).length;
        }
        result.done = true;
        return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, expectedIds);

  await page.getByTestId("action-peng").click();
  await expect.poll(
    () => page.evaluate(() => Boolean((window as any).__siseMeldHandoff?.done)),
    { timeout: completionTimeout },
  ).toBe(true);
  return page.evaluate(() => (window as any).__siseMeldHandoff as MeldHandoff);
}

function expectRectClose(actual: RectSnapshot, expected: RectSnapshot) {
  for (const key of ["left", "top", "width", "height"] as const) {
    expect(Math.abs(actual[key] - expected[key]), `${key} handoff delta`).toBeLessThanOrEqual(1);
  }
}

function expectSizeConverges(history: RectSnapshot[], target: RectSnapshot) {
  expect(history.length).toBeGreaterThan(2);
  for (const key of ["width", "height"] as const) {
    const direction = Math.sign(target[key] - history[0][key]);
    for (let index = 1; index < history.length; index += 1) {
      const step = history[index][key] - history[index - 1][key];
      expect(direction === 0 ? Math.abs(step) : step * direction, `${key} frame ${index}`).toBeGreaterThanOrEqual(-0.5);
    }
  }
}

function expectGlyphRatioClose(actual: GlyphRatio, expected: GlyphRatio) {
  expect(Math.abs(actual.width - expected.width), "glyph/card width ratio").toBeLessThanOrEqual(0.04);
  expect(Math.abs(actual.height - expected.height), "glyph/card height ratio").toBeLessThanOrEqual(0.04);
}

async function expectRedXiangPengHandoff(page: Page, mode: "large" | "long") {
  await start(page, "upper_peng_xiang");
  await selectTableCardMode(page, mode);
  await expect(page.getByTestId("action-peng")).toBeEnabled();
  const responseId = await page.evaluate(() => (window as any).__siseLocalTest.getRoomState().responseCard.id as string);
  const expectedIds = [responseId, "red-xiang-1", "red-xiang-2"];
  const handoff = await recordPengHandoff(page, expectedIds);

  expect(Object.keys(handoff.lastFlights).sort()).toEqual([...expectedIds].sort());
  expect(Object.keys(handoff.targets).sort()).toEqual([...expectedIds].sort());
  for (const id of expectedIds) {
    expectRectClose(handoff.lastFlights[id], handoff.targets[id]);
    expectGlyphRatioClose(handoff.lastFlightGlyphRatios[id], handoff.targetGlyphRatios[id]);
    expectSizeConverges(handoff.histories[id], handoff.targets[id]);
    expect(new Set(handoff.layoutSizes[id].map((size) => `${size.width}x${size.height}`)).size,
      `${id} must animate size on the compositor without per-frame layout`).toBe(1);
    expect(handoff.handCounts[id], `${id} must not remain in hand`).toBe(0);
    expect(handoff.visibleCounts[id], `${id} must have one visible instance`).toBe(1);
    expect(handoff.targetModes[id]).toBe(mode);
  }
  await expect(page.locator(".self-groups-card .group-block-list [data-face-id]")).toHaveCount(3);
  await expect(page.locator('.hand-card [data-face-id="yellow-ma-spare"]')).toBeVisible();
}

test("red Xiang Peng hands off all three large cards to the public meld without a geometry jump", async ({ page }) => {
  await expectRedXiangPengHandoff(page, "large");
});

test("a CPU-throttled meld still holds the exact final rectangles", async ({ page }) => {
  await start(page, "upper_peng_xiang");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  try {
    await expect(page.getByTestId("action-peng")).toBeEnabled();
    const responseId = await page.evaluate(() => (window as any).__siseLocalTest.getRoomState().responseCard.id as string);
    const expectedIds = [responseId, "red-xiang-1", "red-xiang-2"];
    const handoff = await recordPengHandoff(page, expectedIds, 30_000);
    for (const id of expectedIds) {
      expectRectClose(handoff.lastFlights[id], handoff.targets[id]);
      expect(new Set(handoff.layoutSizes[id].map((size) => `${size.width}x${size.height}`)).size).toBe(1);
      expect(handoff.visibleCounts[id]).toBe(1);
    }
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
});

test.describe("desktop long-card meld handoff", () => {
  test.use({ viewport: { width: 1920, height: 1241 }, hasTouch: false, isMobile: false });

  test("red Xiang Peng converges to long-card meld geometry", async ({ page }) => {
    await expectRedXiangPengHandoff(page, "long");
  });
});

test("draw flies face down, pauses, flips, then accepts B's eat with real cards", async ({ page }, testInfo) => {
  await start(page, "draw_choice");
  const flight = page.locator('[data-transition-kind="draw"]');
  await expect(flight).toBeVisible();
  await expect(flight.locator(".card-back")).toBeVisible();
  const back = await flight.locator(".card-back").evaluate(el => ({
    background: getComputedStyle(el).backgroundImage,
    radius: getComputedStyle(el).borderRadius,
    kind: el.getAttribute("data-card-back"),
  }));
  expect(back.kind).toBe("red-four-color");
  expect(back.radius).toBe("6px");
  await expect(page.locator(".deck-layer").first()).toHaveCSS("background-image", back.background);
  await expect(flight).toHaveAttribute("data-transition-stage", "waiting");
  const landedDraw = await page.evaluate(() => {
    const read = (selector: string) => {
      const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    return {
      flight: read('[data-transition-kind="draw"]'),
      target: read('[data-testid="pending-card"] .response-card-face'),
    };
  });
  expectRectClose(landedDraw.flight, landedDraw.target);
  await expect(flight).toHaveAttribute("data-transition-stage", "flipping");
  await expect(flight.locator("[data-face-id]")).toBeVisible();
  const drawGlyphRatios = await page.evaluate(() => {
    const ratio = (card: HTMLElement) => {
      const cardRect = card.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(card.querySelector<HTMLElement>(".text-top")!);
      const glyphRect = range.getBoundingClientRect();
      return { width: glyphRect.width / cardRect.width, height: glyphRect.height / cardRect.height };
    };
    return {
      flight: ratio(document.querySelector<HTMLElement>('[data-transition-kind="draw"] [data-face-id]')!),
      target: ratio(document.querySelector<HTMLElement>('[data-testid="pending-card"] .response-card-face')!),
    };
  });
  expectGlyphRatioClose(drawGlyphRatios.flight, drawGlyphRatios.target);
  await expect(page.getByTestId("action-chi")).toHaveCount(0);
  await expect(page.getByTestId("action-chi")).toBeVisible();
  await expect(page.getByTestId("hand-card-red-ju")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("hand-card-red-pao")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("action-chi")).toBeEnabled();
  await expect(flight).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__drawStages)).toEqual(["flying", "waiting", "flipping"]);
  await expect(page.getByTestId("pending-card")).toBeVisible();
  await expect(page.locator('.discard-token[data-face-id^="draw-ma"]')).toHaveCount(0);
  await page.getByTestId("action-chi").click();
  await expect(page.locator('[data-transition-kind="meld"]')).toHaveCount(3);
  await expect(page.getByTestId("discard-confirm")).toBeVisible();
  const ids = await page.evaluate(() => (window as any).__siseLocalTest.getRoomState().players.flatMap((p: any) => p.exposedArea.map((c: any) => c.id)));
  expect(ids).toEqual(expect.arrayContaining(["red-ju", "red-pao"]));
  await page.screenshot({ path: testInfo.outputPath("central-draw.png") });
});

for (const action of ["hu", "chi"] as const) {
  test(`gold ${action} settles gong separately with no kan or duplicate`, async ({ page }) => {
    await start(page, "draw_gold_settlement");
    await expect(page.getByTestId(`action-${action}`)).toBeEnabled();
    await page.getByTestId(`action-${action}`).click();
    if (action === "chi") {
      const guard = page.getByTestId("forfeit-hu-dialog");
      await expect(guard.getByRole("button", { name: "返回胡牌" })).toBeFocused();
      await expect(page.getByTestId("settlement-panel")).toHaveCount(0);
      await guard.getByRole("button", { name: "确定放弃" }).click();
    }
    await expect(page.getByTestId("settlement-panel")).toBeVisible();
    const gong = page.getByTestId("winning-slip").getByRole("img", { name: /金条公/ });
    await expect(gong).toHaveAttribute("data-color", "red");
    await expect(gong).toHaveText("红公");
    const result = await page.evaluate(() => (window as any).__siseLocalTest.getRoundResult());
    const winner = result.players.find((p: any) => p.clientId === result.winnerId);
    expect(winner.totalScore).toBe(36);
    expect(winner.winningGroups.every((g: any) => g.key === "SingleGold")).toBe(true);
    expect(winner.resolvedHandGroups.map((g: any) => g.key)).toEqual(["SingleGold", "SingleGold"]);
    expect(winner.scoreBreakdown.some((line: any) => line.key.includes("GoldTriplet"))).toBe(false);
  });
}

for (const reducedMotion of [false, true]) test(`ordinary winning response displays Peng rather than Kan${reducedMotion ? " with reduced motion" : ""}`, async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
  await start(page, "draw_peng_settlement");
  await expect(page.getByTestId("action-hu")).toBeEnabled();
  const winningCardId = await page.evaluate(() => (window as any).__siseLocalTest.getRoomState().responseCard.id);
  await page.getByTestId("action-hu").click();
  await expect(page.locator(".center-seat-action")).toHaveText("胡");
  await expect(page.getByTestId("settlement-panel")).toHaveCount(0);
  await expect(page.getByTestId("pending-card")).toBeVisible();
  for (const id of [winningCardId, "red-ma-1", "red-ma-2"]) {
    await expect(page.locator(`[data-face-id="${id}"]:visible`)).toHaveCount(1);
  }
  await page.screenshot({ path: info.outputPath("hu-before-settlement.png") });
  await expect(page.getByTestId("settlement-panel")).toBeVisible();
  const result = await page.evaluate(() => (window as any).__siseLocalTest.getRoundResult());
  const winner = result.players.find((p: any) => p.clientId === result.winnerId);
  expect(winner.winningGroups[0].key).toBe("Peng");
  const slip = page.getByTestId("winning-slip");
  await expect(slip).toBeVisible();
  await expect(slip.locator("[data-incoming]")).toHaveAttribute("data-card-id", winningCardId);
  await expect(slip.locator("[data-card-id]")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("paper-score-sheet.png") });
  await page.locator(".settlement-item.winner summary").click();
  await expect(page.locator(".settlement-item.winner .settlement-group-badge")).toHaveText("碰");
  if (!reducedMotion) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("main.layout")).toHaveAttribute("data-effective-viewport", "1440x900");
    await expect(slip).toBeInViewport();
    await page.screenshot({ path: info.outputPath("paper-score-sheet-desktop.png") });
  }
});

test("declining a draw lands it in the drawer's outgoing flow without a second poll", async ({ page }) => {
  await start(page, "draw_choice");
  await expect(page.getByTestId("action-pass")).toBeEnabled();
  const origin = await page.evaluate(() => {
    const state = (window as any).__siseLocalTest.getRoomState();
    return { id: state.responseCard.id, owner: state.pollOriginPlayerId };
  });
  await page.getByTestId("action-pass").click();
  const flowFlight = page.locator(`[data-transition-kind="flow"][data-transition-card-id="${origin.id}"]`);
  await expect(flowFlight).toHaveAttribute("data-transition-stage", "landed");
  const landedFlow = await page.evaluate((id) => {
    const read = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    return {
      flight: read(document.querySelector<HTMLElement>(`[data-transition-kind="flow"][data-transition-card-id="${id}"]`)!),
      target: read(document.querySelector<HTMLElement>(`.discard-token[data-face-id="${id}"]`)!),
    };
  }, origin.id);
  expectRectClose(landedFlow.flight, landedFlow.target);
  const flowGlyphRatios = await page.evaluate((id) => {
    const ratio = (card: HTMLElement) => {
      const cardRect = card.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(card.querySelector<HTMLElement>(".text-top")!);
      const glyphRect = range.getBoundingClientRect();
      return { width: glyphRect.width / cardRect.width, height: glyphRect.height / cardRect.height, rect: { left: cardRect.left, top: cardRect.top, width: cardRect.width, height: cardRect.height } };
    };
    return {
      flight: ratio(document.querySelector<HTMLElement>(`[data-transition-kind="flow"][data-transition-card-id="${id}"] [data-face-id]`)! ),
      target: ratio(document.querySelector<HTMLElement>(`[data-testid="game-board"] .discard-token[data-face-id="${id}"]`)! ),
    };
  }, origin.id);
  expectRectClose(flowGlyphRatios.flight.rect, flowGlyphRatios.target.rect);
  expectGlyphRatioClose(flowGlyphRatios.flight, flowGlyphRatios.target);
  await expect(page.getByTestId("game-board").locator(`.discard-token[data-face-id="${origin.id}"]`)).toBeVisible();
  const events = await page.evaluate((id) => (window as any).__siseLocalTest.getRoomState().tableTransitions.filter((e: any) => e.moves.some((m: any) => m.card.id === id)), origin.id);
  expect(events.map((event: any) => event.kind)).toEqual(["draw", "flow"]);
  expect(events[1].moves[0].to).toEqual({ zone: "flow", playerId: origin.owner });
});

test("reduced motion reveals at the central landing point without flight or flip", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await start(page, "draw_choice");
  const flight = page.locator('[data-transition-kind="draw"]');
  await expect(flight).toHaveCount(0);
  const landing = page.getByTestId("pending-card").locator(".response-card-face");
  await expect(landing).toBeVisible();
  const rect = await landing.boundingBox();
  expect(rect).not.toBeNull();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.y).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(320);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(568);
  await expect(page.getByTestId("action-chi")).toBeVisible();
});
