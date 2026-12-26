import { expect, test, type Page } from "@playwright/test";
import { finishDeclarationIfNeeded, startLobbyAction } from "./helpers/game";
import { groupHandCards } from "../../client/src/utils/cardSort";

test.use({ hasTouch: true, isMobile: true });

async function enter(page: Page) {
  await page.addInitScript(() => localStorage.setItem("sise_context_hints_v1", '{"enabled":false}'));
  await page.goto("/?e2eDebug=1");
  await startLobbyAction(page);
  await finishDeclarationIfNeeded(page);
}

async function scenario(page: Page, name: string) {
  await page.evaluate(id => (window as any).__siseLocalTest.setupScenario(id), name);
  await expect.poll(() => page.evaluate(() => (window as any).__siseLocalTest.getLastResult()))
    .toMatchObject({ scenario: name, ok: true });
}

test("visual grouping keeps every physical copy and separates complete groups from loose cards", () => {
  const copies = (color: string, type: string, n = 1) =>
    Array.from({ length: n }, (_, i) => ({ color, type, id: `${color}-${type}-${i}` }));
  const hand = [
    ...copies("yellow", "shi"), ...copies("white", "zu"), ...copies("red", "zu"),
    ...copies("yellow", "zu"), ...copies("green", "shi", 2), ...copies("white", "ma", 3),
    ...copies("red", "pao"), ...copies("red", "ju"), ...copies("red", "ma"),
    ...copies("gold", "bo"), ...copies("yellow", "xiang", 4),
  ];
  const original = hand.map(card => card.id);
  const { cards, boundaries } = groupHandCards(hand);
  expect(cards.map(card => card.id).sort()).toEqual([...original].sort());
  expect(hand.map(card => card.id)).toEqual(original);
  expect([...boundaries]).toEqual([
    "yellow-xiang-0", "white-ma-0", "red-ju-0", "yellow-zu-0", "green-shi-0", "yellow-shi-0",
  ]);
});

for (const [width, height] of [[375, 667], [568, 320], [1024, 768]]) {
  test(`grouping and restoring a full hand preserves a chi draft at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await enter(page);
    await scenario(page, "chi_local_upper_full_hand");
    const toggle = page.getByTestId("toggle-hand-grouping");
    const selected = page.getByTestId("hand-card-d1");
    const hand = page.locator(".hand-card[data-card-id]");
    const ids = () => hand.evaluateAll(cards => cards.map(card => card.getAttribute("data-card-id")));
    await expect(hand).toHaveCount(20);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    const original = await ids();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.hand-card[data-group-boundary="true"]').first()).toBeAttached();
    expect((await ids()).slice(0, 3)).toEqual(["d3", "d4", "full-01"]);
    expect((await ids()).sort()).toEqual([...original].sort());
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("action-chi")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("action-chi")).toBeEnabled();
    await page.screenshot({ path: info.outputPath("grouped.png"), mask: [page.locator(".seat-name")] });
    await toggle.press("Enter");
    await expect.poll(ids).toEqual(original);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
  });
}

test("protected cards explain themselves while waiting and quick discard requires explicit opt-in", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await enter(page);
  await scenario(page, "protected_kan_wait");
  const status = page.getByTestId("discard-protection-status");
  for (const id of ["general", "gold"]) {
    const card = page.getByTestId(`hand-card-protected-${id}`);
    await card.tap();
    await expect(status).toContainText("将牌和金条不能当普通弃牌打出");
    await expect(card).toHaveAttribute("aria-pressed", "false");
  }
  await scenario(page, "protected_kan_discard");
  const legal = page.getByTestId("hand-card-legal-discard");
  const discard = page.getByTestId("discard-confirm");
  await legal.dblclick();
  await expect(discard).toBeEnabled();
  await page.getByTestId("game-settings").click();
  await page.getByTestId("settings-category-assist").click();
  const setting = page.getByTestId("double-click-discard");
  await expect(setting).toHaveAttribute("aria-checked", "false");
  await setting.click();
  await expect(setting).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-panel")).toHaveCount(0);
  await page.getByTestId("hand-card-protected-kan-0").dblclick();
  await expect(status).toContainText("本局须保 1 坎");
  await expect(discard).toBeDisabled();
  await legal.press("Enter");
  await legal.press("Enter");
  await expect(discard).toBeDisabled();
  await legal.dblclick();
  await expect(legal).toHaveCount(0);
});
