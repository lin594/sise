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
