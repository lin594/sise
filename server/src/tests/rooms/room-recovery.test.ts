import test from "node:test";
import assert from "node:assert/strict";
import { matchMaker } from "@colyseus/core";
import { FourColorGameRoom } from "../../rooms/GameRoom.js";
import { CardSchema, PlayerState } from "../../schema/game-state.schema.js";
import { ROOM_RECOVERY_VERSION } from "../../rooms/room-recovery.js";

function schemaCard(id: string, color: string, type: string, source: "upper" | "draw" = "upper") {
  const card = new CardSchema();
  card.id = id;
  card.color = color;
  card.type = type;
  card.source = source;
  return card;
}

function createRecoverableRoom(roomMode: "practice" | "friends" = "friends") {
  const room = new FourColorGameRoom() as any;
  room.roomId = "room-recovery-1";
  room.onCreate({ roomMode, hostKey: "private-host-key" });
  room.clearRoomIdleTimer();

  const human = new PlayerState();
  human.clientId = "seat_0";
  human.seatIndex = 0;
  human.name = "张阿姨";
  human.connected = true;
  human.cumulativeScore = 12;
  human.exposedArea.push(schemaCard("exposed-1", "green", "shi"));
  human.exposedGroupSizes.push(3);
  human.exposedGroupKinds.push("chi");

  const bot = new PlayerState();
  bot.clientId = "seat_1";
  bot.seatIndex = 1;
  bot.name = "常乐";
  bot.isBot = true;
  bot.isConfiguredBot = true;
  bot.connected = false;

  room.state.players.set("seat_0", human);
  room.state.players.set("seat_1", bot);
  room.state.phase = "playing";
  room.state.hostPlayerId = "seat_0";
  room.state.dealerId = "seat_0";
  room.state.previousWinnerId = "seat_1";
  room.state.previousWinnerName = "常乐";
  room.state.previousHuType = "big";
  room.state.currentPlayerId = "seat_0";
  room.state.currentTurnPlayerId = "seat_0";
  room.state.previousPlayerId = "seat_1";
  room.state.pollOriginPlayerId = "seat_0";
  room.state.activeResponderId = "seat_0";
  room.state.responsePhase = "local_draw";
  room.state.lastAction = "seat_0 DRAW";
  room.state.publicDiscardPile.push(schemaCard("discard-1", "red", "che"));

  room.playerOrder = ["seat_0", "seat_1"];
  room.playerHands = new Map([
    ["seat_0", [
      { id: "hand-1", color: "green", type: "xiang", source: "upper" },
      { id: "hand-2", color: "yellow", type: "pao", source: "upper" },
    ]],
    ["seat_1", [{ id: "bot-hand-1", color: "white", type: "ma", source: "upper" }]],
  ]);
  room.deck = [
    { id: "deck-1", color: "red", type: "zu", source: "upper" },
    { id: "deck-2", color: "green", type: "jiang", source: "upper" },
  ];
  room.botIds = new Set(["seat_1"]);
  room.configuredBotIds = new Set(["seat_1"]);
  room.seatBySession = new Map([["old-session", "seat_0"]]);
  room.seatByToken = new Map([["room-token", "seat_0"]]);
  room.baseNameBySeat = new Map([["seat_0", "张阿姨"]]);
  room.profileTokenBySeat = new Map([["seat_0", "gp_" + "a".repeat(48)]]);
  room.publicGeneralPool = [{ id: "general-1", color: "red", type: "gong", source: "draw" }];
  room.dealerCard = { id: "dealer-1", color: "green", type: "shi", source: "upper" };
  room.dealerPickerId = "seat_1";
  room.awaitingDiscardOwnerId = "seat_0";
  room.pendingResponse = {
    ownerId: "seat_0",
    card: { id: "draw-1", color: "green", type: "jiang", source: "draw" },
    collectives: new Map([["seat_1", { action: "pass" }]]),
    responsePhaseAfterNoResponse: "local_draw",
  };
  room.collectiveQueue = ["seat_1", "seat_0"];
  room.collectiveCursor = 1;
  room.collectiveResponderId = "seat_0";
  room.state.deckCount = room.deck.length;
  room.updatePublicHandCounts();
  return room;
}

test("active room recovery preserves authoritative and private state", () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot(10_000);
  source.onDispose();

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  restored.clearRoomIdleTimer();

  assert.equal(snapshot.version, ROOM_RECOVERY_VERSION);
  assert.equal(restored.roomId, "room-recovery-1");
  assert.equal(restored.state.phase, "playing");
  assert.equal(restored.state.lastAction, "seat_0 DRAW");
  assert.equal(restored.state.hostPlayerId, "seat_0");
  assert.equal(restored.state.dealerId, "seat_0");
  assert.equal(restored.state.previousWinnerId, "seat_1");
  assert.equal(restored.state.previousWinnerName, "常乐");
  assert.equal(restored.state.previousHuType, "big");
  assert.equal(restored.state.currentTurnPlayerId, "seat_0");
  assert.equal(restored.state.deckCount, 2);
  assert.deepEqual(
    [...restored.state.publicDiscardPile].map((card: CardSchema) => card.id),
    ["discard-1"],
  );
  assert.equal(restored.state.players.get("seat_0")?.cumulativeScore, 12);
  assert.deepEqual(
    [...(restored.state.players.get("seat_0")?.exposedArea ?? [])].map((card: CardSchema) => card.id),
    ["exposed-1"],
  );
  assert.deepEqual(
    [...(restored.state.players.get("seat_0")?.exposedGroupSizes ?? [])],
    [3],
  );
  assert.deepEqual(
    [...(restored.state.players.get("seat_0")?.exposedGroupKinds ?? [])],
    ["chi"],
  );
  assert.deepEqual(restored.playerOrder, ["seat_0", "seat_1"]);
  assert.deepEqual(restored.playerHands.get("seat_0"), source.playerHands.get("seat_0"));
  assert.deepEqual(restored.playerHands.get("seat_1"), source.playerHands.get("seat_1"));
  assert.deepEqual(restored.deck, source.deck);
  assert.equal(restored.pendingResponse.card.id, "draw-1");
  assert.deepEqual([...restored.pendingResponse.collectives], [["seat_1", { action: "pass" }]]);
  assert.equal(restored.awaitingDiscardOwnerId, "seat_0");
  assert.equal(restored.state.players.get("seat_0").connected, false);
  assert.equal(restored.state.players.get("seat_0").isBot, false);
  assert.equal(restored.botIds.has("seat_1"), true);
  assert.equal(restored.seatBySession.size, 0);

  const privateState = restored.getPrivateStateByToken("room-token");
  assert.equal(privateState?.roomId, "room-recovery-1");
  assert.deepEqual(privateState?.privateHand.map((card: any) => card.id), ["hand-1", "hand-2"]);
  restored.onDispose();
});

test("incompatible or incomplete recovery snapshots fail before replacing room identity", () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot(10_000);
  source.onDispose();

  for (const invalid of [
    { ...snapshot, version: ROOM_RECOVERY_VERSION + 1 },
    { ...snapshot, privateState: { ...snapshot.privateState, playerHands: undefined } },
  ]) {
    const room = new FourColorGameRoom() as any;
    room.roomId = "temporary-id";
    assert.throws(() => room.onCreate({ recoverySnapshot: invalid }), /room recovery snapshot/i);
    assert.equal(room.roomId, "temporary-id");
  }
});

test("recovery snapshots created before state revisions continue from zero on first publication", () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot(10_000);
  delete snapshot.state.stateRevision;
  source.onDispose();

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  restored.clearRoomIdleTimer();

  assert.equal(restored.state.stateRevision, 1);
  assert.equal(restored.exportRecoverySnapshot(11_000).state.stateRevision, 1);
  restored.onDispose();
});

test("reclaiming a recovered practice decision restores the human's untimed turn", () => {
  const source = createRecoverableRoom("practice");
  const snapshot = source.exportRecoverySnapshot(10_000);
  source.onDispose();

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  restored.clearRoomIdleTimer();
  assert.ok(restored.state.responseEndsAt > 0, "offline recovery must keep the game moving");

  const messages: Array<[string, unknown]> = [];
  const client = {
    sessionId: "new-session",
    send: (type: string, payload: unknown) => messages.push([type, payload]),
    leave: () => undefined,
  };
  restored.reclaimSeat(client, "seat_0", "room-token", "张阿姨");

  assert.equal(restored.state.players.get("seat_0").connected, true);
  assert.equal(restored.seatBySession.get("new-session"), "seat_0");
  assert.equal(restored.state.responseEndsAt, 0);
  assert.equal(restored.responseTimerTotalMs, 0);
  assert.equal(restored.collectiveTimer, null);
  assert.equal(messages.some(([type]) => type === "session_token"), true);
  restored.onDispose();
});

test("MatchMaker indexes a recovered room under its original room id", async () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot(10_000);
  source.onDispose();

  await matchMaker.setup();
  matchMaker.defineRoomType("four-color-recovery-test", FourColorGameRoom);
  const listing = await matchMaker.createRoom("four-color-recovery-test", {
    recoverySnapshot: snapshot,
  });
  const restored = matchMaker.getLocalRoomById(snapshot.roomId) as FourColorGameRoom | undefined;

  assert.equal(listing.roomId, snapshot.roomId);
  assert.equal(restored?.roomId, snapshot.roomId);
  assert.equal((await matchMaker.getRoomById(snapshot.roomId)).roomId, snapshot.roomId);
  assert.equal(restored?.getPrivateStateByToken("room-token")?.seatId, "seat_0");

  await restored?.disconnect();
});

test("an already empty room keeps its original idle expiry across repeated restarts", () => {
  const source = createRecoverableRoom();
  const now = Date.now();
  const originalIdleExpiry = now + 60_000;
  source.seatBySession.clear();
  source.roomIdleExpiresAt = originalIdleExpiry;

  const snapshot = source.exportRecoverySnapshot(now);
  source.onDispose();

  assert.equal(snapshot.expiresAt, originalIdleExpiry);
  assert.equal((snapshot.privateState as any).roomIdleExpiresAt, originalIdleExpiry);

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  assert.equal(restored.roomIdleExpiresAt, originalIdleExpiry);
  assert.equal(restored.exportRecoverySnapshot(now + 10_000).expiresAt, originalIdleExpiry);
  restored.onDispose();
});


test("recovery keeps the presentation timeline and pending terminal action", () => {
  const source = createRecoverableRoom();
  const event = { id: 7, round: 1, kind: "hu", startsAt: Date.now(), endsAt: Date.now() + 350,
    moves: [{ card: { id: "draw-1", color: "green", type: "jiang" }, from: { zone: "center" }, to: { zone: "meld", playerId: "seat_0" } }] };
  source.state.tableTransitionsJson = JSON.stringify([event]);
  source.state.tableEventSeq = 7;
  source.state.presentationUntil = event.endsAt;
  source.pendingPresentationEnd = { lastAction: "seat_0 HU", winnerId: "seat_0", groups: ["SingleJiang"] };
  const snapshot = source.exportRecoverySnapshot();
  source.onDispose();
  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  assert.equal(restored.state.tableTransitionsJson, JSON.stringify([event]));
  assert.equal(restored.state.presentationUntil, event.endsAt);
  assert.deepEqual(restored.pendingPresentationEnd, snapshot.privateState.pendingPresentationEnd);
  const publicState = restored.buildRoomSnapshot();
  assert.deepEqual(publicState.tableTransitions, [event]);
  assert.equal("pendingPresentationEnd" in publicState, false);
  restored.onDispose();
});

test("recovery and reconnect preserve a collective deadline and its ten-second total", () => {
  const source = createRecoverableRoom();
  source.state.responsePhase = "collective";
  source.awaitingDiscardOwnerId = null;
  source.collectiveResponseEndsAt = Date.now() + 8_000;
  source.state.responseEndsAt = source.collectiveResponseEndsAt;
  source.responseTimerTotalMs = 10_000;
  const snapshot = source.exportRecoverySnapshot(Date.now());
  source.onDispose();
  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  restored.onCreate({ recoverySnapshot: snapshot });
  restored.clearRoomIdleTimer();
  assert.equal(restored.collectiveResponseEndsAt, snapshot.privateState.collectiveResponseEndsAt);
  assert.equal(restored.responseTimerTotalMs, 10_000);
  const client = { sessionId: "rejoined", send: () => {}, leave: () => {} };
  restored.reclaimSeat(client, "seat_0", "room-token", "张阿姨");
  assert.equal(restored.collectiveResponseEndsAt, snapshot.privateState.collectiveResponseEndsAt);
  assert.equal(restored.buildDecisionTimerSnapshot("seat_0").totalMs, 10_000);
  restored.onDispose();
});

test("recovery retains v1 kan enforcement and treats unversioned active snapshots as legacy", () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot();
  source.onDispose();
  assert.equal(snapshot.privateState.ruleVersion, "1.0");
  assert.deepEqual(snapshot.privateState.ruleRef, { id: "putian-standard", version: "1.0" });
  for (const version of ["1.0", undefined]) {
    const copy = structuredClone(snapshot);
    if (version === undefined) {
      delete copy.privateState.ruleRef;
      delete copy.privateState.ruleVersion;
    }
    const restored = new FourColorGameRoom() as any;
    restored.onCreate({ recoverySnapshot: copy });
    try {
      assert.equal(restored.ruleVersion, version ?? "legacy");
      assert.equal(restored.exportRecoverySnapshot().privateState.ruleVersion, version ?? "legacy");
    } finally { restored.onDispose(); }
  }
});

test("recovery rejects an unknown RuleRef instead of silently changing rules", () => {
  const source = createRecoverableRoom();
  const snapshot = source.exportRecoverySnapshot();
  source.onDispose();
  snapshot.privateState.ruleRef = { id: "putian-standard", version: "future" };
  const restored = new FourColorGameRoom() as any;
  assert.throws(
    () => restored.onCreate({ recoverySnapshot: snapshot }),
    /unknown or incompatible ruleset/,
  );
});

test("recovering a committed legacy three-card Chi repairs the meld and its presentation without replaying a choice", () => {
  const source = createRecoverableRoom();
  const player = source.state.players.get("seat_0");
  player.exposedArea.unshift(schemaCard("pair-1", "red", "ma"), schemaCard("pair-2", "red", "ma"));
  player.exposedArea.push(schemaCard("exposed-2", "green", "shi"), schemaCard("exposed-3", "green", "shi"));
  player.exposedGroupSizes.unshift(2);
  player.exposedGroupKinds.push("chi");
  source.state.lastAction = "seat_0 CHI";
  const meld = (id: number, cards: CardSchema[]) => ({
    id, round: 1, kind: "meld", action: "seat_0 CHI", startsAt: 10, endsAt: 20,
    moves: cards.map(card => ({ card, from: { zone: "hand", playerId: "seat_0" }, to: { zone: "meld", playerId: "seat_0" } })),
  });
  const cards = [...player.exposedArea];
  source.state.tableTransitionsJson = JSON.stringify([meld(1, cards.slice(0, 2)), meld(2, cards.slice(2))]);
  const snapshot = source.exportRecoverySnapshot(10_000);
  snapshot.state.players.seat_0.visibleGroupScore = 0;
  source.onDispose();

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  try {
    restored.onCreate({ recoverySnapshot: snapshot });
    const recovered = restored.state.players.get("seat_0");
    assert.deepEqual([...recovered.exposedGroupKinds], ["chi", "peng"]);
    assert.equal(recovered.visibleGroupScore, 1);
    assert.equal(recovered.cumulativeScore, 12);
    const view = restored.buildRoomSnapshot();
    assert.deepEqual(view.players[0].exposedGroupSizes, [2, 3]);
    assert.deepEqual(view.players[0].exposedGroupKinds, ["chi", "peng"]);
    assert.deepEqual(view.players[0].exposedArea.map((card: CardSchema) => card.id), cards.map(card => card.id));
    assert.equal(view.lastAction, "seat_0 PENG");
    assert.deepEqual(view.tableTransitions.map((event: { action: string }) => event.action), ["seat_0 CHI", "seat_0 PENG"]);
    assert.deepEqual([...restored.pendingResponse.collectives], [["seat_1", { action: "pass" }]]);
    assert.deepEqual(restored.playerHands.get("seat_0"), source.playerHands.get("seat_0"));
    assert.equal(restored.awaitingDiscardOwnerId, "seat_0");
    assert.deepEqual(restored.exportRecoverySnapshot(11_000).state.players.seat_0.exposedGroupKinds, ["chi", "peng"]);
    assert.deepEqual(snapshot.state.players.seat_0.exposedGroupKinds, ["chi", "chi"]);
  } finally {
    restored.onDispose();
  }
});

test("recovering a settled legacy round never rewrites the recorded result or cumulative score", () => {
  const source = createRecoverableRoom();
  source.state.phase = "ended";
  const player = source.state.players.get("seat_0");
  player.exposedArea.push(schemaCard("exposed-2", "green", "shi"), schemaCard("exposed-3", "green", "shi"));
  const result = { players: [{ clientId: "seat_0", cumulativeScore: 12, exposedGroupKinds: ["chi"] }] };
  source.lastRoundResult = result;
  const snapshot = source.exportRecoverySnapshot(10_000);
  source.onDispose();

  const restored = new FourColorGameRoom() as any;
  restored.roomId = "temporary-id";
  try {
    restored.onCreate({ recoverySnapshot: snapshot });
    assert.deepEqual(restored.buildRoomSnapshot().roundResult, result);
    assert.equal(restored.state.players.get("seat_0").cumulativeScore, 12);
  } finally {
    restored.onDispose();
  }
});
