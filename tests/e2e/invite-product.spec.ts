import { test, expect } from '@playwright/test';
import { openGameAs } from './helpers/game';

for (const viewport of [{width:568,height:320},{width:375,height:667}]) test(`invitation prioritizes joining and preserves first nickname and seat recovery at ${viewport.width}`, async ({browser}) => {
  const hostContext = await browser.newContext({viewport});
  const guestContext = await browser.newContext({viewport});
  const host = await hostContext.newPage(); const guest = await guestContext.newPage();
  try {
    await openGameAs(host,'/','邀请房主'); await host.getByTestId('mode-friends').click();
    await expect(host.getByTestId('seat-grid')).toBeVisible();
    await expect(host.getByTestId('tutorial-entry')).toHaveCount(0);
    await expect(host.locator('.invite-card')).toContainText('不用注册');
    await expect(host.locator('.invite-card')).toContainText('电脑补位');
    await expect(host.locator('.invite-actions .primary')).toHaveCount(1);
    await expect(host.getByTestId('friend-table-settings')).not.toHaveAttribute('open','');
    const invite = await host.locator('.invite-card').boundingBox(); const seats = await host.getByTestId('seat-grid').boundingBox();
    expect(invite && seats && invite.y < seats.y).toBeTruthy();
    await guest.goto(host.url());
    await expect(guest.getByTestId('nickname-input')).toBeVisible();
    const submit = await guest.getByTestId('login-submit').boundingBox();
    expect(submit && submit.y >= 0 && submit.y + submit.height <= viewport.height && submit.height >= 42).toBeTruthy();
    await guest.getByTestId('nickname-input').fill('第一次来');
    await guest.getByTestId('login-submit').click();
    await expect(guest.getByTestId('seat-grid')).toBeVisible();
    await expect(guest.getByTestId('seat-1')).not.toContainText('你');
    await guest.getByTestId('claim-seat-1').click();
    await expect(guest.getByTestId('seat-1')).toContainText('你');
    await expect(host.getByTestId('seat-1')).toContainText('第一次来');
    await guest.reload();
    await expect(guest.getByTestId('seat-1')).toContainText('你');
    await expect(guest.getByTestId('nickname-input')).toHaveCount(0);
    await host.getByTestId('friend-table-settings-toggle').press('Enter');
    await expect(host.getByTestId('scoring-mode-card')).toBeVisible();
  } finally { await hostContext.close(); await guestContext.close(); }
});

for (const viewport of [{ width: 375, height: 667 }, { width: 568, height: 320 }]) {
  test(`room code from the lobby reaches a full friend room at ${viewport.width}×${viewport.height}`, async ({ browser, page }, info) => {
    const hostContext = await browser.newContext();
    const host = await hostContext.newPage();
    try {
      await openGameAs(host, "/", "在线房主");
      await host.getByTestId("mode-friends").click();
      await host.getByTestId("fill-bots").click();
      const roomId = new URL(host.url()).searchParams.get("roomId");
      expect(roomId).toBeTruthy();

      await page.setViewportSize(viewport);
      await openGameAs(page, "/", "桌面应用牌友");
      await page.getByTestId("join-friend-room").click();
      const input = page.getByTestId("join-friend-room-input");
      const submit = page.getByRole("button", { name: "加入房间" });
      await expect(input).toBeFocused();
      await input.fill("https://example.org/not-an-invite");
      await submit.click();
      await expect(page.getByRole("alert")).toContainText("有效的好友房号");
      await input.fill(viewport.width === 375 ? roomId! : new URL(`/invite/${roomId}`, host.url()).href);
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect(submit).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath("join-friend-room.png") });
      await submit.click();
      await expect(page.getByRole("heading", { name: "座位已满，等待房主安排" })).toBeVisible();
      await expect(page.getByTestId("friend-seat-instruction")).toContainText("可请房主移除一位电脑");
      await expect(page.getByTestId("lobby-start")).toHaveCount(0);
      await host.getByTestId("bot-settings-1").click();
      await host.getByTestId("seat-1").getByRole("button", { name: "移除机器人" }).click();
      await expect(page.getByRole("heading", { name: "请先选择座位" })).toBeVisible();
      await page.getByTestId("claim-seat-1").click();
      await expect(page.getByTestId("lobby-ready")).toBeEnabled();
      await expect(host.getByTestId("seat-1")).toContainText("桌面应用牌友");
    } finally {
      await hostContext.close();
    }
  });
}
