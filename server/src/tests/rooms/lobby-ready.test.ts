import assert from "node:assert/strict";
import test from "node:test";
import { FourColorGameRoom } from "../../rooms/GameRoom.js";
import { resetToLobby } from "../../rooms/flow/match-runtime.js";
import { GameState, PlayerState } from "../../schema/game-state.schema.js";

type FakeClient = {
  sessionId: string;
  send: (event: string, payload: unknown) => void;
};

function createReadyRoom() {
  const room = new FourColorGameRoom() as any;
  room.state = new GameState();
  room.state.roomMode = "friends";
  room.state.phase = "waiting";
  room.state.hostPlayerId = "seat_0";
  room.playerOrder = ["seat_0", "seat_1", "seat_2", "seat_3"];
  room.playerHands = new Map(room.playerOrder.map((seatId: string) => [seatId, []]));
  room.botIds = new Set(["seat_2", "seat_3"]);
  room.configuredBotIds = new Set(["seat_2", "seat_3"]);
  room.seatBySession = new Map([
    ["host-session", "seat_0"],
    ["guest-session", "seat_1"],
  ]);
  room.seatByToken = new Map(room.playerOrder.map((seatId: string) => [`token-${seatId}`, seatId]));
  room.baseNameBySeat = new Map();
  room.pendingNameBySession = new Map();
  room.pendingTokenBySession = new Map();
  room.broadcastAvailableActions = () => undefined;

  for (const [index, seatId] of room.playerOrder.entries()) {
    const player = new PlayerState();
    player.clientId = seatId;
    player.seatIndex = index;
    player.name = index === 0 ? "房主" : index === 1 ? "牌友" : `电脑${index}`;
    player.connected = index < 2;
    player.isBot = index >= 2;
    player.isConfiguredBot = index >= 2;
    room.state.players.set(seatId, player);
    room.baseNameBySeat.set(seatId, player.name);
  }

  const sent: Array<{ sessionId: string; event: string; payload: unknown }> = [];
  const client = (sessionId: string): FakeClient => ({
    sessionId,
    send: (event, payload) => sent.push({ sessionId, event, payload }),
  });
  return { room, sent, host: client("host-session"), guest: client("guest-session") };
}

test("friend-room guests explicitly ready before the host may start", () => {
  const { room, sent, host, guest } = createReadyRoom();
  let started = 0;
  room.bootstrapRound = () => {
    started += 1;
  };

  room.handleStartGame(host);
  assert.equal(started, 0);
  assert.equal(
    sent.some(
      (message) =>
        message.event === "lobby_error" &&
        (message.payload as { message?: string }).message === "还有 1 位牌友未准备。",
    ),
    true,
  );

  room.handleSetLobbyReady(guest, { ready: true });
  assert.equal(room.state.players.get("seat_1")?.lobbyReady, true);
  assert.equal(room.friendRoomStartProblem(), "");
  room.handleStartGame(host);
  assert.equal(started, 1);
});

test("host, configured bots, and invalid phases cannot spoof guest readiness", () => {
  const { room, sent, host, guest } = createReadyRoom();
  room.handleSetLobbyReady(host, { ready: true });
  assert.equal(room.state.players.get("seat_0")?.lobbyReady, false);

  const botClient: FakeClient = { sessionId: "bot-session", send: () => undefined };
  room.seatBySession.set(botClient.sessionId, "seat_2");
  room.handleSetLobbyReady(botClient, { ready: true });
  assert.equal(room.state.players.get("seat_2")?.lobbyReady, false);

  room.state.phase = "playing";
  room.handleSetLobbyReady(guest, { ready: true });
  assert.equal(room.state.players.get("seat_1")?.lobbyReady, false);
  assert.equal(sent.filter((message) => message.event === "lobby_error").length, 2);
});

test("brief disconnect preserves readiness but still blocks starting", () => {
  const { room, guest } = createReadyRoom();
  room.handleSetLobbyReady(guest, { ready: true });
  const player = room.state.players.get("seat_1")!;

  player.connected = false;
  assert.equal(player.lobbyReady, true);
  assert.equal(room.friendRoomStartProblem(), "仍有真人玩家离线，请等待其重连或由房主移除。");

  player.connected = true;
  assert.equal(player.lobbyReady, true);
  assert.equal(room.friendRoomStartProblem(), "");
});

test("moving to another lobby seat clears the guest's prior confirmation", () => {
  const { room, guest } = createReadyRoom();
  room.handleSetLobbyReady(guest, { ready: true });
  room.state.players.delete("seat_3");
  room.playerHands.delete("seat_3");
  room.playerOrder = room.playerOrder.filter((seatId: string) => seatId !== "seat_3");
  room.botIds.delete("seat_3");
  room.configuredBotIds.delete("seat_3");

  assert.equal(room.claimSeatForClient(guest, 3, "token-seat_1"), true);
  assert.equal(room.state.players.has("seat_1"), false);
  assert.equal(room.state.players.get("seat_3")?.lobbyReady, false);
});

test("returning to the lobby clears human readiness without clearing friend scores", () => {
  const { room } = createReadyRoom();
  const host = room.state.players.get("seat_0")!;
  const guest = room.state.players.get("seat_1")!;
  host.lobbyReady = true;
  guest.lobbyReady = true;
  host.cumulativeScore = 9;
  guest.cumulativeScore = -9;
  room.state.completedRounds = 2;
  room.state.scoringMode = "cumulative";

  resetToLobby({
    state: room.state,
    playerOrder: room.playerOrder,
    botIds: room.botIds,
    configuredBotIds: room.configuredBotIds,
    playerHands: room.playerHands,
    baseNameBySeat: room.baseNameBySeat,
    seatBySession: room.seatBySession,
    seatByToken: room.seatByToken,
    targetSeats: 4,
    resetRuntime: () => undefined,
    syncAllPrivateHands: () => undefined,
    broadcastAvailableActions: () => undefined,
  });

  assert.equal(host.lobbyReady, false);
  assert.equal(guest.lobbyReady, false);
  assert.equal(host.cumulativeScore, 9);
  assert.equal(guest.cumulativeScore, -9);
  assert.equal(room.state.completedRounds, 2);
});

function fullFriendTable() {
  const room = new FourColorGameRoom() as any;
  room.state = new GameState();
  room.state.roomMode = "friends";
  room.clients = [];
  room.minPlayersToStart = 1;
  function connect(sessionId: string) {
    const events: Array<{ type: string; data: any }> = [];
    const client = {
      sessionId,
      send(type: string, data: unknown) { events.push({ type, data }); },
      leave(code: number) { events.push({ type: "leave", data: code }); },
      last(type: string) { return events.filter(event => event.type === type).at(-1)?.data; },
    };
    room.clients.push(client);
    return client;
  }
  const host = connect("host-session");
  room.pendingNameBySession.set(host.sessionId, "房主");
  assert.ok(room.claimSeatForClient(host, 0, "host-token"));
  room.handleFillBots(host);
  const at = (index: number): PlayerState => room.state.players.get(`seat_${index}`);
  const visit = (name: string) => {
    const guest = connect(`visitor-${name}`);
    room.onJoin(guest, { name });
    return guest;
  };
  const request = (guest: FakeClient, index = 1, occupancyId = at(index).occupancyId) => {
    room.handleFriendSeat(guest, { action: "request", seatIndex: index, occupancyId });
    return room.seatRequests.get(guest.sessionId)?.id;
  };
  const approve = (id: string, revision = room.state.stateRevision) =>
    room.handleFriendSeat(host, { action: "approve", id, revision });
  return { room, host, visit, request, approve, at };
}

test("full friend lobby privately approves one visitor without opening a vacant seat", () => {
  const { room, host, visit, request, approve, at } = fullFriendTable();
  const ids = [1, 2, 3].map(i => at(i).occupancyId);
  assert.ok(ids.every(Boolean));
  assert.equal(new Set(ids).size, 3);
  at(1).cumulativeScore = 7;
  const first = visit("甲");
  const second = visit("乙");
  assert.equal(host.last("friend_seats").waiting, 2);
  room.handleClaimSeat(first, { seatIndex: 1 });
  assert.equal(first.last("lobby_error").code, "seat_occupied");
  const id = request(first);
  assert.ok(id);
  assert.equal(second.last("friend_seats").requests.length, 0);
  const inbox = host.last("friend_seats");
  assert.deepEqual(inbox.requests, [{ id, seatIndex: 1, occupancyId: ids[0], name: "甲" }]);
  const competing = request(second);
  assert.ok(competing);
  room.handleFriendSeat(second, { action: "approve", id, revision: room.state.stateRevision });
  approve(id, inbox.revision);
  assert.equal(at(1).occupancyId, ids[0]);
  assert.equal(room.seatRequests.size, 2);
  const token = room.pendingTokenBySession.get(first.sessionId);
  approve(id);
  approve(competing);
  assert.equal(room.seatByToken.get(token), "seat_1");
  assert.equal(room.seatBySession.get(first.sessionId), "seat_1");
  assert.equal(room.seatBySession.has(second.sessionId), false);
  assert.equal(room.pendingNameBySession.size, 1);
  assert.equal(host.last("friend_seats").waiting, 1);
  assert.equal(room.seatRequests.size, 0);
  assert.equal(room.state.players.size, 4);
  assert.equal(room.configuredBotIds.size, 2);
  assert.equal(room.botIds.has("seat_1"), false);
  assert.notEqual(at(1).occupancyId, ids[0]);
  assert.equal(at(1).cumulativeScore, 7);
  assert.equal(at(1).lobbyReady, false);
  assert.match(room.friendRoomStartProblem(), /未准备/);
  room.handleSetLobbyReady(first, { ready: true });
  assert.equal(room.friendRoomStartProblem(), "");
  assert.ok(request(second, 2));
});

test("seat requests expire on cancel, decline, seat replacement and visitor disconnect", () => {
  const { room, host, visit, request, approve, at } = fullFriendTable();
  const guest = visit("访客");
  const original = at(1).occupancyId;
  assert.equal(request(guest, 1, ""), undefined);
  let id = request(guest);
  assert.ok(id);
  room.handleFriendSeat(host, { action: "cancel", id });
  assert.equal(room.seatRequests.size, 1);
  room.handleFriendSeat(guest, { action: "cancel", id });
  approve(id);
  assert.equal(room.seatRequests.size, 0);
  id = request(guest);
  room.handleFriendSeat(host, { action: "decline", id, revision: room.state.stateRevision });
  assert.equal(guest.last("lobby_error").code, "seat_declined");
  assert.equal(at(1).occupancyId, original);
  id = request(guest);
  room.handleRemoveSeat(host, { seatIndex: 1, occupancyId: original });
  room.handleAddBot(host, { seatIndex: 1 });
  approve(id);
  assert.notEqual(at(1).occupancyId, original);
  assert.equal(request(guest, 1, original), undefined);
  id = request(guest);
  assert.ok(id);
  room.onLeave(guest);
  approve(id);
  assert.equal(host.last("friend_seats").waiting, 0);
  assert.equal(at(1).isConfiguredBot, true);
});

test("unseated guests cannot displace a human, auto-play, reserved seat or a player outside friend waiting", () => {
  const { room, visit, request, approve, at } = fullFriendTable();
  const guest = visit("旁席");
  const id = request(guest);
  for (const [roomMode, phase] of [["match", "waiting"], ["practice", "waiting"], ["friends", "playing"], ["friends", "ended"]]) {
    Object.assign(room.state, { roomMode, phase });
    approve(id);
    assert.equal(at(1).isConfiguredBot, true);
    assert.equal(guest.last("friend_seats").requests.length, 1);
  }
  Object.assign(room.state, { roomMode: "friends", phase: "waiting" });
  room.handleFriendSeat(guest, { action: "cancel", id });
  for (const index of [1, 2, 3]) {
    const player = visit(`牌友${index}`);
    approve(request(player, index));
    assert.equal(at(index).isConfiguredBot, false);
  }
  assert.equal(room.configuredBotIds.size, 0);
  for (const index of [0, 1, 2, 3]) assert.equal(request(guest, index), undefined);
  at(1).isAutoPlay = true;
  assert.equal(request(guest), undefined);
  Object.assign(at(1), { connected: false, isBot: true });
  room.botIds.add("seat_1");
  assert.equal(request(guest), undefined);
  assert.equal(room.seatBySession.size, 4);
});

test("starting with visitors needs current host confirmation and clears the request before 4105", () => {
  const { room, host, visit, request } = fullFriendTable();
  let starts = 0;
  room.bootstrapRound = () => { starts += 1; };
  const guest = visit("等座");
  const previous = host.last("friend_seats").revision;
  assert.ok(request(guest));
  room.handleStartGame(host);
  room.handleStartGame(host, previous);
  assert.equal(host.last("lobby_error").code, "waiting_changed");
  assert.equal(starts, 0);
  assert.equal(guest.last("leave"), undefined);
  room.handleStartGame(host, host.last("friend_seats").revision);
  assert.equal(starts, 1);
  assert.equal(guest.last("leave"), 4105);
  assert.equal(room.seatRequests.size, 0);
  assert.equal(room.pendingNameBySession.size, 0);
});
