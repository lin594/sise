import { isPublicMatchmakingAllowed } from "../../http/public-matchmaking.js";
import assert from "node:assert/strict";
import test from "node:test";
import { FourColorGameRoom } from "../../rooms/GameRoom.js";
import { GameState, PlayerState } from "../../schema/game-state.schema.js";
import { createTutorialDeal, advanceTutorial } from "../../rooms/tutorial.js";
import { createPendingResponse } from "../../rooms/flow/support.js";
import type { AnonymousEvent } from "../../analytics/events.js";
import { configureProductAnalytics, ProductAnalytics } from "../../analytics/runtime.js";
import type { TutorialTrack } from "../../game-core/tutorial.js";
import { isRoomRecoverySnapshot } from "../../rooms/room-recovery.js";

function roomForTutorial(track: TutorialTrack = "beginner", profileToken?: string): any {
  const room = new FourColorGameRoom() as any;
  room.roomId = "teaching-test";
  room.state = new GameState();
  room.state.roomMode = "practice";
  room.playerOrder = ["A", "B", "C", "D"];
  room.state.hostPlayerId = "A";
  for (const [i,id] of room.playerOrder.entries()) {
    const player = new PlayerState(); player.clientId = id; player.seatIndex = i;
    player.connected = i === 0; player.isConfiguredBot = i > 0; player.isBot = i > 0;
    room.state.players.set(id, player);
  }
  room.configuredBotIds = new Set(["B", "C", "D"]);
  room.botIds = new Set(["B", "C", "D"]);
  room.seatByToken.set("private-teacher-token", "A");
  room.tutorial = { seatId: "A", step: "intro", track };
  if (profileToken) room.profileTokenBySeat.set("A", profileToken);
  room.tickBots = () => {};
  room.bootstrapRound();
  return room;
}
test("teaching fixture conserves all 117 physical cards and offers the normal grab", () => {
  const deal = createTutorialDeal();
  const ids = [...deal.hand, ...deal.opponents, deal.upper, ...deal.deck].map(c => c.id);
  assert.equal(ids.length, 117); assert.equal(new Set(ids).size, 117);
  const room = roomForTutorial();
  assert.equal(room.getPrivateStateByToken("private-teacher-token").privateHand.length, 8);
  assert.ok(room.getAvailableActions("A").some((a: any) => a.action === "pass" && a.enabled));
  assert.equal(room.buildClientRoomSnapshot("B").tutorial, null);
  assert.equal(room.getPrivateStateByToken("wrong-token"), null);
  room.onDispose();
});
test("progress is private, survives recovery, and restart invalidates old decisions", () => {
  const room = roomForTutorial("mahjong"); room.tutorial.step = "discard_chi";
  const snapshot = room.exportRecoverySnapshot();
  assert.equal(isRoomRecoverySnapshot(snapshot), true);
  const restored = new FourColorGameRoom() as any;
  restored.state = new GameState(); restored.state.restore(snapshot.state);
  restored.restoreRecoveryPrivateState(snapshot);
  assert.deepEqual(restored.tutorial, { seatId: "A", step: "discard_chi", track: "mahjong" });
  const learnerView = { step: "discard_chi", track: "mahjong" };
  assert.deepEqual(restored.getPrivateStateByToken("private-teacher-token").tutorial, learnerView);
  assert.deepEqual(restored.buildClientRoomSnapshot("A").tutorial, learnerView);
  restored.tickBots = () => {};
  restored.resumeRecoveredRoom();
  assert.equal(restored.takeoverTimers.has("A"), false);
  restored.activateTemporaryTakeover("A");
  assert.equal(restored.botIds.has("A"), false);
  const key = room.buildDecisionTimerSnapshot("A").decisionKey;
  room.bootstrapRound();
  assert.deepEqual(room.tutorial, { seatId: "A", step: "intro", track: "mahjong" });
  assert.notEqual(room.buildDecisionTimerSnapshot("A").decisionKey, key);
  assert.equal(room.state.publicDiscardPile.length, 1);
  assert.equal(room.playerHands.get("A").length, 8);
  snapshot.privateState.tutorial.track = "arbitrary";
  assert.equal(isRoomRecoverySnapshot(snapshot), false);
  delete snapshot.privateState.tutorial.track;
  assert.equal(isRoomRecoverySnapshot(snapshot), true);
  restored.restoreRecoveryPrivateState(snapshot);
  assert.equal(restored.tutorial.track, "beginner");
  snapshot.privateState.tutorial.step = "arbitrary";
  assert.equal(isRoomRecoverySnapshot(snapshot), false);
  room.onDispose(); restored.onDispose();
});
test("accepted hu waits for actual settlement and alternate legal choices offer retry", () => {
  assert.equal(advanceTutorial("hu", "hu"), "hu");
  assert.equal(advanceTutorial("complete", "hu"), "complete");
  assert.equal(advanceTutorial("discard_chi", "discard", "green_ma_01"), "retry");
  for (const [first, second] of [["white_shi_01", "white_pao_01"], ["white_pao_01", "white_shi_01"]]) {
    const peng = advanceTutorial("discard_chi", "discard", first);
    assert.equal(peng, "peng");
    assert.equal(advanceTutorial(advanceTutorial(peng, "peng"), "discard", second), "hu");
  }
  const room = roomForTutorial(); room.seatBySession.set("session", "A");
  room.tutorialActionAccepted = false;
  room.advanceTutorialAfterAction({sessionId:"session"}, "pass");
  assert.equal(room.tutorial.step, "intro");
  const client = { sessionId: "session", send() {} };
  room.tutorial.step = "eat";
  room.state.responsePhase = "collective";
  room.acknowledgeAction(client, "A", "chi");
  room.advanceTutorialAfterAction(client, "chi");
  assert.equal(room.tutorial.step, "eat");
  room.state.responsePhase = "local_draw";
  room.acknowledgeAction(client, "A", "chi");
  room.advanceTutorialAfterAction(client, "chi");
  assert.equal(room.tutorial.step, "discard_chi");
  room.onDispose();
});

test("tutorial learner can wait beyond the old deadline, recover, and explicitly pass a Peng", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const room = roomForTutorial("mahjong");
  room.state.responsePhase = "collective";
  room.pendingResponse = createPendingResponse("B", { id: "green_ma_03", type: "ma", color: "green" }, "draw");
  room.startCollectivePolling();
  const decision = room.buildDecisionTimerSnapshot("A");
  assert.equal(decision.untimed, true);
  assert.equal(decision.endsAt, 0);
  assert.equal(room.collectiveTimer, null);
  t.mock.timers.tick(125_000);
  assert.equal(room.collectiveResponderId, "A");
  assert.equal(room.getAvailableActions("A").find((a: any) => a.action === "peng").enabled, true);

  const snapshot = room.exportRecoverySnapshot();
  snapshot.privateState.collectiveResponseEndsAt = Date.now() + 120_000;
  snapshot.privateState.responseTimerTotalMs = 120_000;
  const restored = new FourColorGameRoom() as any;
  restored.state = new GameState();
  restored.state.restore(snapshot.state);
  restored.restoreRecoveryPrivateState(snapshot);
  restored.resumeRecoveredRoom();
  assert.equal(restored.collectiveResponderId, "A");
  assert.equal(restored.collectiveTimer, null);
  const client = { sessionId: "returning", send() {} };
  restored.seatBySession.set(client.sessionId, "A");
  restored.state.players.get("A").connected = true;
  const response = restored.pendingResponse;
  restored.handleAction(client, { action: "pass" });
  assert.ok(restored.pendingResponse !== response || restored.state.responsePhase !== "collective");
  room.onDispose(); restored.onDispose();
});


test("room emits numbered lesson progress and only the declaration stage that actually expired", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const profileToken = `gp_${"a".repeat(48)}`;
  const captured: AnonymousEvent[] = [];
  const analytics = new ProductAnalytics({
    async record(event) {
      captured.push(event);
      if (event.name === "declaration_result" && event.outcome === "failed") throw new Error("analytics unavailable");
    },
  }, "test-analytics-secret-with-enough-characters");
  configureProductAnalytics(analytics);
  const room = roomForTutorial("beginner", profileToken);
  try {
    const client = { sessionId: "teacher", send() {} };
    room.seatBySession.set(client.sessionId, "A");
    room.tutorialActionAccepted = true;
    room.advanceTutorialAfterAction(client, "pass");
    room.bootstrapRound();

    room.tutorial = null;
    room.state.roomMode = "friends";
    room.state.phase = "declaring";
    room.state.declareEndsAt = Date.now() + 1;
    const player = room.state.players.get("A");
    player.declaredReady = false;
    player.declarationStep = "fish";
    room.playerHands.set("A", [
      ...Array.from({ length: 4 }, (_, i) => ({ id: `fish_${i}`, color: "red", type: "ju" })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `kong_${i}`, color: "green", type: "ma" })),
    ]);
    room.submitFishDeclaration("A", { fishCardIds: [] });
    assert.equal(player.declarationStep, "kong");
    room.scheduleDeclareTimeout(1);
    t.mock.timers.tick(1);
    assert.equal(player.declaredReady, true);
    assert.equal(room.state.phase, "playing");

    await new Promise<void>(resolve => setImmediate(resolve));
    const lesson = captured.filter(event => event.name === "tutorial_step");
    assert.deepEqual(lesson.map(event => event.tutorialStep), [1, 3, 1]);
    assert.equal(new Set(lesson.map(event => event.visit)).size, 1);
    assert.equal(lesson[0]?.id, lesson[2]?.id);
    const declarations = captured.filter(event => event.name === "declaration_result");
    assert.deepEqual(declarations.map(event => [event.declarationStage, event.outcome]), [["fish", "ready"], ["kong", "failed"]]);

    room.state.phase = "declaring";
    room.state.declareEndsAt = Date.now() + 1_000;
    player.declaredReady = false;
    player.declarationStep = "fish";
    player.isConfiguredBot = false;
    player.isBot = true;
    room.submitFishDeclaration("A", { fishCardIds: [] });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(captured.filter(event => event.name === "declaration_result").length, 2);
    assert.equal(analytics.status().dropped, 1);
    assert.doesNotMatch(JSON.stringify(captured), /teaching-test|fish_1|kong_1|gp_a/);
  } finally {
    room.onDispose();
    configureProductAnalytics(null);
    await analytics.close();
  }
});

test("public matchmaking cannot inject tutorial or recovery fixtures and preserves quick entry", () => {
  const options = { roomMode: "match", matchOpen: true, name: "玩家", playerToken: "local", profileToken: "profile" };
  assert.equal(isPublicMatchmakingAllowed("joinOrCreate", options), true);
  for (const key of ["tutorial", "tutorialTrack", "recoverySnapshot", "seed", "hand", "hostKey"]) assert.equal(isPublicMatchmakingAllowed("joinOrCreate", { ...options, [key]: {} }), false);
  assert.equal(isPublicMatchmakingAllowed("create", {tutorial:true}), false);
  assert.equal(isPublicMatchmakingAllowed("joinOrCreate", {roomMode:"practice"}), false);
  assert.equal(isPublicMatchmakingAllowed("joinById", {playerToken:"local"}), true);
});
