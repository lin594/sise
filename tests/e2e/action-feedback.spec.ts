import { startLobbyAction, finishDeclarationIfNeeded } from "./helpers/game";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true });

async function setupChiScenario(page: Page): Promise<void> {
  await page.evaluate(() => {
    const bridge = (window as Window & {
      __siseLocalTest?: { setupScenario: (scenario: string) => void };
    }).__siseLocalTest;
    if (!bridge) {
      throw new Error("Local test bridge is unavailable");
    }
    bridge.setupScenario("chi_local_upper");
  });

  await expect.poll(() =>
    page.evaluate(() =>
      (window as Window & {
        __siseLocalTest?: {
          getLastResult: () => {
            scenario: string;
            ok: boolean;
            actions?: Array<{ action: string; enabled: boolean; deferred?: boolean }>;
          } | null;
        };
      }).__siseLocalTest?.getLastResult() ?? null,
    ),
  ).toMatchObject({
    scenario: "chi_local_upper",
    ok: true,
    actions: expect.arrayContaining([
      expect.objectContaining({ action: "chi", enabled: true }),
    ]),
  });
}

test("an invalid meld is explained and immediately becomes retryable", async ({ page }) => {
  await page.goto("/?e2eDebug=1");

  await startLobbyAction(page);

  await finishDeclarationIfNeeded(page);

  await setupChiScenario(page);
  await expect(page.getByTestId("action-chi")).toBeEnabled();

  await page.evaluate(() => {
    const bridge = (window as Window & {
      __siseLocalTest?: {
        submitAction: (request: { action: "chi"; candidateId: string }) => void;
      };
    }).__siseLocalTest;
    if (!bridge) {
      throw new Error("Local test bridge is unavailable");
    }
    bridge.submitAction({ action: "chi", candidateId: "expired-candidate" });
  });

  const feedback = page.getByTestId("table-notice-toast");
  await expect(feedback).toHaveRole("alert");
  await expect(feedback).toContainText("这组牌已经不能使用，请重新选择");
  await expect(page.getByTestId("action-chi")).toBeEnabled();
  await expect(page.getByTestId("game-board")).toHaveAttribute("data-response-phase", "local_upper");
});

test("an accepted meld yields immediately to the next discard instruction", async ({ page }) => {
  await page.goto("/?e2eDebug=1");

  await startLobbyAction(page);

  await finishDeclarationIfNeeded(page);

  await setupChiScenario(page);

  await page.getByTestId("action-chi").click();
  await expect(page.getByTestId("discard-confirm")).toBeVisible();
  await expect(page.getByTestId("discard-confirm")).toHaveText("先选牌");
  await expect(page.getByTestId("discard-confirm")).toBeDisabled();
  await expect(page.getByTestId("action-feedback")).toHaveCount(0);
});

test("a receipt without the following state refreshes the table without resubmitting", async ({ page }) => {
  let dropUpdates = false;
  let receipts = 0;
  let actions = 0;
  await page.routeWebSocket(/.*/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      if (frame.includes("action") && frame.includes("candidateId")) actions++;
      if (frame.includes("sync_state")) dropUpdates = false;
      server.send(frame);
    });
    server.onMessage(frame => {
      if (dropUpdates) return;
      socket.send(frame);
      if (frame.includes("action_received")) {
        receipts++;
        dropUpdates = true;
      }
    });
  });
  await page.goto("/?e2eDebug=1");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await setupChiScenario(page);
  const refresh = page.waitForRequest(request => request.url().includes("/private-state"), { timeout: 10_000 });
  await page.getByTestId("action-chi").click();
  await expect.poll(() => page.evaluate(() =>
    (window as any).__siseLocalTest.getDeferredChiDebug().feedback?.status,
  )).toBe("received");
  await refresh;
  await expect(page.getByTestId("discard-confirm")).toBeVisible();
  expect(receipts).toBe(1);
  expect(actions).toBe(1);
});

test("a deferred Grab is cancelled if the collective pass never arrives", async ({ page }) => {
  let dropped = 0;
  await page.routeWebSocket(/.*/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      if (frame.includes("action") && frame.includes("pass")) {
        dropped++;
        return;
      }
      server.send(frame);
    });
  });
  await page.goto("/?e2eDebug=1");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
  await page.evaluate(() => (window as any).__siseLocalTest.setupScenario("chi_before_peng"));
  const grab = page.getByTestId("action-deferred-pass");
  await grab.click();
  const waiting = page.getByTestId("decision-status").filter({ hasText: "已确认抓" });
  await expect(waiting).toBeVisible();
  await expect(page.getByTestId("table-notice-toast")).toContainText("暂未收到服务器确认");
  await expect(waiting).toHaveCount(0);
  await expect(grab).toBeEnabled();
  expect(dropped).toBe(1);
});
