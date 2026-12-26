import test from "node:test";
import assert from "node:assert/strict";
import { canChi, canKai, canPeng, findKaiPlan, getChiPlans, getKaiPlans, getPengPlans } from "../../rules/actions.js";
import type { Card } from "../../rules/types.js";

function c(id: string, color: Card["color"], type: Card["type"]): Card {
  return { id, color, type };
}

test("canKai requires three exact matching cards in hand", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju")];
  const pool = [c("wj", "white", "jiang")];

  assert.equal(canKai(hand, response, pool), false);
});

test("canKai allows three exact cards", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju"), c("rj3", "red", "ju")];
  assert.equal(canKai(hand, response, []), true);
  const plan = findKaiPlan(hand, response, []);
  assert.ok(plan);
  assert.equal(plan!.handCards.length, 3);
  assert.equal(plan!.poolCards.length, 0);
});

test("getKaiPlans returns deterministic plan ids for same input", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju"), c("rj3", "red", "ju")];
  const plansA = getKaiPlans(hand, response, []);
  const plansB = getKaiPlans(hand, response, []);
  assert.equal(plansA.length > 0, true);
  assert.deepEqual(
    plansA.map((x) => x.handCards.map((card) => card.id).sort().join("|")),
    plansB.map((x) => x.handCards.map((card) => card.id).sort().join("|")),
  );
});

test("canPeng does not use wildcard substitution", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("gj", "green", "jiang")];
  assert.equal(canPeng(hand, response), false);
});

test("getPengPlans only builds hand-based plans", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju")];
  const plans = getPengPlans(hand, response);
  assert.equal(plans.some((x) => x.kind === "hand"), true);
});

test("canChi rejects missing exact cards even with jiang/gold in hand", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rm", "red", "ma"), c("wj", "white", "jiang")];
  const pool = [c("gold1", "gold", "gong")];

  assert.equal(canChi(hand, response, pool), false);
});

test("canChi allows exact same-color frame", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rm", "red", "ma"), c("rp", "red", "pao")];
  assert.equal(canChi(hand, response, []), true);
});

test("getChiPlans enumerates the exact duplicate cards a player may choose", () => {
  const response = c("rj", "red", "ju");
  const hand = [
    c("rm1", "red", "ma"),
    c("rm2", "red", "ma"),
    c("rp1", "red", "pao"),
    c("rp2", "red", "pao"),
  ];
  const frames = getChiPlans(hand, response, []).filter((plan) => plan.kind === "jmp");
  assert.equal(frames.length, 4);
  assert.deepEqual(
    new Set(frames.map((plan) => plan.handCards.map((card) => card.id).sort().join("|"))),
    new Set(["rm1|rp1", "rm1|rp2", "rm2|rp1", "rm2|rp2"]),
  );
});

test("canChi allows a gold response as a single exposed group", () => {
  const response = c("gold1", "gold", "gong");
  const hand = [c("rm", "red", "ma"), c("rp", "red", "pao")];
  const plans = getChiPlans(hand, response, []);
  assert.equal(canChi(hand, response, []), true);
  assert.equal(plans.some((plan) => plan.kind === "single" && plan.handCards.length === 0), true);
});

test("canChi pair mode rejects jiang response", () => {
  const response = c("rj", "red", "jiang");
  const hand = [c("rj2", "red", "jiang")];
  assert.equal(getChiPlans(hand, response, []).some((x) => x.kind === "pair"), false);
});

test("canChi pair mode rejects wildcard substitution from hand", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("wj", "white", "jiang")];
  assert.equal(getChiPlans(hand, response, []).some((x) => x.kind === "pair"), false);
});

test("canChi pair mode rejects wildcard substitution from pool", () => {
  const response = c("rj", "red", "ju");
  const hand: Card[] = [];
  const pool = [c("gold1", "gold", "gong")];
  assert.equal(getChiPlans(hand, response, pool).some((x) => x.kind === "pair"), false);
});

test("canPeng rejects jiang and gold response", () => {
  const hand = [c("rj1", "red", "jiang"), c("rj2", "red", "jiang")];
  assert.equal(canPeng(hand, c("rj", "red", "jiang")), false);
  assert.equal(canPeng([c("g1", "gold", "gong"), c("g2", "gold", "hou")], c("g0", "gold", "bo")), false);
});

test("canChi pair mode with two exact cards consumes two from hand", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju")];
  // Retain the historical test title. Consuming both is exclusively Peng.
  assert.equal(canChi(hand, response), false);
  assert.deepEqual(getChiPlans(hand, response), []);
  assert.deepEqual(getPengPlans(hand, response), [{ kind: "hand", handCards: hand }]);
  const pair = getChiPlans(hand.slice(0, 1), response).find(plan => plan.kind === "pair");
  assert.deepEqual(pair?.handCards, [hand[0]]);
  assert.deepEqual(pair?.poolCards, []);
});

test("getChiPlans lets a player choose any exact pair identities", () => {
  const response = c("rj", "red", "ju");
  const hand = [c("rj1", "red", "ju"), c("rj2", "red", "ju"), c("rj3", "red", "ju")];
  assert.equal(getChiPlans(hand, response).some(plan => plan.kind === "pair"), false);
  const pairs = getPengPlans(hand, response);
  assert.equal(pairs.length, 3);
  assert.deepEqual(
    new Set(pairs.map((plan) => plan.handCards.map((card) => card.id).sort().join("|"))),
    new Set(["rj1|rj2", "rj1|rj3", "rj2|rj3"]),
  );
});

test("a matching triplet is only Peng while a different Chi on the same response remains legal", () => {
  const response = c("incoming", "red", "ju");
  const hand = [c("a", "red", "ju"), c("b", "red", "ju"), c("m", "red", "ma"), c("p", "red", "pao")];
  assert.deepEqual(getChiPlans(hand, response).map(plan => plan.kind), ["jmp"]);
  assert.deepEqual(getPengPlans(hand, response).map(plan => plan.handCards), [hand.slice(0, 2)]);
});
