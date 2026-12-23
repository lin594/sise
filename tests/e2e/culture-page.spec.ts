import { test, expect } from '@playwright/test';
import { openGameAs } from './helpers/game';
for (const viewport of [{width:568,height:320},{width:375,height:667},{width:1024,height:768},{width:1440,height:900}]) test(`culture page is reachable, readable and returns to practice at ${viewport.width}`, async ({page}) => {
  await page.setViewportSize(viewport);
  await openGameAs(page,'/','认牌');
  await expect(page.getByTestId('culture-entry')).toBeVisible();
  await page.getByTestId('culture-entry').click();
  await expect(page).toHaveURL(/\/culture.html$/);
  await expect(page.getByRole('heading',{name:'把 117 张牌认清楚'})).toBeVisible();
  for (const color of ['red', 'yellow']) {
    await expect(page.locator(`.suit.${color} .card`)).toHaveText(['帥', '仕', '相', '俥', '傌', '炮', '兵']);
  }
  for (const color of ['green', 'white']) {
    await expect(page.locator(`.suit.${color} .card`)).toHaveText(['將', '士', '象', '車', '馬', '包', '卒']);
  }
  await expect(page.locator('header')).toContainText('“自己练习”');
  await expect(page.locator('header')).toContainText('“跟着教学玩”');
  await expect(page.locator('header')).toContainText('“直接练一局”');
  await expect(page.locator('.gold + .note')).toContainText('“牌面辅助颜色”');
  const redInk = await page.locator('.suit.red .card').first().evaluate(el => getComputedStyle(el).color);
  const nobles = page.locator('.gold .card');
  await expect(nobles).toHaveText(['公', '侯', '伯', '子', '男']);
  for (const noble of await nobles.all()) await expect(noble).toHaveCSS('color', redInk);
  await expect(page.locator('body')).not.toContainText(/待确认|尚未最终确认|维护者确认|交叉核对|服务端/);
  await expect(page.getByRole('heading', { name: '这一桌怎么玩' })).toBeVisible();
  await expect(page.locator('body')).toContainText('小胡赢家坐庄');
  await expect(page.getByRole('link', { name: 'AGPL-3.0 许可证' })).toHaveAttribute('href', 'https://github.com/lin594/sise/blob/main/LICENSE');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.getByTestId('culture-practice').click();
  await expect(page.getByTestId('mode-practice_bots')).toBeVisible();
  await page.getByTestId('open-rules').click();
  const culture = page.getByTestId('rules-culture-entry');
  await expect(culture).toHaveAttribute('target','_blank');
  const popupPromise = page.waitForEvent('popup'); await culture.click(); const popup = await popupPromise;
  await expect(popup).toHaveURL(/\/culture.html$/); await popup.close();
  await expect(page.getByTestId('rules-panel')).toBeVisible();
  await page.getByText('怎样计分', { exact: true }).click();
  await expect(page.getByText(/三名闲家之间再按坎、开、鱼互付/)).toContainText('流局时四家都按坎、开、鱼互付');
  await expect(page.getByText(/三名闲家之间再按坎、开、鱼互付/)).toContainText('普通鱼计 8 分，金条鱼计 24 分');
  await page.getByTestId('close-rules').click();
  await page.getByTestId('mode-practice_bots').click();
  await expect(page.getByTestId('game-control-header')).toBeVisible();
});

test("complete rules render on site without a connection to GitHub", async ({ page }) => {
  await page.route("https://github.com/**", route => route.abort());
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/culture.html");
  await page.getByRole("link", { name: "查看完整玩法" }).click();
  await expect(page).toHaveURL(/\/rules\.html$/);
  await expect(page.getByRole("heading", { name: "游戏规则", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "6. 声明与结算" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "7. 版本与恢复" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
