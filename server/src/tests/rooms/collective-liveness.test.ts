import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FourColorGameRoom } from "../../rooms/GameRoom.js";
import { createPendingResponse } from "../../rooms/flow/support.js";
import { GameState, PlayerState } from "../../schema/game-state.schema.js";
import type { Card } from "../../rules/types.js";

function card(id: string, type: Card["type"] = "ju"): Card {
  return { id, type, color: "red" };
}

function setup(t: TestContext, mode: "friends" | "practice" = "friends") {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const room = new FourColorGameRoom() as any;
  t.after(() => room.onDispose());
  room.state = new GameState();
  room.state.roomMode = mode;
  room.state.phase = "playing";
  room.state.responsePhase = "collective";
  room.collectiveResponseWindowMs = undefined;
  room.playerOrder = ["A", "B", "C", "D"];
  for (const id of room.playerOrder) {
    const player = new PlayerState();
    player.clientId = id;
    player.connected = id === "B" || (mode === "friends" && id === "A");
    player.isBot = player.isConfiguredBot = !player.connected;
    room.state.players.set(id, player);
    if (player.isBot) room.botIds.add(id);
    room.playerHands.set(id, [card(id + "-spare", "shi")]);
  }
  room.pendingResponse = createPendingResponse("A", card("discard"), "upper");
  const client = { sessionId: "session-B", send() {} };
  room.seatBySession.set(client.sessionId, "B");
  return { room, client };
}

test("an active human pass at the privacy floor still lets a later bot win Hu", (t) => {
  const { room, client } = setup(t);
  room.playerHands.set("B", [card("ma", "ma"), card("pao", "pao"), card("spare", "shi")]);
  room.playerHands.set("C", [card("first"), card("second")]);
  const winners: string[] = [];
  room.executeResponseWinner = (seat: string, choice: { action: string }) => winners.push(seat + " " + choice.action);
  room.startCollectivePolling();
  assert.equal(room.collectiveResponderId, "B");
  room.handleAction(client, { action: "pass", decisionKey: room.buildDecisionTimerSnapshot("B").decisionKey });
  assert.equal(room.pendingResponse.collectives.get("B").action, "pass");
  t.mock.timers.tick(2_999);
  assert.equal(room.state.activeResponderId, "");
  assert.deepEqual(winners, []);
  t.mock.timers.tick(1);
  assert.deepEqual(winners, ["C hu"]);
});

test("a human timeout never overwrites a bot vote or lets the discard owner reclaim it", (t) => {
  const { room } = setup(t);
  room.playerHands.set("A", [card("own-1"), card("own-2")]);
  room.pendingResponse.collectives.set("C", { action: "pass" });
  const votes = room.pendingResponse.collectives;
  room.startCollectivePolling();
  t.mock.timers.tick(3_000);
  assert.deepEqual(votes.get("B"), { action: "pass" });
  assert.deepEqual(votes.get("C"), { action: "pass" });
  assert.equal(room.state.responsePhase, "local_upper");
  assert.equal(room.pendingResponse.ownerId, "B");
});

test("switching to autoplay after passing cannot turn that pass into a bot Hu", (t) => {
  const { room, client } = setup(t);
  room.playerHands.set("B", [card("ma", "ma"), card("pao", "pao")]);
  room.startCollectivePolling();
  assert.equal(room.responseTimerTotalMs, 10_000);
  room.handleAction(client, { action: "pass" });
  room.handleSetAutoPlay(client, { enabled: true });
  t.mock.timers.tick(2_999);
  assert.equal(room.pendingResponse.collectives.get("B").action, "pass");
  assert.equal(room.state.responsePhase, "collective");
  room.handleSetAutoPlay(client, { enabled: false });
  t.mock.timers.tick(1);
  assert.equal(room.state.responsePhase, "local_upper");
  assert.equal(room.pendingResponse.ownerId, "B");
});

test("autoplay during a delayed local handoff advances once without another poll", (t) => {
  const { room } = setup(t);
  room.localTransitionDelayMs = 250;
  room.seatBySession.set("session-A", "A");
  room.enterNoResponsePath();
  room.handleSetAutoPlay({ sessionId: "session-A" }, { enabled: true });
  assert.equal(room.state.responsePhase, "local_upper");
  const key = room.buildDecisionTimerSnapshot("B").decisionKey;
  t.mock.timers.tick(300);
  assert.equal(room.state.responsePhase, "local_upper");
  assert.equal(room.buildDecisionTimerSnapshot("B").decisionKey, key);
  assert.equal(room.pendingResponse.ownerId, "B");
});

test("online practice waits for a real interrupt through reconnect and runs the next bot on Pass", (t) => {
  const { room, client } = setup(t, "practice");
  room.playerHands.set("B", [card("ma", "ma"), card("pao", "pao")]);
  room.playerHands.set("C", [card("first"), card("second")]);
  const winners: string[] = [];
  room.executeResponseWinner = (seat: string) => winners.push(seat);
  room.startCollectivePolling();
  assert.equal(room.buildDecisionTimerSnapshot("B").untimed, true);
  assert.equal(room.collectiveTimer, null);
  t.mock.timers.tick(60_000);
  room.state.players.get("B").connected = false;
  room.tickBots();
  t.mock.timers.tick(1_000);
  assert.deepEqual(winners, []);
  room.state.players.get("B").connected = true;
  room.restorePracticeUntimedDecision("B");
  room.tickBots();
  assert.equal(room.buildDecisionTimerSnapshot("B").endsAt, 0);
  room.handleAction(client, { action: "pass" });
  assert.deepEqual(winners, ["C"]);
});

test("temporary takeover defers declarations until the actual declaration stage", (t) => {
  const { room } = setup(t);
  room.state.phase = "declaring";
  room.pendingResponse = null;
  room.playerHands.set("B", [card("1"), card("2"), card("3"), card("4")]);
  room.startDeclareIntroSequence("A", "B");
  const remaining = room.state.responseEndsAt - Date.now();
  const player = room.state.players.get("B");
  player.connected = false;
  room.activateTemporaryTakeover("B");
  assert.equal(player.isBot, true);
  assert.equal(player.declaredReady, false);
  assert.equal(room.state.responseEndsAt - Date.now(), remaining);
  t.mock.timers.tick(remaining);
  assert.equal(player.declaredReady, true);
});

test("a fresh card during the opening transition still offers the practice player Peng", (t) => {
  const { room } = setup(t, "practice");
  room.state.loopStage = "transition";
  room.playerHands.set("B", [card("first"), card("second"), card("spare", "shi")]);
  room.tickBots();
  assert.equal(room.state.responsePhase, "collective");
  assert.equal(room.collectiveResponderId, "B");
  assert.equal(room.getAvailableActions("B").find((entry: any) => entry.action === "peng").enabled, true);
  assert.equal(room.buildDecisionTimerSnapshot("B").untimed, true);
});
