import { test, expect, type Page } from '@playwright/test';
import { stageDeclarationForTest } from './helpers/game';

async function chooseLesson(page: Page, track: 'beginner' | 'mahjong') {
  await page.getByTestId('tutorial-entry').click();
  await page.getByTestId(`tutorial-track-${track}`).click();
  if (track === 'beginner') {
    await page.getByTestId('tutorial-answer-red-ma').click();
    await page.getByTestId('tutorial-next-question').click();
    await page.getByTestId('tutorial-answer-red-pao').click();
  } else {
    await page.getByTestId('tutorial-answer-center').click();
  }
  await page.getByTestId('tutorial-start-table').click();
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 568, height: 320 }, { width: 375, height: 667 }]) {
  test(`authoritative tutorial completes and resumes at ${viewport.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto('/?e2eDebug=1');
    if (viewport.width === 375) await page.getByTestId('senior-mode-entry').click();
    const track = viewport.width === 568 ? 'mahjong' : 'beginner';
    await chooseLesson(page, track);
    const guide = page.getByTestId('tutorial-guide');
    await expect(guide).toHaveAttribute('data-step', 'intro');
    await expect(guide).toHaveAttribute('data-track', track);
    await expect(page.getByTestId('game-auto-play')).toHaveCount(0);
    const box = await guide.boundingBox();
    expect(box && box.y >= 0 && box.y + box.height <= viewport.height).toBeTruthy();
    await page.getByRole('button', { name: '开始演练', exact: true }).press('Enter');
    await expect(guide).toHaveAttribute('data-step', 'grab');
    await expect(page.locator('.response-slot.tutorial-anchor')).toBeVisible();
    await expect(guide.getByRole('status')).toContainText(track === 'mahjong' ? '其他人' : '上家打的');
    await page.screenshot({ path: testInfo.outputPath(`tutorial-grab-${viewport.width}.png`) });
    await page.getByTestId('action-pass').click();
    await expect(page.getByTestId('action-chi')).toBeEnabled({ timeout: 20000 });
    await expect(guide.getByRole('status')).toContainText('红炮');
    await expect(page.locator('.hand-viewport.tutorial-anchor')).toBeVisible();
    await page.getByTestId('action-chi').click();
    await expect(guide).toHaveAttribute('data-step', 'discard_chi');
    await page.reload();
    await expect(guide).toHaveAttribute('data-step', 'discard_chi', { timeout: 20000 });
    await expect(guide).toHaveAttribute('data-track', track);
    const [firstDiscard, secondDiscard] = track === 'mahjong' ? ['pao', 'shi'] : ['shi', 'pao'];
    await page.getByTestId(`hand-card-white_${firstDiscard}_01`).click();
    await page.getByTestId('discard-confirm').click();
    await expect(guide).toHaveAttribute('data-step', 'peng');
    await expect(page.getByTestId('action-peng')).toBeEnabled({ timeout: 20000 });
    await page.getByTestId('action-peng').click();
    await expect(guide).toHaveAttribute('data-step', 'discard_peng');
    const hint = guide.getByTestId('tutorial-hint');
    await expect(hint).toHaveAttribute('aria-expanded', 'false');
    await hint.press('Enter');
    await expect(hint).toHaveAttribute('aria-expanded', 'true');
    await expect(guide.getByRole('status')).toContainText('白');
    await page.getByTestId(`hand-card-white_${secondDiscard}_01`).click();
    await page.getByTestId('discard-confirm').click();
    await expect(page.getByTestId('action-hu')).toBeEnabled({ timeout: 20000 });
    await expect(hint).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('action-hu').click();
    const practice = page.getByTestId('tutorial-practice');
    await expect(practice).toBeEnabled({ timeout: 20000 });
    for (const action of ['tutorial-practice', 'tutorial-invite', 'tutorial-return-to-modes']) {
      await expect(page.getByTestId(action)).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByTestId('settlement-scroll-region')).toBeInViewport();
    await expect(page.getByTestId('tutorial-practice-intro')).toContainText('庄家发 21 张');
    if (viewport.width === 1280) {
      await page.getByTestId('tutorial-invite').click();
      await expect(page.getByTestId('seat-grid')).toBeVisible({ timeout: 20000 });
      await expect(page.getByTestId('tutorial-entry')).toHaveCount(0);
    } else if (viewport.width === 568) {
      let roomRequests = 0;
      let sockets = 0;
      page.on('request', request => {
        if (/^\/(?:rooms|matchmake)(?:\/|$)/.test(new URL(request.url()).pathname)) roomRequests++;
      });
      page.on('websocket', () => sockets++);
      await page.context().setOffline(true);
      await practice.click();
      await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getRoomState()?.roomId))
        .toBe('offline-practice');
      await expect(page.getByTestId('opponent-hand-count')).toHaveCount(3, { timeout: 20000 });
      await expect(page.getByTestId('game-interaction')).toHaveCount(0);
      expect(roomRequests).toBe(0);
      expect(sockets).toBe(0);

      // The deterministic declaration, special-draw and settlement fixtures
      // below use the online room's debug_setup message, unavailable locally.
      await page.getByTestId('game-settings').click();
      await page.getByTestId('game-exit').click();
      await page.getByTestId('confirm-exit').click();
      await expect(page.getByTestId('mode-practice_bots')).toBeVisible();
      await page.context().setOffline(false);
      await page.evaluate(() => (window as any).__siseLocalTest.startServerPractice());
      await expect(page.getByTestId('opponent-hand-count')).toHaveCount(3, { timeout: 20000 });
      await stageDeclarationForTest(page);
      const declaration = page.getByTestId('declaration-guidance');
      const confirm = page.getByTestId('confirm-declaration');
      await expect(declaration).toContainText('普通鱼 8 分，金条鱼 24 分');
      await expect(declaration).toBeInViewport({ ratio: 1 });
      await expect(confirm).toBeInViewport({ ratio: 1 });
      await confirm.click();
      await expect(declaration).toContainText('拿不准可少报');
      await expect(declaration).toContainText('不能少于报出的数量');
      await confirm.click();
      await expect(page.locator('main.layout')).toHaveClass(/playing/);

      await page.evaluate(() => (window as any).__siseLocalTest.setupScenario('chi_draw_special_confirm'));
      const specialHint = page.locator('[data-testid="context-hint"][data-concept="practiceSpecial"]');
      await expect(specialHint).toContainText('自己摸到将或金条不能过给下家');
      await expect(specialHint).toBeInViewport({ ratio: 1 });
      await specialHint.getByRole('button', { name: '关闭这条提示', exact: true }).click();
      await expect(page.getByTestId('action-chi')).toBeFocused();

      await page.evaluate(() => (window as any).__siseLocalTest.setupScenario('settlement_hu'));
      await expect(page.getByTestId('practice-settlement-intro')).toContainText('流局时四家都参与互付');
      await page.getByTestId('practice-return-to-modes').click();
      await page.evaluate(() => (window as any).__siseLocalTest.startServerPractice());
      await expect(page.getByTestId('opponent-hand-count')).toHaveCount(3, { timeout: 20000 });
      await stageDeclarationForTest(page);
      await expect(declaration).not.toContainText('普通鱼 8 分');
      await page.getByTestId('game-settings').click();
      await page.getByRole('button', { name: /辅助功能/ }).click();
      await page.getByTestId('context-hints-reset').click();
      await page.keyboard.press('Escape');
      await expect(declaration).toContainText('普通鱼 8 分');
    } else {
      await page.getByTestId('tutorial-return-to-modes').click();
      await expect(page.getByTestId('tutorial-entry')).toBeFocused();
      await expect(page.getByTestId('mode-friends')).toBeVisible();
      await expect(page.getByTestId('mode-quick_match')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('tutorial-entry')).toBeVisible();
    }
    await expect(guide).toHaveCount(0);
  });
}

test('players can try again, switch lessons and return to the lobby before opening a room', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  const creations: unknown[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/rooms' && request.method() === 'POST') {
      creations.push(request.postDataJSON());
    }
  });
  await page.goto('/');
  const entry = page.getByTestId('tutorial-entry');
  await entry.press('Enter');
  const dialog = page.getByTestId('tutorial-entry-dialog');
  const feedback = dialog.getByRole('status');
  await expect(dialog).toBeInViewport();
  await dialog.getByTestId('tutorial-track-beginner').press('Enter');
  await dialog.getByTestId('tutorial-answer-yellow-ma').press('Enter');
  await expect(feedback).toContainText('黄');
  await expect(dialog.getByTestId('tutorial-next-question')).toHaveCount(0);
  await dialog.getByTestId('tutorial-answer-red-ma').press('Enter');
  await dialog.getByTestId('tutorial-next-question').press('Enter');
  await dialog.getByTestId('tutorial-answer-green-pao').press('Enter');
  await expect(feedback).toContainText('同色');
  await expect(dialog.getByTestId('tutorial-start-table')).toHaveCount(0);
  await dialog.getByTestId('tutorial-change-track').press('Enter');
  await dialog.getByTestId('tutorial-track-mahjong').press('Enter');
  await dialog.getByTestId('tutorial-answer-hand').press('Enter');
  await expect(feedback).toContainText('全桌');
  await dialog.getByTestId('tutorial-answer-center').press('Enter');
  await expect(dialog.getByTestId('tutorial-start-table')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  await entry.click();
  await dialog.getByTestId('tutorial-track-mahjong').click();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  expect(creations).toEqual([]);
});

test.describe('tutorial room creation', () => {
  // A controlling service worker can bypass the simulated HTTP failure.
  test.use({ serviceWorkers: 'block' });

  test('a failed request can be retried with the chosen lesson', async ({ page }) => {
    await page.route('**/rooms', route => route.fulfill({ status: 503, json: { ok: false } }), { times: 1 });
    await page.goto('/');
    await chooseLesson(page, 'mahjong');
    const dialog = page.getByTestId('tutorial-entry-dialog');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByTestId('tutorial-start-table').click();
    await expect(page.getByTestId('tutorial-guide')).toHaveAttribute('data-track', 'mahjong');
  });

  test('a stalled request times out and waits for one explicit retry', async ({ page }) => {
    const requests: string[] = [];
    await page.route('**/rooms', async route => {
      requests.push(route.request().postDataJSON().tutorialTrack);
      if (requests.length > 1) await route.continue();
    });
    await page.clock.install();
    await page.goto('/');
    await chooseLesson(page, 'mahjong');
    const dialog = page.getByTestId('tutorial-entry-dialog');
    const start = dialog.getByTestId('tutorial-start-table');
    await expect(start).toBeDisabled();
    await expect.poll(() => requests.length).toBe(1);
    await page.clock.fastForward(15_000);
    await expect(dialog.getByRole('alert')).toContainText('创建教学房超时');
    await expect(dialog.getByTestId('tutorial-answer-center')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByTestId('tutorial-close')).toBeEnabled();
    await expect(start).toBeFocused();
    expect(requests).toEqual(['mahjong']);
    await start.evaluate(button => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(page.getByTestId('tutorial-guide')).toHaveAttribute('data-track', 'mahjong');
    expect(requests).toEqual(['mahjong', 'mahjong']);
  });
});

test('tutorial works with storage disabled and explicit exit clears guidance', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem', 'removeItem']) Object.defineProperty(Storage.prototype, name, { value() { throw new DOMException('disabled', 'SecurityError'); } });
  });
  await page.goto('/');
  await chooseLesson(page, 'beginner');
  await expect(page.getByTestId('tutorial-guide')).toHaveAttribute('data-step', 'intro');
  await expect(page.getByTestId('tutorial-guide').getByRole('status')).toContainText('认牌');
  await page.getByTestId('game-settings').click();
  await page.getByTestId('game-exit').click();
  await page.getByRole('button', { name: '确认退出', exact: true }).click();
  await expect(page.getByTestId('tutorial-guide')).toHaveCount(0);
  await expect(page.getByTestId('tutorial-entry')).toBeVisible();
});
