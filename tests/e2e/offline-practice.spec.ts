import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded } from "./helpers/game";

const DYNAMIC_PATH = /^\/(?:api|feedback|health|invite|matchmake|private-state|guest-profile|product-events|reset-room|room-id|rooms|share)(?:\/|$)/u;

function observeDynamicTraffic(context: BrowserContext) {
  const dynamicRequests: string[] = [];
  const sockets: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (DYNAMIC_PATH.test(url.pathname)) dynamicRequests.push(`${request.method()} ${url.pathname}`);
  });
  context.on("websocket", (socket) => sockets.push(socket.url()));
  return { dynamicRequests, sockets };
}

async function completeLocalRound(page: Page, screenshot?: string): Promise<void> {
  await expect(page.getByTestId("mode-offline_practice")).toHaveCount(0);
  await page.getByTestId("mode-practice_bots").click();
  await expect(page.getByTestId("game-board")).toBeVisible();
  await expect(page.locator(".dealer-reveal")).toBeVisible();
  await expect(page.locator(".deal-overlay")).toBeVisible({ timeout: 8_000 });
  await expect.poll(() => page.locator("[data-testid^='hand-card-'].deal-concealed").count()).toBeGreaterThan(0);
  await expect(page.locator(".deal-overlay")).toHaveCount(0, { timeout: 12_000 });
  await expect(page.getByTestId("opponent-hand-count")).toHaveCount(3);
  await expect(page.getByTestId("game-auto-play")).toHaveCount(0);
  await expect(page.getByTestId("game-interaction")).toHaveCount(0);

  // Opening and the presentation contract are checked at real speed above
  // and in offline-action-presentation. Advance the same timers for a full round.
  await page.clock.install();
  await expect.poll(async () => {
    await page.clock.fastForward(1500);
    await page.clock.runFor(64);
    return page.evaluate(() => {
      const bridge = (window as Window & {
        __siseLocalTest?: {
          advanceOfflinePracticeAsBot: () => boolean;
          getRoomState: () => { phase?: string } | null;
        };
      }).__siseLocalTest;
      bridge?.advanceOfflinePracticeAsBot();
      return bridge?.getRoomState()?.phase ?? "missing";
    });
  }, { timeout: 120_000, intervals: [5, 10, 20] }).toBe("ended");

  await expect(page.getByTestId("settlement-panel")).toHaveAttribute("aria-busy", "false");
  await expect.poll(() => page.evaluate(() => {
    const result = (window as Window & {
      __siseLocalTest?: { getRoundResult: () => { players?: unknown[] } | null };
    }).__siseLocalTest?.getRoundResult();
    return result?.players?.length ?? 0;
  })).toBe(4);

  expect(await page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem("sise_offline_practice_v1") || "{}");
    return { rounds: record.rounds, best: record.best, activeSave: record.saved };
  })).toEqual({ rounds: 1, best: expect.any(Number), activeSave: null });
  if (screenshot) await page.setViewportSize({ width: 568, height: 320 });
  const panel = page.getByTestId("settlement-panel");
  await expect(panel.getByText("联网反馈请回大厅", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("button", { name: /反馈/ })).toHaveCount(0);
  await expect(page.getByTestId("settlement-feedback")).toHaveCount(0);
  await expect(page.getByTestId("feedback-dialog")).toHaveCount(0);
  await expect(page.getByTestId("practice-return-to-modes")).toBeEnabled();
  if (screenshot) await panel.screenshot({ path: screenshot });
  await page.getByTestId("next-round-trigger").click();
  await expect(page.getByTestId("settlement-panel")).toHaveCount(0);
  await expect(page.getByTestId("game-board")).toBeVisible();
}

async function prepareContext(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    localStorage.setItem("sise_entry_name", "离线牌友");
    localStorage.setItem("sise_layout_onboarding_v1", "done");
  });
}

test("reopens offline from the cached shell and completes a local round without backend traffic", async ({ browser, baseURL, browserName }) => {
  test.skip(browserName === "webkit", "Playwright WebKit blocks Service Worker requests after context.setOffline(true); Safari device reopening stays in #74.");
  test.setTimeout(180_000);
  const origin = baseURL ?? "http://127.0.0.1:4173";
  const context = await browser.newContext({ serviceWorkers: "allow" });
  await prepareContext(context);

  const onlinePage = await context.newPage();
  await onlinePage.goto(`${origin}/?e2eDebug=1`);
  await expect(onlinePage.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await onlinePage.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await onlinePage.close();

  const { dynamicRequests, sockets } = observeDynamicTraffic(context);
  await context.setOffline(true);
  const page = await context.newPage();
  await page.goto(`${origin}/?e2eDebug=1`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready");
  expect(await page.evaluate(async () => (await fetch('/skins/first-table-hero.webp')).ok)).toBe(true);
  // Optional lobby profile/telemetry calls may already have been attempted
  // during application boot. The single-player offline fallback must add none of its own.
  await page.waitForTimeout(100);
  dynamicRequests.length = 0;
  sockets.length = 0;
  console.log("Cached page navigator.onLine", await page.evaluate(() => navigator.onLine));
  await completeLocalRound(page);
  expect(dynamicRequests).toEqual([]);
  expect(sockets).toEqual([]);

  await context.close();
});

test("local practice stays backend-free when the loaded browser reports offline", async ({ context, page }, info) => {
  await prepareContext(context);
  await page.goto("/?e2eDebug=1");
  await expect(page.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  const { dynamicRequests, sockets } = observeDynamicTraffic(context);
  await completeLocalRound(page, info.outputPath("practice-568.png"));
  expect(dynamicRequests).toEqual([]);
  expect(sockets).toEqual([]);
});

test("a drawn general can be eaten locally and continues to the discard step", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const origin = baseURL ?? "http://127.0.0.1:4173";
  const context = await browser.newContext({ serviceWorkers: "allow" });
  await prepareContext(context);

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/?e2eDebug=1`);
    await page.evaluate(() => {
      let state = 1;
      Math.random = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
      };
    });
    await page.getByTestId("mode-practice_bots").click();
    await finishDeclarationIfNeeded(page);
    await page.clock.install();

    await expect.poll(async () => {
      await page.clock.fastForward(1500);
      await page.clock.runFor(64);
      return page.evaluate(() => {
        const bridge = (window as Window & {
          __siseLocalTest?: {
            advanceOfflinePracticeAsBot: () => boolean;
            getDeferredChiDebug: () => {
              actions?: Array<{ action: string; enabled?: boolean }>;
            };
            getRoomState: () => {
              phase?: string;
              currentPlayerId?: string;
              responsePhase?: string;
              responseCard?: { id?: string; color?: string; type?: string } | null;
            } | null;
          };
        }).__siseLocalTest;
        const room = bridge?.getRoomState();
        const actions = bridge?.getDeferredChiDebug().actions ?? [];
        if (
          room?.phase === "playing" &&
          room.currentPlayerId === "seat_0" &&
          room.responsePhase === "local_draw" &&
          room.responseCard?.color === "white" &&
          room.responseCard.type === "jiang" &&
          actions.some((action) => action.action === "chi" && action.enabled)
        ) {
          return room.responseCard.id ?? "";
        }
        bridge?.advanceOfflinePracticeAsBot();
        return "";
      });
    }, { timeout: 60_000, intervals: [5, 10, 20] }).not.toBe("");
    const targetCardId = await page.evaluate(() =>
      (window as Window & {
        __siseLocalTest?: {
          getRoomState: () => { responseCard?: { id?: string } | null } | null;
        };
      }).__siseLocalTest?.getRoomState()?.responseCard?.id ?? "",
    );
    const chiCardIds = await page.evaluate(() => {
      const actions = (window as Window & {
        __siseLocalTest?: {
          getDeferredChiDebug: () => {
            actions?: Array<{
              action: string;
              candidates?: Array<{ cardIds?: string[] }>;
            }>;
          };
        };
      }).__siseLocalTest?.getDeferredChiDebug().actions ?? [];
      const candidates = actions.find((action) => action.action === "chi")?.candidates ?? [];
      return candidates.find((candidate) => candidate.cardIds?.length)?.cardIds ?? [];
    });

    await expect(page.getByTestId("action-chi")).toBeEnabled();
    for (const cardId of chiCardIds) {
      const card = page.getByTestId(`hand-card-${cardId}`);
      if (await card.getAttribute("aria-pressed") !== "true") await card.click();
    }
    await page.getByTestId("action-chi").click();
    await page.clock.fastForward(5000);
    await page.clock.runFor(64);
    await expect.poll(() => page.evaluate((cardId) => {
      const room = (window as Window & {
        __siseLocalTest?: {
          getRoomState: () => {
            players?: Array<{
              clientId?: string;
              exposedArea?: Array<{ id?: string }>;
              generalArea?: Array<{ id?: string }>;
            }>;
          } | null;
        };
      }).__siseLocalTest?.getRoomState();
      const human = room?.players?.find((player) => player.clientId === "seat_0");
      return [...(human?.exposedArea ?? []), ...(human?.generalArea ?? [])]
        .some((card) => card.id === cardId);
    }, targetCardId)).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      (window as Window & {
        __siseLocalTest?: { getDeferredChiDebug: () => { intent?: unknown } };
      }).__siseLocalTest?.getDeferredChiDebug().intent ?? null,
    )).toBeNull();
    await expect(page.getByTestId("discard-confirm")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("WebKit runs the Service Worker-controlled local game without backend traffic", async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== "webkit", "WebKit-specific Service Worker and local-engine coverage.");
  test.setTimeout(180_000);
  const origin = baseURL ?? "http://127.0.0.1:4173";
  const context = await browser.newContext({ serviceWorkers: "allow" });
  await prepareContext(context);
  const page = await context.newPage();
  await page.goto(`${origin}/?e2eDebug=1`);
  await expect(page.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await page.reload();
  await expect(page.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready");
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const { dynamicRequests, sockets } = observeDynamicTraffic(context);
  await page.waitForTimeout(100);
  dynamicRequests.length = 0;
  sockets.length = 0;
  await completeLocalRound(page);
  expect(dynamicRequests).toEqual([]);
  expect(sockets).toEqual([]);

  await context.close();
});

test("offline play shows discard listening marks and wait details", async ({ browser, baseURL }) => {
  const context = await browser.newContext();
  await prepareContext(context);
  const page = await context.newPage();
  try {
    await page.goto(`${baseURL ?? "http://127.0.0.1:4173"}/?e2eDebug=1`);
    await page.evaluate(() => {
      // Seed 336 opens with four real discard-to-listening routes.
      let seed = 336;
      Math.random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    });
    await page.getByTestId("mode-practice_bots").click();
    await finishDeclarationIfNeeded(page);
    const mark = page.locator('[data-testid="listening-mark"][data-listening-context="discard"]').first();
    await expect(mark).toBeVisible();
    await mark.locator("..").click();
    await expect(page.getByTestId("listening-details")).toBeVisible();
    await expect(page.getByTestId("listening-wait").first()).toBeVisible();
  } finally { await context.close(); }
});

test("offline refresh resumes the saved deal and keeps the chosen bot difficulty", async ({ browser, browserName, baseURL }) => {
  test.skip(browserName === "webkit", "Playwright WebKit blocks cached navigation with context.setOffline(true).");
  const context = await browser.newContext({ serviceWorkers: "allow" });
  try {
    await prepareContext(context);
    const page = await context.newPage();
    await page.goto(`${baseURL}/?e2eDebug=1`);
    await expect(page.getByTestId("offline-readiness")).toHaveAttribute("data-state", "ready");
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.getByLabel("电脑难度").selectOption("85");
    await page.getByTestId("mode-practice_bots").click();
    await expect(page.getByTestId("game-board")).toBeVisible();

    const saved = () => page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem("sise_offline_practice_v1") || "{}");
      return {
        id: data.saved?.id,
        cards: data.saved?.snapshot.session.playerHands[0][1].map((card: { id: string }) => card.id),
        difficulty: data.saved?.snapshot.strength,
      };
    });
    const before = await saved();
    expect(before.difficulty).toBe(85);
    expect(before.cards.length).toBeGreaterThanOrEqual(20);
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("game-board")).toBeVisible();
    expect(await saved()).toEqual(before);
    await expect(page.locator(".deal-overlay")).toHaveCount(0);
    await finishDeclarationIfNeeded(page);
    await expect(page.getByTestId("decision-countdown")).toHaveText("不限时");
  } finally {
    await context.close();
  }
});

test("app update confirms during practice and Escape restores the update button", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto("/?e2eDebug=1");
  await page.getByTestId("mode-practice_bots").click();
  await expect(page.getByTestId("game-board")).toBeVisible();
  await page.evaluate(() => (window as Window & { __siseLocalTest?: { offerAppUpdate: () => void } }).__siseLocalTest?.offerAppUpdate());
  const update = page.getByTestId("pwa-update-entry");
  await update.click();
  const dialog = page.getByTestId("pwa-update-confirm");
  await expect(dialog).toContainText("进度已保存在本机");
  await expect(dialog.getByRole("button", { name: "继续本局" })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "刷新到最新版" })).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(update).toBeFocused();
  await expect(page.getByTestId("game-board")).toBeVisible();
  await update.click();
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    dialog.getByRole("button", { name: "刷新到最新版" }).click(),
  ]);
  await expect(page.getByTestId("game-board")).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("app update dialog rotates inside the portrait phone canvas and traps focus", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    await page.goto("/?e2eDebug=1");
    await page.getByTestId("mode-practice_bots").click();
    await expect(page.getByTestId("game-board")).toBeVisible();
    const layout = page.locator("main.layout");
    await expect(layout).toHaveAttribute("data-rotated-phone-portrait", "true");
    await expect(layout).toHaveAttribute("data-effective-viewport", "667x375");

    await page.evaluate(() =>
      (window as Window & { __siseLocalTest?: { offerAppUpdate: () => void } }).__siseLocalTest?.offerAppUpdate(),
    );
    const update = page.getByTestId("pwa-update-entry");
    await update.click();

    const mask = page.getByTestId("pwa-update-mask");
    const dialog = page.getByTestId("pwa-update-confirm");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("进度已保存在本机");

    const geometry = await dialog.evaluate((el) => {
      const maskEl = document.querySelector<HTMLElement>("[data-testid='pwa-update-mask']")!;
      const layoutEl = document.querySelector<HTMLElement>("main.layout")!;
      const rect = el.getBoundingClientRect();
      const maskRect = maskEl.getBoundingClientRect();
      return {
        insideLayout: layoutEl.contains(maskEl),
        maskOffsetWidth: maskEl.offsetWidth,
        maskOffsetHeight: maskEl.offsetHeight,
        rotatedOrientation: rect.height > rect.width,
        insideViewport:
          rect.left >= 0 &&
          rect.top >= 0 &&
          rect.right <= window.innerWidth &&
          rect.bottom <= window.innerHeight &&
          maskRect.left >= -1 &&
          maskRect.top >= -1 &&
          maskRect.right <= window.innerWidth + 1 &&
          maskRect.bottom <= window.innerHeight + 1,
        noOverflow:
          document.documentElement.scrollWidth <= window.innerWidth &&
          document.documentElement.scrollHeight <= window.innerHeight,
      };
    });
    expect(geometry).toEqual({
      insideLayout: true,
      maskOffsetWidth: 667,
      maskOffsetHeight: 375,
      rotatedOrientation: true,
      insideViewport: true,
      noOverflow: true,
    });

    const cancelBtn = dialog.getByRole("button", { name: "继续本局" });
    const confirmBtn = dialog.getByRole("button", { name: "刷新到最新版" });
    await expect(cancelBtn).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(confirmBtn).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(cancelBtn).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(confirmBtn).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(update).toBeFocused();

    await update.click();
    await expect(dialog).toBeVisible();
    await mask.click({ position: { x: 4, y: 4 } });
    await expect(dialog).toHaveCount(0);
    await expect(update).toBeFocused();
  } finally {
    await context.close();
  }
});
