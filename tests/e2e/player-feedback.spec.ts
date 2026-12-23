import { expect, test } from "@playwright/test";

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
