import test from "node:test";
import assert from "node:assert/strict";
import { FourColorGameRoom } from "../../rooms/GameRoom.js";
import { GameState, PlayerState } from "../../schema/game-state.schema.js";
import { calculateVisibleGroupScore } from "../../rooms/flow/match-runtime.js";
import { createPendingResponse } from "../../rooms/flow/support.js";
import { readTableTransitions } from "../../rooms/flow/table-presentation.js";
import type { Card } from "../../rules/types.js";

function fixture() {
  const room = new FourColorGameRoom() as any;
  room.state = new GameState();
  room.state.phase = "playing";
  room.state.roomMode = "friends";
  // These deterministic flow tests assert synchronous resolution; timing
  // privacy has a dedicated real-timer regression in game-loop.test.ts.
  room.collectiveResponseWindowMs = 0;
  room.playerOrder = ["A", "B", "C", "D"];
  for (const id of room.playerOrder) {
    const player = new PlayerState(); player.clientId = id; player.name = id;
    room.state.players.set(id, player);
    room.playerHands.set(id, [{ id: `${id}-shi`, color: "white", type: "shi" }]);
  }
  room.broadcastAvailableActions = () => {};
  room.tickBots = () => {};
  room.state.pollOriginPlayerId = "B";
  room.state.responsePhase = "collective";
  return room;
}
const card = (id: string, color: Card["color"], type: Card["type"]): Card => ({ id, color, type });

test("drawer chooses an eat in the fresh local phase and its actual cards fly", () => {
  const room = fixture();
  room.playerHands.set("B", [card("ju", "red", "ju"), card("pao", "red", "pao"), card("spare", "yellow", "ma")]);
  room.pendingResponse = createPendingResponse("B", card("draw", "red", "ma"), "draw");
  for (const id of room.playerOrder) room.pendingResponse.collectives.set(id, { action: "pass" });
  room.resolveCollectivePhase();
  assert.equal(room.state.responsePhase, "local_draw");
  const chi = room.getAvailableActions("B").find((item: any) => item.action === "chi");
  assert.equal(chi.enabled, true);
  room.executeEat("B", chi.candidates[0].id);
  assert.deepEqual(room.playerHands.get("B").map((item: Card) => item.id), ["spare"]);
  assert.equal(room.awaitingDiscardOwnerId, "B");
  const moves = readTableTransitions(room.state.tableTransitionsJson).find((event) => event.kind === "meld")!.moves;
  assert.deepEqual(moves.map((move) => move.card.type).sort(), ["ju", "ma", "pao"]);
  assert.equal(moves.filter((move) => move.from.zone === "hand").length, 2);
  room.clearCollectiveTimer();
});

test("all-pass collective auto-flows an uneatable draw from B to C", () => {
  const room = fixture();
  room.pendingResponse = createPendingResponse("B", card("draw", "red", "ma"), "draw");
  for (const id of room.playerOrder) room.pendingResponse.collectives.set(id, { action: "pass" });
  room.startCollectivePolling = () => { throw new Error("second collective"); };
  room.resolveCollectivePhase();
  assert.equal(room.pendingResponse.ownerId, "C");
  assert.equal(room.state.responsePhase, "local_upper");
  assert.equal(room.state.pollOriginPlayerId, "B");
  assert.equal(room.state.players.get("B").discardPile.length, 1);
  assert.equal(readTableTransitions(room.state.tableTransitionsJson).filter((event) => event.kind === "flow").length, 1);
  for (const id of ["A", "B", "D"]) assert.equal(room.getAvailableActions(id).some((item: any) => item.enabled), false);
});

test("gold response settles as singles and single-eat auto hu does not count it twice", () => {
  for (const eat of [false, true]) {
    const room = fixture();
    room.playerHands.set("B", [card("bo", "gold", "bo"), card("zi", "gold", "zi")]);
    room.pendingResponse = createPendingResponse("B", card("gong", "gold", "gong"), "draw");
    if (eat) {
      room.state.responsePhase = "local_draw";
      const chi = room.getAvailableActions("B").find((item: any) => item.action === "chi");
      let result: any;
      room.endRound = () => { result = room.buildRoundResultPlayers("B", []); };
      assert.equal(room.executeEat("B", chi.candidates[0].id), true);
      const winner = result.find((item: any) => item.clientId === "B");
      assert.equal(winner.winningGroups.length, 0);
      assert.equal(winner.exposedArea.length, 1);
      assert.equal(winner.resolvedHandGroups.length, 2);
      assert.equal(winner.totalScore, 36);
    } else {
      const winner = room.buildRoundResultPlayers("B", []).find((item: any) => item.clientId === "B");
      assert.deepEqual(winner.winningGroups.map((group: any) => group.key), ["SingleGold"]);
      assert.deepEqual(winner.resolvedHandGroups.map((group: any) => group.key), ["SingleGold", "SingleGold"]);
      assert.equal(winner.totalScore, 36);
      assert.equal(winner.scoreBreakdown.some((item: any) => item.key.includes("GoldTriplet")), false);
    }
  }
});

test("presentation blocks actions and starts the shared response window only after reveal", async () => {
  const room = fixture();
  room.clients.push({ sessionId: "viewer", send: () => {} });
  room.pendingResponse = createPendingResponse("B", card("draw", "red", "ma"), "draw");
  room.playerHands.set("B", [card("ju", "red", "ju"), card("pao", "red", "pao"), card("spare", "yellow", "ma")]);
  room.playerHands.set("C", [card("ma-1", "red", "ma"), card("ma-2", "red", "ma")]);
  room.state.players.get("C").connected = true;
  room.startCollectivePolling();
  const event = readTableTransitions(room.state.tableTransitionsJson)[0]!;
  assert.equal(event.endsAt - event.startsAt, 1200);
  assert.equal(room.state.responseEndsAt, 0);
  assert.deepEqual(room.getAvailableActions("B"), []);
  room.clearPresentation();
  room.clients.length = 0;
  room.collectiveResponseWindowMs = 40;
  room.startCollectivePolling();
  // 内部游标可以停在 B 来保护隐私；B 自己未来可吃的选择允许提前预选，
  // 真正可碰的 C 仍能在同一共享窗口内并发提交。
  assert.equal(room.collectiveResponderId, "B");
  assert.equal(room.state.activeResponderId, "");
  assert.equal(
    room.buildClientDecisionView("B").availableActions.some(
      (item: any) => item.action === "chi" && item.deferred,
    ),
    true,
  );
  assert.equal(
    room.buildClientDecisionView("C").availableActions.some((item: any) => item.action === "peng"),
    true,
  );
  assert.ok(room.state.responseEndsAt > Date.now());
  room.clearCollectiveTimer();
});

test("another seat's Peng interrupts before the drawer's local eat decision", () => {
  const room = fixture();
  room.playerHands.set("B", [card("ju", "red", "ju"), card("pao", "red", "pao"), card("spareB", "yellow", "ma")]);
  room.playerHands.set("C", [card("ma1", "red", "ma"), card("ma2", "red", "ma"), card("spareC", "white", "shi")]);
  room.pendingResponse = createPendingResponse("B", card("draw", "red", "ma"), "draw");
  const peng = room.getAvailableActions("C", true).find((item: any) => item.action === "peng").candidates[0];
  room.pendingResponse.collectives.set("C", { action: "peng", candidateId: peng.id });
  room.resolveCollectivePhase();
  assert.equal(room.playerHands.get("B").length, 3);
  assert.equal(room.state.players.get("C").exposedArea.length, 3);
  assert.equal(room.awaitingDiscardOwnerId, "C");
});

test("C's local eat removes only B's target discard and flies from B's flow", () => {
  const room = fixture();
  room.playerHands.set("C", [card("ma1", "red", "ma"), card("spare", "white", "shi")]);
  room.pendingResponse = createPendingResponse("B", card("draw", "red", "ma"), "draw");
  room.pendingResponse.collectives.set("B", { action: "pass" });
  room.ops.pushDiscard("B", card("old", "green", "ju"));
  room.resolveCollectivePhase();
  assert.equal(room.pendingResponse.ownerId, "C");
  assert.equal(room.state.responsePhase, "local_upper");
  const chi = room.getAvailableActions("C").find((item: any) => item.action === "chi").candidates[0];
  assert.equal(room.executeEat("C", chi.id), true);
  assert.deepEqual([...room.state.players.get("B").discardPile].map((c: Card) => c.id), ["old"]);
  const event = readTableTransitions(room.state.tableTransitionsJson).find((event) => event.kind === "meld")!;
  assert.deepEqual(event.moves[0].from, { zone: "flow", playerId: "B" });
  assert.equal(room.state.players.get("C").exposedArea.length, 2);
});


test("a single human downstream preview never blocks the bot drawer's own Chi", () => {
  const room = fixture();
  room.collectiveResponseWindowMs = undefined;
  room.state.roomMode = "practice";
  room.state.players.get("C").connected = true;
  for (const id of ["A", "B", "D"]) {
    room.state.players.get(id).isConfiguredBot = true;
    room.botIds.add(id);
  }
  const hand = [card("preview-ju", "red", "ju"), card("preview-pao", "red", "pao"), card("preview-spare", "green", "shi")];
  room.playerHands.set("C", hand);
  room.playerHands.set("B", hand.map(item => ({ ...item, id: `bot-${item.id}` })));
  room.pendingResponse = createPendingResponse("B", card("preview-draw", "red", "ma"), "draw");
  room.collectiveQueue = ["B", "C", "D", "A"];
  room.collectiveCursor = 0;
  for (const id of ["A", "B", "D"]) room.pendingResponse.collectives.set(id, { action: "pass" });
  const choices = room.getAvailableActions("C", true);
  assert.equal(choices.some((entry: any) => entry.action === "chi" && entry.deferred), true);
  assert.equal(room.hasCollectiveActionBeyondPass("C"), false);
  assert.equal(room.currentCollectiveResponseWindowMs(), 0);
  assert.equal(room.pendingResponse.collectives.has("C"), false, "the human never clicks or votes");
  room.collectiveResponseEndsAt = Date.now();
  room.advanceCollectivePolling();
  assert.equal(room.state.responsePhase, "local_draw");
  assert.equal(room.pendingResponse.ownerId, "B");
  const chi = room.getAvailableActions("B").find((entry: any) => entry.action === "chi");
  assert.equal(chi.enabled, true);
  assert.equal(room.executeEat("B", chi.candidates[0].id), true);
  assert.equal(room.state.players.get("B").exposedArea.some((entry: any) => entry.id === "preview-draw"), true);
  assert.deepEqual(room.playerHands.get("C"), hand);
  room.clearCollectiveTimer();
});

test("legacy Chi triples settle as one-point Peng while pairs remain free and declared kans remain concealed", () => {
  const room = fixture();
  const player = room.state.players.get("B") as PlayerState;
  const copies = (type: Card["type"], n: number) => Array.from({ length: n }, (_, i) => card(type + i, "red", type));
  player.declaredKongs = 1;
  room.playerHands.set("B", copies("pao", 3));
  room.ops.pushExposedGroup("B", copies("ju", 2), false, "chi");
  assert.equal(calculateVisibleGroupScore(player), 0);
  room.ops.pushExposedGroup("B", copies("ma", 3), false, "chi");
  assert.equal(calculateVisibleGroupScore(player), 1);
  const winner = room.buildRoundResultPlayers("B", [])[1];
  assert.deepEqual(winner.exposedGroupKinds, ["chi", "peng"]);
  assert.deepEqual(winner.resolvedHandGroups.map((group: { key: string }) => group.key), ["Triplet"]);
  assert.equal(winner.totalScore, (3 + 1 + 3) * 3);
  const peng = winner.scoreBreakdown.find((line: { key: string }) => line.key.startsWith("HuWin:Peng:"));
  assert.equal(peng.unit, 1);
  assert.equal(peng.label, "红马碰");
  assert.equal(peng.total, 3);
  const draw = room.buildRoundResultPlayers(null, [])[1];
  assert.equal(draw.totalScore, 3 * 3, "only the concealed kan participates in mutual payments");
  assert.deepEqual([...player.exposedGroupKinds], ["chi", "chi"], "scoring does not mutate the source snapshot");
  player.exposedGroupKinds.clear();
  assert.equal(calculateVisibleGroupScore(player), 1);
  assert.deepEqual(room.buildRoundResultPlayers("B", [])[1].exposedGroupKinds, ["", "peng"]);
});
