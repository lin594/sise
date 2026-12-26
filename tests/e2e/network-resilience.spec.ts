import { expect, test, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, openGameAs, startLobbyAction } from "./helpers/game";

test.use({ isMobile: true, hasTouch: true });

async function enterRoom(page: Page, scenario: string) {
  await openGameAs(page, "/?e2eDebug=1", "练习玩家");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await page.evaluate(name => (window as any).__siseLocalTest.setupScenario(name), scenario);
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getLastResult()))
    .toMatchObject({ scenario, ok: true });
}

test("missing action receipt sends a fast probe and reconnects without replaying a move", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  let actions = 0;
  let probes = 0;
  await page.routeWebSocket(/.*/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      if (frame.includes("action") && frame.includes("candidateId")) {
        actions++;
        return;
      }
      if (actions && frame.includes("connection_probe")) {
        probes++;
        return;
      }
      server.send(frame);
    });
  });
  await enterRoom(page, "chi_unique_jmp");
  const chi = page.getByTestId("action-chi");
  await expect(chi).toBeEnabled();
  await page.route("**/matchmake/joinById/**", route => route.abort("connectionfailed"));
  const reconnect = page.waitForRequest("**/matchmake/joinById/**", { timeout: 6_000 });
  await chi.tap();
  await expect(page.getByTestId("decision-status")).toContainText("网络较慢，正在确认操作", { timeout: 3_000 });
  await expect(page.locator(".action-dock button:enabled")).toHaveCount(0);
  await expect.poll(() => probes).toBeGreaterThan(0);
  await reconnect;
  await expect(page.locator(".action-dock [data-testid=table-notice-toast]")).toContainText("操作已暂停");
  await expect(page.locator(".action-dock button:enabled")).toHaveCount(0);
  expect(actions).toBe(1);
});

test("offline cancels a queued Grab and a user retry can override a stale offline browser flag", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  let passes = 0;
  await page.routeWebSocket(/.*/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      if (frame.includes("action") && frame.includes("pass")) {
        passes++;
        return;
      }
      server.send(frame);
    });
  });
  await enterRoom(page, "chi_before_peng");
  await page.getByTestId("action-deferred-pass").tap();
  await expect(page.getByTestId("decision-status")).toContainText("已确认抓");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  await expect(page.getByTestId("global-notice")).toContainText("预选的抓已取消");
  const paused = page.locator(".action-dock [data-testid=table-notice-toast]");
  await expect(paused).toContainText("操作已暂停");
  await expect(paused).toBeInViewport({ ratio: 1 });
  const retry = page.getByTestId("retry-connection");
  await expect(retry).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("offline-portrait.png") });
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(page.getByTestId("connection-status").locator("small")).toBeVisible();
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(paused).toBeInViewport({ ratio: 1 });
  await retry.press("Enter");
  await expect(page.locator("main.layout")).toHaveAttribute("data-connection-state", /^(connected|restored)$/);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(paused).toHaveCount(0);
  await expect(page.getByTestId("action-deferred-pass")).toBeEnabled();
  expect(passes).toBe(1);
});
