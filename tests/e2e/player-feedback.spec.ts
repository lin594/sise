import { finishDeclarationIfNeeded, openGameAs } from "./helpers/game";
import { expect, test, type Page, type Request } from "@playwright/test";

for (const viewport of [{ width: 375, height: 667 }, { width: 568, height: 320 }]) {
  test(`anonymous feedback can be sent at ${viewport.width}×${viewport.height}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const entry = page.getByTestId("open-player-feedback");
    await entry.click();
    const modal = page.getByRole("dialog", { name: "反馈游戏体验" });
    const category = modal.getByLabel("遇到了什么？");
    await expect(category).toBeFocused();
    await category.selectOption("text-size");
    await modal.getByLabel("发生了什么？（可不填）").fill("结算区字体偏小。");
    const submission = page.waitForRequest(request => new URL(request.url()).pathname === "/feedback" && request.method() === "POST");
    const submit = modal.getByRole("button", { name: "提交反馈" });
    await expect(submit).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("feedback.png") });
    await submit.click();
    const request = await submission;
    expect(request.postDataJSON()).toEqual({ category: "text-size", message: "结算区字体偏小。" });
    expect(await request.headerValue("cookie")).toBeNull();
    expect(await request.headerValue("authorization")).toBeNull();
    await expect(modal.getByRole("status")).toHaveText("反馈已收到，谢谢你。");
    await expect(modal.getByTestId("repository-link")).toHaveAttribute("href", "https://github.com/lin594/sise");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(entry).toBeFocused();
  });
}

test("feedback dialog rotates inside portrait touch phone canvas, traps focus, and accepts Chinese colon UI feedback", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await page.goto("/");
    const layout = page.locator("main.layout");
    await expect(layout).toHaveAttribute("data-rotated-phone-portrait", "true");

    const entry = page.getByTestId("open-player-feedback");
    await entry.click();

    const mask = page.getByTestId("feedback-mask");
    const modal = page.getByRole("dialog", { name: "反馈游戏体验" });
    await expect(modal).toBeVisible();

    const geometry = await modal.evaluate((dialogEl) => {
      const layoutEl = document.querySelector<HTMLElement>("main.layout");
      const maskEl = document.querySelector<HTMLElement>("[data-testid='feedback-mask']");
      const rect = dialogEl.getBoundingClientRect();
      return {
        insideLayout: Boolean(layoutEl?.contains(dialogEl)),
        maskOffsetWidth: maskEl?.offsetWidth ?? 0,
        maskOffsetHeight: maskEl?.offsetHeight ?? 0,
        rotatedOrientation: rect.height > rect.width,
      };
    });
    expect(geometry).toEqual({
      insideLayout: true,
      maskOffsetWidth: 667,
      maskOffsetHeight: 375,
      rotatedOrientation: true,
    });

    const category = modal.getByLabel("遇到了什么？");
    const closeButton = modal.getByRole("button", { name: "关闭反馈" });
    const repoLink = modal.getByTestId("repository-link");
    await expect(category).toBeFocused();

    await page.keyboard.press("Shift+Tab");
    await expect(closeButton).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(repoLink).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(closeButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(category).toBeFocused();

    await category.selectOption("text-size");
    await modal.getByLabel("发生了什么？（可不填）").fill("手牌：翻页时字太小。");
    const submit = modal.getByRole("button", { name: "提交反馈" });
    await expect(submit).toBeInViewport({ ratio: 1 });

    const responsePromise = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/feedback" && response.request().method() === "POST",
    );
    await submit.click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    await expect(modal.getByRole("status")).toHaveText("反馈已收到，谢谢你。");

    await mask.dispatchEvent("click");
    await expect(modal).toHaveCount(0);
    await expect(entry).toBeFocused();
  } finally {
    await context.close();
  }
});

test.describe("settlement feedback", () => {
  test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true });

  async function settle(page: Page) {
    await expect(page.getByTestId("settlement-feedback")).toHaveCount(0);
    await page.evaluate(() => (window as any).__siseLocalTest.setupScenario("settlement_hu"));
    await expect(page.getByTestId("settlement-panel")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("feedback-dialog")).toHaveCount(0);
  }

  async function openFeedback(page: Page) {
    const trigger = page.getByTestId("settlement-feedback");
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await trigger.tap();
    const dialog = page.getByTestId("feedback-dialog");
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await expect(dialog).toContainText("请勿填写昵称、联系方式、房号、手牌或个人信息");
    return dialog;
  }

  test("friends can retry privately without leaving and a new round dismisses guest feedback", async ({ page: host, browser }, info) => {
    const guest = await browser.newPage({
      serviceWorkers: "block", hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 },
    });
    const requests: Request[] = [];
    let finishGuest!: () => void;
    const pending = new Promise<void>(resolve => { finishGuest = resolve; });
    try {
      await host.setViewportSize({ width: 568, height: 320 });
      await host.route("**/feedback", async route => {
        requests.push(route.request());
        if (requests.length === 1) return route.fulfill({ status: 503, json: { message: "请稍后再试" } });
        await route.fulfill({ status: 201, json: {} });
      });
      await guest.route("**/feedback", async route => {
        await pending;
        await route.fulfill({ status: 201, json: {} });
      });
      await openGameAs(host, "/?e2eDebug=1", "体验房主");
      await host.getByTestId("senior-mode-entry").click();
      if (await host.getByTestId("senior-voice-offer").isVisible()) await host.getByRole("button", { name: "暂不开启" }).click();
      await host.getByTestId("mode-friends").click();
      await expect(host.getByTestId("seat-grid")).toBeVisible();
      await openGameAs(guest, host.url(), "体验牌友");
      await guest.getByTestId("claim-seat-1").click();
      await host.getByTestId("fill-bots").click();
      await guest.getByTestId("lobby-ready").click();
      await host.getByTestId("lobby-start").click();
      await Promise.all([finishDeclarationIfNeeded(host), finishDeclarationIfNeeded(guest)]);
      await settle(host);
      await expect(host.getByTestId("next-round-trigger")).toBeInViewport({ ratio: 1 });
      await expect(host.getByTestId("settlement-exit")).toBeInViewport({ ratio: 1 });
      await expect(host.getByTestId("settlement-player-summary").nth(2)).toBeInViewport({ ratio: 1 });
      await host.getByTestId("settlement-panel").screenshot({ path: info.outputPath("friends-568.png") });
      const dialog = await openFeedback(host);
      await dialog.getByRole("combobox").selectOption("rules");
      const message = dialog.getByRole("textbox");
      await message.fill("  老家的规则不同。  ");
      const submit = dialog.getByRole("button", { name: "提交反馈" });
      await submit.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
      await expect(dialog.getByRole("alert")).toHaveText("请稍后再试");
      await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expect(message).toHaveValue("  老家的规则不同。  ");
      expect(requests).toHaveLength(1);
      await submit.tap();
      await expect(dialog.getByRole("status")).toContainText("反馈已收到");
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.postDataJSON()).toEqual({ category: "rules", message: "老家的规则不同。" });
        expect(new URL(request.url()).search).toBe("");
        for (const key of ["cookie", "authorization", "referer"]) expect(await request.headerValue(key)).toBeNull();
      }
      await host.keyboard.press("Escape");
      await expect(host.getByTestId("settlement-feedback")).toBeFocused();
      await expect(guest.getByTestId("settlement-mark-read")).toBeEnabled();
      const guestDialog = await openFeedback(guest);
      await guestDialog.getByRole("combobox").selectOption("text-size");
      const posting = guest.waitForRequest("**/feedback");
      await guestDialog.getByRole("button", { name: "提交反馈" }).tap();
      expect((await posting).postDataJSON()).toEqual({ category: "text-size", message: "" });
      await expect(guestDialog.getByRole("button", { name: "正在提交…" })).toBeDisabled();
      await host.getByTestId("next-round-trigger").tap();
      await host.getByTestId("confirm-next-round").tap();
      await expect(guestDialog).toHaveCount(0);
      finishGuest();
      for (const page of [host, guest]) {
        await expect(page.getByTestId("settlement-panel")).toHaveCount(0);
        await expect(page.getByTestId("game-board")).toBeVisible();
        await expect(page.getByTestId("feedback-mask")).toHaveCount(0);
      }
    } finally {
      finishGuest();
      await guest.close();
    }
  });

  test("quick match keeps the same settlement on back and can still return to modes", async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.route("**/feedback", route => route.abort());
    await openGameAs(page, "/?e2eDebug=1", "体验玩家");
    await page.getByTestId("senior-mode-entry").click();
    if (await page.getByTestId("senior-voice-offer").isVisible()) await page.getByRole("button", { name: "暂不开启" }).click();
    await page.getByTestId("mode-quick_match").tap();
    await page.getByTestId("lobby-start").tap();
    await finishDeclarationIfNeeded(page);
    await settle(page);
    const room = () => page.evaluate(() => localStorage.getItem("four_room_id"));
    const id = await room();
    expect(id).toBeTruthy();
    await expect(page.locator("main.layout")).toHaveAttribute("data-rotated-phone-portrait", "true");
    await page.getByTestId("settlement-panel").screenshot({ path: info.outputPath("match-375.png") });
    const dialog = await openFeedback(page);
    await dialog.getByRole("combobox").selectOption("blocked");
    await dialog.getByRole("button", { name: "提交反馈" }).tap();
    await expect(dialog.getByRole("alert")).toContainText("请联网后重试");
    await page.getByTestId("feedback-mask").screenshot({ path: info.outputPath("retry-375.png") });
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("settlement-feedback")).toBeFocused();
    expect(await room()).toBe(id);
    await expect(page.getByTestId("quick-rematch")).toBeEnabled();
    await page.getByTestId("quick-return-to-modes").tap();
    await expect(page.getByTestId("mode-quick_match")).toBeFocused();
  });
});
