import test from "node:test";
import assert from "node:assert/strict";
import { OfflinePracticeSession } from "../../game-core/offline-practice-session.js";
import { createSeededRandom } from "../../rooms/bot-strategy.js";
import { createPendingResponse } from "../../rooms/flow/support.js";
import { CardSchema } from "../../schema/game-state.schema.js";
import type { Card } from "../../rules/types.js";

function finishHumanDeclaration(session: OfflinePracticeSession): void {
  let view = session.view();
  if (view.phase !== "declaring") return;
  if (view.players[0]?.declarationStep === "fish") {
    const payload = session.gameSession.buildDefaultDeclarationPayload(view.privateHand);
    assert.equal(session.declareFish(payload.fishCardIds), true);
    view = session.view();
  }
  if (view.phase === "declaring" && view.players[0]?.declarationStep === "kong") {
    const maximum = session.gameSession.buildDeclarationSelection(
      view.privateHand,
      { declaredKongs: Number.MAX_SAFE_INTEGER },
    ).declaredKongs;
    assert.equal(session.declareKongs(maximum), true);
  }
}

function playHumanStep(session: OfflinePracticeSession): boolean {
  const view = session.view();
  if (view.decisionTimer.legalDiscardCardIds.length > 0) {
    const discard = session.gameSession.chooseBotDiscard({
      hand: view.privateHand,
      visibleCards: [],
      declaredKongs: Number(view.players[0]?.declaredKongs ?? 0),
      strength: 50,
      random: createSeededRandom(91),
    });
    return session.discard(discard?.id ?? view.decisionTimer.legalDiscardCardIds[0]!);
  }
  if (view.availableActions.length > 0 && view.responseCard) {
    const choice = session.gameSession.chooseBotAction({
      hand: view.privateHand,
      pendingCard: view.responseCard,
      actions: view.availableActions,
      visibleCards: [],
      strength: 50,
      random: createSeededRandom(47),
    });
    return session.submitAction(choice);
  }
  return false;
}

test("offline practice completes a full round and starts the next with the shared GameSession", () => {
  const session = new OfflinePracticeSession("离线玩家", createSeededRandom(20261009));
  session.startRound();
  finishHumanDeclaration(session);

  let steps = 0;
  while (session.view().phase !== "ended" && steps < 50_000) {
    steps += 1;
    if (session.isHumanDecisionPending()) {
      assert.equal(playHumanStep(session), true, `human action missing at step ${steps}`);
    } else {
      assert.equal(session.advanceAutomation(), true, `automation stuck at step ${steps}`);
    }
  }

  const ended = session.view();
  assert.equal(ended.phase, "ended");
  assert.equal(ended.roundResult?.players.length, 4);
  assert.equal(ended.completedRounds, 1);
  assert.ok(steps < 50_000);
  assert.equal(session.advanceAutomation(), false);
  assert.equal(session.view().completedRounds, 1, "settlement is emitted once");

  session.startRound();
  const next = session.view();
  assert.ok(next.phase === "declaring" || next.phase === "playing");
  assert.equal(next.completedRounds, 1);
  assert.equal(next.privateHand.length >= 20, true);
});

test("offline practice applies a downstream deferred Chi when the drawn card reaches the human", () => {
  const session = new OfflinePracticeSession("离线玩家", createSeededRandom(4));
  session.startRound();
  finishHumanDeclaration(session);

  let targetCardId = "";
  for (let steps = 0; steps < 200 && !targetCardId; steps += 1) {
    const view = session.view();
    const deferredChi = view.availableActions.find((action) =>
      action.action === "chi" && action.deferred && action.candidates?.length,
    );
    if (
      deferredChi &&
      view.responsePhase === "collective" &&
      view.currentPlayerId !== session.humanSeatId &&
      view.responseCard?.source === "draw"
    ) {
      targetCardId = view.responseCard.id;
      assert.equal(session.submitAction({
        action: "chi",
        candidateId: deferredChi.candidates![0]!.id,
        deferred: true,
      }), true);
      break;
    }
    assert.equal(
      session.isHumanDecisionPending() ? playHumanStep(session) : session.advanceAutomation(),
      true,
      `game stalled before a downstream deferred Chi at step ${steps}`,
    );
  }

  assert.notEqual(targetCardId, "", "seed should reach a downstream deferred Chi");
  for (let steps = 0; steps < 20; steps += 1) {
    const view = session.view();
    const human = view.players.find((player) => player.clientId === session.humanSeatId) as {
      exposedArea?: Array<{ id?: string }>;
      generalArea?: Array<{ id?: string }>;
    } | undefined;
    if ([...(human?.exposedArea ?? []), ...(human?.generalArea ?? [])]
      .some((card) => card.id === targetCardId)) {
      assert.equal(view.decisionTimer.legalDiscardCardIds.length > 0, true);
      return;
    }
    assert.equal(session.isHumanDecisionPending(), false, "deferred Chi should not require a second click");
    assert.equal(session.advanceAutomation(), true, `deferred Chi stalled at step ${steps}`);
  }
  assert.fail("deferred Chi was not applied after the card reached the human");
});

test("an upstream local Chi expires the offline intent before a later matching card", () => {
  const session = new OfflinePracticeSession("离线玩家");
  const core = session.gameSession.state;
  const humanHand: Card[] = [
    { id: "human-ju", color: "red", type: "ju" },
    { id: "human-pao", color: "red", type: "pao" },
    { id: "human-spare", color: "green", type: "shi" },
  ];
  core.playerHands.set("seat_0", humanHand);
  core.playerHands.set("seat_3", humanHand.map((card) => ({ ...card, id: `bot-${card.id}` })));
  const stageDraw = (id: string) => {
    core.awaitingDiscardOwnerId = null;
    core.pendingResponse = createPendingResponse("seat_3", { id, color: "red", type: "ma" }, "draw");
    for (const seatId of ["seat_1", "seat_2", "seat_3"]) {
      core.pendingResponse.collectives.set(seatId, { action: "pass" });
    }
    session.state.phase = "playing";
    session.state.responsePhase = "collective";
    session.state.currentPlayerId = "seat_3";
    session.state.currentTurnPlayerId = "seat_3";
    session.state.pollOriginPlayerId = "seat_3";
    session.state.responseCard = Object.assign(new CardSchema(), core.pendingResponse.card);
  };
  stageDraw("first-ma");
  const chi = session.view().availableActions.find((entry) => entry.action === "chi" && entry.deferred);
  assert.ok(chi?.candidates?.[0]);
  assert.equal(session.submitAction({ action: "chi", candidateId: chi.candidates[0].id, deferred: true }), true);
  assert.equal(session.view().responsePhase, "collective", "submission must not collapse the response transition");
  assert.equal(session.advanceAutomation(), true);
  assert.equal(session.view().responsePhase, "local_draw");
  // Force only the bot's policy choice; execute the actual local eat transition.
  session.gameSession.chooseBotAction = ({ actions }) => ({
    action: "chi",
    candidateId: actions.find((entry) => entry.action === "chi")?.candidates?.[0]?.id,
  });
  assert.equal(session.advanceAutomation(), true);
  assert.equal(core.awaitingDiscardOwnerId, "seat_3");
  assert.deepEqual(core.playerHands.get("seat_0"), humanHand);

  // The same hand candidate is valid for another physical copy, but it needs
  // fresh consent. The previous target's intent must not eat this card.
  stageDraw("second-ma");
  assert.equal(session.submitAction({ action: "pass" }), true);
  assert.equal(session.advanceAutomation(), true);
  assert.equal(session.view().responsePhase, "local_upper");
  assert.equal(session.view().currentPlayerId, "seat_0");
  assert.equal(core.awaitingDiscardOwnerId, null);
  assert.deepEqual(core.playerHands.get("seat_0"), humanHand);
  assert.equal(session.view().availableActions.some((entry) => entry.action === "chi" && entry.enabled), true);
});

test("deferred Chi publishes the pass and meld as separate automatic units", () => {
  const session = new OfflinePracticeSession("牌友");
  const core = session.gameSession.state;
  core.playerHands.set("seat_0", [
    { id: "ju", color: "red", type: "ju" }, { id: "pao", color: "red", type: "pao" },
    { id: "spare", color: "green", type: "shi" },
  ]);
  core.playerHands.set("seat_3", []);
  const target: Card = { id: "ma", color: "red", type: "ma", source: "draw" };
  core.pendingResponse = createPendingResponse("seat_3", target, "draw");
  for (const id of ["seat_1", "seat_2", "seat_3"]) core.pendingResponse.collectives.set(id, { action: "pass" });
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);
  const chi = session.view().availableActions.find(entry => entry.action === "chi" && entry.deferred)!;
  assert.equal(session.submitAction({ action: "chi", candidateId: chi.candidates![0]!.id, deferred: true }), true);
  assert.equal(session.advanceAutomation(), true);
  const pass = session.view();
  assert.equal(pass.lastAction, "seat_3 PASS");
  assert.equal(pass.tableTransitions.at(-1)?.kind, "flow");
  assert.equal(core.playerHands.get("seat_0")?.length, 3);
  assert.equal(session.isHumanDecisionPending(), false);
  assert.equal(session.advanceAutomation(), true);
  const eaten = session.view();
  assert.equal(eaten.lastAction, "seat_0 CHI");
  assert.equal(eaten.tableTransitions.at(-1)?.kind, "meld");
  assert.equal(eaten.tableTransitions.at(-1)?.startsAt, pass.presentationUntil);
  assert.equal(core.playerHands.get("seat_0")?.length, 1);
  assert.equal(session.isHumanDecisionPending(), true);
  assert.equal(session.advanceAutomation(), false, "the human discard must not be repeated automatically");
});

test("an invalid queued Chi releases the human decision and can be published", () => {
  const session = new OfflinePracticeSession("牌友");
  const core = session.gameSession.state;
  core.playerHands.set("seat_0", [
    { id: "ju", color: "red", type: "ju" }, { id: "pao", color: "red", type: "pao" },
    { id: "spare", color: "green", type: "shi" },
  ]);
  core.playerHands.set("seat_3", []);
  const target: Card = { id: "ma", color: "red", type: "ma", source: "draw" };
  core.pendingResponse = createPendingResponse("seat_3", target, "draw");
  for (const id of ["seat_1", "seat_2", "seat_3"]) core.pendingResponse.collectives.set(id, { action: "pass" });
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);
  const chi = session.view().availableActions.find(entry => entry.action === "chi" && entry.deferred)!;
  session.submitAction({ action: "chi", candidateId: chi.candidates![0]!.id, deferred: true });
  session.advanceAutomation();
  core.playerHands.set("seat_0", [{ id: "spare", color: "green", type: "shi" }]);
  assert.equal(session.advanceAutomation(), true, "clearing the obsolete intent is a publishable state change");
  assert.equal(session.isHumanDecisionPending(), true);
  assert.equal(session.view().availableActions.some(entry => entry.action === "pass" && entry.enabled), true);
  assert.equal(session.advanceAutomation(), false);
});

test("a Chi with no remaining discard presents its meld once before automatic Hu settlement", () => {
  const session = new OfflinePracticeSession("牌友");
  const core = session.gameSession.state;
  core.playerHands.set("seat_0", [
    { id: "human-ju", color: "red", type: "ju" },
    { id: "human-pao", color: "red", type: "pao" },
  ]);
  const target: Card = { id: "upper-ma", color: "red", type: "ma", source: "upper" };
  core.pendingResponse = createPendingResponse("seat_0", target, "upper");
  session.state.phase = "playing";
  session.state.responsePhase = "local_upper";
  session.state.currentPlayerId = "seat_0";
  session.state.currentTurnPlayerId = "seat_0";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);

  const chi = session.view().availableActions.find((entry) => entry.action === "chi" && entry.enabled);
  assert.ok(chi?.candidates?.[0], "the real rules must offer the red ju/ma/pao Chi");
  assert.equal(session.submitAction({ action: "chi", candidateId: chi.candidates[0].id }), true);

  const presented = session.view();
  const targetLandings = presented.tableTransitions.filter((event) => event.moves.some((move) =>
    move.card.id === target.id && move.to.zone === "meld",
  ));
  assert.equal(targetLandings.length, 1, "automatic Hu must not move the already melded response again");
  assert.deepEqual(presented.tableTransitions.map((event) => event.kind), ["meld"]);
  assert.equal(targetLandings[0]?.action, "seat_0 CHI");
  assert.equal(targetLandings[0]?.moves.filter((move) => move.card.id === target.id).length, 1);
  assert.equal(presented.privateHand.length, 0);
  assert.equal(presented.lastAction, "seat_0 HU");
  assert.equal(presented.phase, "playing", "settlement must wait for the meld presentation");
  assert.equal(presented.completedRounds, 0);
  assert.equal(presented.roundResult, null);
  assert.equal(presented.presentationUntil, targetLandings[0]?.endsAt);
  assert.equal(session.isHumanDecisionPending(), false);

  assert.equal(session.advanceAutomation(), true);
  const ended = session.view();
  assert.equal(ended.phase, "ended");
  assert.equal(ended.roundResult?.winnerId, "seat_0");
  assert.equal(ended.completedRounds, 1);
  assert.deepEqual(ended.tableTransitions, presented.tableTransitions);
  assert.equal(session.advanceAutomation(), false);
  assert.equal(session.view().completedRounds, 1, "automatic Hu settles only once");
});

test("an explicit Hu still presents one winning movement before settling once", () => {
  const session = new OfflinePracticeSession("牌友");
  const core = session.gameSession.state;
  core.playerHands.set("seat_0", [
    { id: "human-ju", color: "red", type: "ju" },
    { id: "human-pao", color: "red", type: "pao" },
  ]);
  const target: Card = { id: "upper-ma", color: "red", type: "ma", source: "upper" };
  core.pendingResponse = createPendingResponse("seat_3", target, "upper");
  for (const seatId of ["seat_1", "seat_2", "seat_3"]) {
    core.pendingResponse.collectives.set(seatId, { action: "pass" });
  }
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.state.currentPlayerId = "seat_0";
  session.state.currentTurnPlayerId = "seat_0";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);

  assert.equal(session.view().availableActions.some((entry) => entry.action === "hu" && entry.enabled), true);
  assert.equal(session.submitAction({ action: "hu" }), true);
  assert.equal(session.view().tableTransitions.length, 0, "the collective resolves in its next automatic unit");
  assert.equal(session.advanceAutomation(), true);

  const presented = session.view();
  const targetLandings = presented.tableTransitions.filter((event) => event.moves.some((move) =>
    move.card.id === target.id && move.to.zone === "meld",
  ));
  assert.equal(targetLandings.length, 1, "the already-melded guard must retain an explicit Hu movement");
  assert.deepEqual(presented.tableTransitions.map((event) => event.kind), ["hu"]);
  assert.equal(targetLandings[0]?.action, "seat_0 HU");
  assert.equal(targetLandings[0]?.moves.filter((move) => move.card.id === target.id).length, 1);
  assert.equal(presented.phase, "playing", "settlement must wait for the Hu presentation");
  assert.equal(presented.completedRounds, 0);
  assert.equal(presented.roundResult, null);
  assert.equal(presented.presentationUntil, targetLandings[0]?.endsAt);
  assert.equal(session.isHumanDecisionPending(), false);

  assert.equal(session.advanceAutomation(), true);
  const ended = session.view();
  assert.equal(ended.phase, "ended");
  assert.equal(ended.roundResult?.winnerId, "seat_0");
  assert.equal(ended.completedRounds, 1);
  assert.deepEqual(ended.tableTransitions, presented.tableTransitions);
  assert.equal(session.advanceAutomation(), false);
  assert.equal(session.view().completedRounds, 1, "explicit Hu settles only once");
});

test("offline view publishes current and discard hints with its decision revision", () => {
  const session = new OfflinePracticeSession("听牌测试");
  const c = (id: string, type: Card["type"], color: Card["color"] = "red"): Card => ({ id, type, color });
  session.state.phase = "playing";
  session.gameSession.state.awaitingDiscardOwnerId = "seat_0";
  session.gameSession.state.playerHands.set("seat_0", [c("a", "ju"), c("b", "ma"), c("c", "zu", "white")]);
  let view = session.view();
  assert.equal(view.listeningHints.stateRevision, view.stateRevision);
  assert.equal(view.listeningHints.decisionKey, view.decisionTimer.decisionKey);
  assert.ok(view.listeningHints.discards.find(route => route.discardCardId === "c")?.waits.some(wait => wait.card.type === "pao"));
  assert.deepEqual(view.listeningHints.currentWaits, []);
  const before = view.listeningHints;
  assert.equal(session.view().listeningHints, before, "unchanged state reuses hint calculation");
  session.gameSession.state.playerHands.set("seat_1", [c("hidden", "pao")]);
  session.state.stateRevision += 1;
  const afterHiddenChange = session.view().listeningHints;
  assert.deepEqual(afterHiddenChange.discards, before.discards, "bot private cards never affect visible waits");
  assert.equal(session.discard("c"), true);
  view = session.view();
  assert.equal(view.listeningHints.stateRevision, view.stateRevision);
  assert.notEqual(view.listeningHints.decisionKey, before.decisionKey);
  assert.deepEqual(view.listeningHints.discards, []);
  assert.ok(view.listeningHints.currentWaits.some(wait => wait.card.type === "pao" && wait.visibleRemaining === 4));
  session.state.phase = "ended";
  session.startRound();
  view = session.view();
  assert.deepEqual(view.listeningHints.discards, []);
  assert.deepEqual(view.listeningHints.currentWaits, []);
});

test("offline Chi previews retain the remaining-hand listening routes", () => {
  const session = new OfflinePracticeSession("听牌测试");
  const core = session.gameSession.state;
  core.playerHands.set("seat_0", [
    { id: "ju", type: "ju", color: "red" }, { id: "pao", type: "pao", color: "red" },
    { id: "g-ju", type: "ju", color: "green" }, { id: "g-ma", type: "ma", color: "green" },
    { id: "spare", type: "zu", color: "white" },
  ]);
  const target: Card = { id: "ma", type: "ma", color: "red", source: "draw" };
  core.pendingResponse = createPendingResponse("seat_3", target, "draw");
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);
  const view = session.view();
  const chi = view.availableActions.find(action => action.action === "chi")!;
  assert.ok(chi.candidates?.length);
  assert.ok(view.listeningHints.chi.some(preview =>
    chi.candidates!.some(candidate => candidate.id === preview.candidateId) &&
    preview.discards.some(route => route.discardCardId === "spare" &&
      route.waits.some(wait => wait.card.type === "pao" && wait.card.color === "green"))));
});

test("a downstream Chi preview does not pause an upstream bot before its own local eat", () => {
  const session = new OfflinePracticeSession("本地预选");
  const core = session.gameSession.state;
  const humanHand: Card[] = [
    { id: "preview-human-ju", color: "red", type: "ju" },
    { id: "preview-human-pao", color: "red", type: "pao" },
    { id: "preview-human-spare", color: "green", type: "shi" },
  ];
  core.playerHands.set("seat_0", humanHand);
  core.playerHands.set("seat_3", humanHand.map(card => ({ ...card, id: `bot-${card.id}` })));
  const target: Card = { id: "preview-upstream-draw", color: "red", type: "ma", source: "draw" };
  core.pendingResponse = createPendingResponse("seat_3", target, "draw");
  for (const id of ["seat_1", "seat_2", "seat_3"]) core.pendingResponse.collectives.set(id, { action: "pass" });
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.state.currentPlayerId = "seat_3";
  session.state.currentTurnPlayerId = "seat_3";
  session.state.pollOriginPlayerId = "seat_3";
  session.state.responseCard = Object.assign(new CardSchema(), target);
  assert.ok(session.view().availableActions.some(entry => entry.action === "chi" && entry.deferred));
  assert.equal(core.pendingResponse.collectives.has("seat_0"), false, "no click or synthetic human Pass");
  assert.equal(session.isHumanDecisionPending(), false, "a preview is not a mandatory decision");
  assert.equal(session.advanceAutomation(), true);
  assert.equal(session.view().responsePhase, "local_draw");
  assert.equal(session.view().currentPlayerId, "seat_3");
  session.gameSession.chooseBotAction = ({ actions }) => ({
    action: "chi", candidateId: actions.find(entry => entry.action === "chi")?.candidates?.[0]?.id,
  });
  assert.equal(session.advanceAutomation(), true);
  assert.equal(core.awaitingDiscardOwnerId, "seat_3");
  assert.deepEqual(core.playerHands.get("seat_0"), humanHand);
});

test("automatic collective choices are polled before a lower-priority human decision can block them", () => {
  const session = new OfflinePracticeSession("优先级");
  const internal = session as any;
  session.state.phase = "playing";
  session.state.responsePhase = "collective";
  session.gameSession.state.pendingResponse = createPendingResponse("seat_3", {
    id: "priority-draw", color: "red", type: "ma",
  }, "draw");
  internal.getAvailableActions = (seatId: string) => [
    { action: seatId === "seat_0" ? "peng" : seatId === "seat_1" ? "hu" : "pass", enabled: true, candidates: [] },
  ];
  session.gameSession.chooseBotAction = ({ actions }) => ({ action: actions[0]!.action });
  let winner: { seatId: string; action: string } | null = null;
  internal.executeResponseWinner = (seatId: string, choice: { action: string }) => { winner = { seatId, action: choice.action }; };
  assert.equal(session.isHumanDecisionPending(), false, "automatic responses must be examined first");
  assert.equal(session.advanceAutomation(), true);
  assert.deepEqual(winner, { seatId: "seat_1", action: "hu" });
});


test("offline decision identity changes between declaration steps, not publications", () => {
  const session = new OfflinePracticeSession("声明身份");
  session.startRound();
  session.state.phase = "declaring";
  session.state.players.get("seat_0")!.declarationStep = "fish";
  session.state.players.get("seat_0")!.declaredReady = false;
  session.gameSession.state.playerHands.set("seat_0", [
    ...Array.from({ length: 4 }, (_, index): Card => ({ id: `declare-kan-${index}`, color: "red", type: "ju" })),
    { id: "declare-spare", color: "white", type: "shi" },
  ]);
  const fishKey = session.view().decisionTimer.decisionKey;
  assert.equal(session.declareFish([]), true);
  assert.equal(session.state.players.get("seat_0")?.declarationStep, "kong");
  const kongKey = session.view().decisionTimer.decisionKey;
  assert.notEqual(kongKey, fishKey);
  assert.equal(session.view().decisionTimer.decisionKey, kongKey);
});

for (const item of [
  { owner: "seat_3", human: "hu", bot: "peng", waits: true },
  { owner: "seat_3", human: "hu", bot: "hu", waits: true },
  { owner: "seat_1", human: "hu", bot: "hu", waits: false },
  { owner: "seat_1", human: "peng", bot: "peng", waits: false },
] as const) {
  test(`offline collective preserves priority ${JSON.stringify(item)}`, () => {
    const session = new OfflinePracticeSession("优先级回归");
    const internal = session as any;
    session.state.phase = "playing";
    session.state.responsePhase = "collective";
    session.gameSession.state.pendingResponse = createPendingResponse(item.owner, {
      id: "priority-regression", color: "red", type: "ma",
    }, "draw");
    internal.getAvailableActions = (id: string) => [
      { action: id === "seat_0" ? item.human : id === "seat_1" ? item.bot : "pass", enabled: true, candidates: [] },
      { action: "pass", enabled: true, candidates: [] },
    ];
    let samples = 0;
    session.gameSession.chooseBotAction = ({ actions }) => { samples++; return { action: actions[0]!.action }; };
    let winner = "";
    internal.executeResponseWinner = (id: string) => { winner = id; };
    const before = session.view();
    assert.equal(session.isHumanDecisionPending(), false);
    assert.equal(samples, 0, "queries cannot sample or mutate bot choices");
    assert.equal(session.advanceAutomation(), true);
    assert.equal(samples, 3);
    if (item.waits) {
      assert.equal(winner, "");
      assert.equal(session.isHumanDecisionPending(), true);
      assert.equal(session.view().decisionTimer.decisionKey, before.decisionTimer.decisionKey);
      assert.ok(session.view().stateRevision > before.stateRevision);
      assert.equal(session.advanceAutomation(), false);
      assert.equal(samples, 3, "the same decision must never re-sample bot choices");
      assert.equal(session.submitAction({ action: "pass" }), true);
      assert.equal(session.advanceAutomation(), true);
      assert.equal(samples, 3);
    }
    assert.notEqual(winner, "");
    assert.notEqual(winner, "seat_0");
  });
}

function stageUpperChariot(copies: number): OfflinePracticeSession {
  const session = new OfflinePracticeSession("牌友", createSeededRandom(9));
  const core = session.gameSession.state;
  const target: Card = { id: "upper", color: "red", type: "ju", source: "upper" };
  core.playerHands.set("seat_0", [
    ...Array.from({ length: copies }, (_, index) => ({ ...target, id: `ju-${index}` })),
    { id: "ma", color: "red", type: "ma" }, { id: "pao", color: "red", type: "pao" },
    { id: "spare", color: "white", type: "shi" },
  ]);
  session.state.phase = "playing";
  (session as any).ops.pushDiscard("seat_3", target);
  (session as any).beginCollectiveFromDiscard("seat_3", target);
  return session;
}

test("offline Kai and Peng with a deferred Chi clear both targets and accept the next discard", () => {
  for (const action of ["kai", "peng"] as const) {
    const session = stageUpperChariot(action === "kai" ? 3 : 2);
    const before = session.view();
    assert.equal(before.targetCard?.id, "upper");
    assert.ok(before.availableActions.some(entry => entry.action === "chi" && entry.deferred &&
      entry.candidates?.some(candidate => candidate.kind === "jmp")));
    const candidateId = before.availableActions.find(entry => entry.action === action)?.candidates?.[0]?.id;
    assert.ok(candidateId);
    assert.equal(session.submitAction({ action, candidateId }), true);
    assert.equal(session.advanceAutomation(), true);
    const after = session.view();
    assert.equal(after.targetCard, null);
    assert.equal(after.responseCard, null);
    assert.equal(after.publicDiscardPile.length, 0);
    assert.deepEqual(after.decisionTimer.legalDiscardCardIds, ["ma", "pao", "spare"]);
    assert.equal(session.discard("ma"), true);
    assert.equal(session.view().targetCard?.id, "ma");
  }
});

test("offline failed claims leave the original river intact and local Chi failure does not acknowledge a move", () => {
  const session = stageUpperChariot(3);
  const core = session.gameSession.state;
  core.pendingResponse!.collectives.set("seat_0", { action: "kai", candidateId: "stale" });
  assert.equal(session.advanceAutomation(), true);
  const before = session.view();
  assert.equal(before.responsePhase, "local_upper");
  assert.equal(before.publicDiscardPile[0]?.id, "upper");
  const candidateId = before.availableActions.find(entry => entry.action === "chi")?.candidates?.[0]?.id;
  assert.ok(candidateId);
  (session as any).ops.consumePlanCards = () => null;
  assert.equal(session.submitAction({ action: "chi", candidateId }), false);
  assert.equal(session.view().stateRevision, before.stateRevision);
  assert.deepEqual(session.view().privateHand, before.privateHand);
  assert.equal(session.isHumanDecisionPending(), true);
  assert.equal(session.submitAction({ action: "pass" }), true);
});

test("offline automation recovers from a failed Chi and an invalid discard choice", () => {
  const session = stageUpperChariot(3);
  const core = session.gameSession.state;
  core.pendingResponse!.ownerId = "seat_1";
  session.state.responsePhase = "local_upper";
  core.deck = Array.from({ length: 10 }, (_, i) => ({ id: `deck${i}`, color: "green", type: "ma" }));
  session.gameSession.chooseBotAction = () => ({ action: "chi", candidateId: "expired" });
  assert.equal(session.advanceAutomation(), true);
  assert.equal(session.view().responsePhase, "collective");
  assert.equal(session.view().responseCard?.source, "draw");
  assert.equal(core.deck.length, 9);
  core.awaitingDiscardOwnerId = "seat_1";
  core.playerHands.set("seat_1", [{ id: "legal", color: "green", type: "ju" }]);
  session.gameSession.chooseBotDiscard = () => ({ id: "missing", color: "green", type: "ju" });
  assert.equal(session.advanceAutomation(), true);
  assert.equal(session.view().responseCard?.id, "legal");
  assert.equal(session.view().phase, "playing");
});

test("offline round bootstrap drops the last response and target", () => {
  const session = stageUpperChariot(3);
  session.state.phase = "ended";
  session.startRound();
  assert.equal(session.view().targetCard, null);
  assert.equal(session.view().responseCard, null);
});

test("offline rejects stale three-card Chi without forfeiting Peng or consuming the river", () => {
  const session = stageUpperChariot(2);
  const old = { action: "chi" as const, candidateId: "chi|pair|hand|h:ju-0,ju-1|e:" };
  const before = session.view();
  assert.equal(session.submitAction({ ...old, deferred: true }), false);
  assert.equal(session.view().stateRevision, before.stateRevision);
  assert.ok(session.view().availableActions.some(entry => entry.action === "peng" && entry.enabled));
  assert.equal(session.submitAction({ action: "pass" }), true);
  assert.ok(session.advanceAutomation());
  assert.equal(session.view().responsePhase, "local_upper");
  assert.equal(session.submitAction(old), false);
  assert.deepEqual(session.view().privateHand, before.privateHand);
  assert.equal(session.view().publicDiscardPile[0]?.id, "upper");
  const chi = session.view().availableActions.find(entry => entry.action === "chi");
  assert.deepEqual(chi?.candidates?.map(candidate => candidate.kind), ["jmp"]);
  assert.ok(session.submitAction({ action: "chi", candidateId: chi?.candidates?.[0]?.id }));
});

test("offline direct Hu and no-discard Hu count a drawn general or gold exactly once", () => {
  for (const [color, type, key, score] of [
    ["red", "jiang", "SingleJiang", 21],
    ["gold", "gong", "SingleGold", 27],
  ] as const) {
    for (const direct of [true, false]) {
      const session = new OfflinePracticeSession("牌友", createSeededRandom(9));
      const core = session.gameSession.state;
      const seat = session.humanSeatId;
      session.state.phase = "playing";
      session.state.responsePhase = direct ? "collective" : "local_draw";
      session.state.players.get(seat)!.declaredKongs = 1;
      core.playerHands.set(seat, [0, 1, 2].map(i => ({ id: "ju" + i, color: "red", type: "ju" })));
      core.pendingResponse = createPendingResponse(seat, { id: "drawn", color, type }, "draw");

      if (direct) {
        assert.ok(session.submitAction({ action: "hu" }));
        assert.ok(session.advanceAutomation());
      } else {
        const chi = session.view().availableActions.find(entry => entry.action === "chi");
        const single = chi?.candidates?.find(candidate => candidate.kind === "single");
        assert.ok(single);
        assert.ok(session.submitAction({ action: "chi", candidateId: single.id }));
      }
      assert.ok(session.advanceAutomation());
      const result = session.view().roundResult;
      assert.equal(result?.winnerId, seat);
      const winner = result.players.find(player => player.clientId === seat)!;
      assert.deepEqual(winner.exposedArea.map(card => card.id), direct ? [] : ["drawn"]);
      assert.deepEqual(winner.winningGroups.map(group => group.key), direct ? [key] : []);
      assert.equal(winner.scoreBreakdown.filter(line => line.key.startsWith("HuWin:" + key + ":")).length, 1);
      assert.equal(winner.totalScore, score);
      assert.equal(result.players.reduce((sum, player) => sum + player.totalScore, 0), 0);
    }
  }
});
