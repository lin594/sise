import type { FriendSeatCommand, FriendSeatInbox, FriendSeatRequest } from "../game-core/friend-seats.js";
import { randomUUID } from "node:crypto";
import { emitProductEvent } from "../analytics/runtime.js";


import { createTutorialDeal, advanceTutorial, type TutorialProgress } from "./tutorial.js";
import { tutorialStepNumber, type TutorialTrack } from "../game-core/tutorial.js";
import {
  buildVisibleRemainingByFace,
  findCurrentListeningWaits,
  findListeningDiscards,
  type ListeningHints,
} from "./flow/listening-hints.js";
import { Room, Client, CloseCode } from "@colyseus/core";
import { appendTableTransition, readTableTransitions, type TableTransition, type TableLocation } from "./flow/table-presentation.js";
import { GameState, PlayerState, CardSchema } from "../schema/game-state.schema.js";
import { quickPhraseWindowMs, quickPhrases } from "../generated/quickPhrases.js";
import type { ActionType, Card } from "../rules/types.js";
import { tryExecuteChi } from "./flow/actions/chi.js";
import { tryExecuteKai } from "./flow/actions/kai.js";
import { tryExecutePeng } from "./flow/actions/peng.js";
import { buildChiCandidates } from "./flow/action-candidates.js";
import { applyDebugScenario as applyDebugScenarioFlow } from "./flow/debug-scenarios.js";
import {
  areAllDeclarationsReady as areAllDeclarationsReadyUtil,
  buildFishGroupSizes,
  buildRoundResultPlayers as buildRoundResultPlayersFlow,
  calculateVisibleGroupScore,
  canReturnLobby,
  canStartNextRound,
  dealInitialHands as dealInitialHandsFlow,
  decideStartGame,
  endRoundFlow,
  finalizeRoomScores,
  chooseBotDisplayName,
  makeUniqueHumanName,
  reclaimSeatStateFlow,
  resetRoundPlayers as resetRoundPlayersFlow,
  resetToLobby,
  runDeclaringTimeoutFlow,
  startDeclaringFlow,
  type RoundResultPlayer,
} from "./flow/match-runtime.js";
import {
  applyCollectivePollState,
  applyEnterDiscardStageState,
  applyPlayingStartAfterDeclaring,
  applyTurnTransitionState,
  buildHuSummaryBySeat,
  canAcceptDiscardRequest,
  createPendingResponse,
  getCollectiveOrder,
  getNextPlayerId as getNextPlayerIdOrder,
  getPreviousPlayerId as getPreviousPlayerIdOrder,
  normalizeAction as normalizeActionUtil,
  normalizeDiscardCardId,
  normalizeName as normalizeNameUtil,
  normalizeToken as normalizeTokenUtil,
  planLocalPhaseAfterNoResponse,
  shouldEndDrawAfterUpperPass,
  shouldLogStateSnapshot as shouldLogStateSnapshotUtil,
  summarizeAllPlayersCards,
  summarizeCards,
} from "./flow/support.js";
import type { AvailableActionEntry } from "./flow/playing-flow.js";
import { createRoomStateOps, syncAllPrivateHands as syncAllPrivateHandsFlow, type RoomStateOps } from "./flow/room-state-ops.js";
import { registerRoom, unregisterRoom, type PrivateStateSnapshot } from "./room-registry.js";
import { GAME_TIMING_CONFIG } from "./game-timing-config.js";
import { GameSession, type PendingResponse } from "../game-core/game-session.js";
import {
  PUTIAN_V1_RULE_REF,
  legacyVersionFromRuleRef,
  ruleRefFromLegacyVersion,
  type RoundBootstrapSetup,
} from "../game-core/ruleset.js";
import { generateRoomToken } from "./server-token.js";
import { normalizeGuestProfileToken } from "../profiles/guest-profile-store.js";
import {
  recordActiveGuestRoundResults,
  touchGuestProfile,
} from "../profiles/guest-profile-runtime.js";
import {
  ACTIVE_ROOM_SNAPSHOT_TTL_MS,
  ENDED_ROOM_SNAPSHOT_TTL_MS,
  ROOM_RECOVERY_VERSION,
  assertRoomRecoverySnapshot,
  normalizeRecoveredMelds,
  type RoomRecoverySnapshot,
} from "./room-recovery.js";
import {
  removeRoomSnapshot,
  scheduleRoomSnapshot,
} from "../persistence/room-snapshot-runtime.js";

type ActionRequest =
  | ActionType
  | {
      action: ActionType;
      candidateId?: string;
      deferred?: boolean;
      decisionKey?: string;
    };

type DiscardCardRequest = { cardId?: string; decisionKey?: string } | string;

interface DeclareFishPayload {
  fishCardIds?: string[];
}

interface RoomCreateOptions {
  tutorial?: boolean;
  tutorialTrack?: TutorialTrack;
  roomMode?: "practice" | "friends" | "match";
  hostKey?: string;
  recoverySnapshot?: RoomRecoverySnapshot;
}

interface RoomJoinOptions {
  matchOpen?: boolean;
  freshMatch?: true;
  analyticsVisitId?: string;
  name?: string;
  playerToken?: string;
  profileToken?: string;
  hostKey?: string;
}

type HuLogMode = "off" | "all" | "success" | "fail";
type StateLogMode = "off" | "all" | "compact";

const COMPACT_STATE_ACTIONS = new Set<string>([
  "LOBBY",
  "RECONNECT_WAIT",
  "TAKEOVER",
  "DEALER",
  "TURN_START",
  "KONG_DRAW",
  "DISCARD",
  "KAI",
  "PENG",
  "CHI",
  "PASS",
  "NO_DISCARD",
  "NO_RESPONSE",
  "HU",
  "HU_INVALID",
  "DECK_EMPTY",
  "DRAW_GAME",
]);
const QUICK_PHRASES_BY_ID = new Map(quickPhrases.map((phrase) => [phrase.id, phrase]));

export const DEFAULT_OPERATION_TIMEOUT_MS = 30_000;
export const DEFAULT_DECLARE_TIMEOUT_MS = 45_000;
export const DEFAULT_RECONNECT_GRACE_MS = 5_000;
const MATCH_REPLAY_CLOSED = 4111;
const MATCH_REPLAY_CHOICE_MS = 30_000;
const MATCH_REPLAY_GATHER_MS = 8_000;
const MATCH_REPLAY_FILL_MS = 4_000;

export function isDebugScenarioFeatureEnabled(nodeEnv: unknown, rawFlag: unknown): boolean {
  return String(nodeEnv ?? "").trim().toLowerCase() !== "production" && String(rawFlag ?? "").trim() === "1";
}

export function canUseDebugScenario(enabled: boolean, seatId: string | undefined, hostPlayerId: string): boolean {
  return enabled && Boolean(seatId) && seatId === hostPlayerId;
}

export class FourColorGameRoom extends Room<{ state: GameState }> {
  maxClients = 8;
  autoDispose = false;

  private readonly minPlayersToStart = Math.max(1, Number(process.env.MIN_PLAYERS ?? 1));
  private readonly targetSeats = 4;

  private presentationTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPresentationEnd: { lastAction: string; winnerId: string | null; groups: string[] } | null = null;
  private tutorial: Required<TutorialProgress> | null = null;
  private tutorialActionAccepted = false;
  private configuredBotIds = new Set<string>(); // seats intentionally occupied by lobby bots
  private seatBySession = new Map<string, string>(); // sessionId -> seatId
  private seatByToken = new Map<string, string>(); // token -> seatId
  private baseNameBySeat = new Map<string, string>(); // seatId -> human display name
  private readonly seatRequests = new Map<string, FriendSeatRequest>();
  private pendingNameBySession = new Map<string, string>(); // connected lobby guests that have not claimed a seat
  private pendingTokenBySession = new Map<string, string>(); // preserves a guest's room-scoped token until seat claim
  private pendingProfileTokenBySession = new Map<string, string>(); // device profile pending friend-room seat claim
  private profileTokenBySeat = new Map<string, string>(); // private, cross-room profile token for human settlement stats
  private readonly seatDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private quickPhraseSequence = 0;
  private quickPhraseBusyUntil = 0;
  private readonly takeoverTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private roomIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private roomIdleExpiresAt = 0;
  private hostKey = "";
  private hostKeyConsumed = false;
  private readonly botThinkMinMs = GAME_TIMING_CONFIG.botThinkMinMs;
  private readonly botThinkMaxMs = GAME_TIMING_CONFIG.botThinkMaxMs;
  private readonly botCollectiveThinkMinMs = GAME_TIMING_CONFIG.botCollectiveThinkMinMs;
  private readonly botCollectiveThinkMaxMs = GAME_TIMING_CONFIG.botCollectiveThinkMaxMs;
  private readonly operationTimeoutMs = Math.max(
    1000,
    Number(process.env.OP_TIMEOUT_MS ?? DEFAULT_OPERATION_TIMEOUT_MS),
  );
  private readonly localTimeoutMs = Math.max(1000, Number(process.env.LOCAL_TIMEOUT_MS ?? this.operationTimeoutMs));
  private readonly localTransitionDelayMs = GAME_TIMING_CONFIG.localTransitionDelayMs;
  // 生产按本轮手动响应资格确定 10/3 秒；仅测试可以覆盖共享时钟。
  private collectiveResponseWindowMs: number | undefined = process.env.NODE_ENV === "test"
    ? Math.min(10_000, Math.max(0, Number(process.env.TEST_COLLECTIVE_RESPONSE_WINDOW_MS ?? 0)))
    : undefined;
  private readonly dealerPickIntroMs = Math.max(0, Number(process.env.DEALER_PICK_INTRO_MS ?? 2200));
  private readonly dealerRevealIntroMs = Math.max(0, Number(process.env.DEALER_REVEAL_INTRO_MS ?? 3400));
  private readonly openingDealDelayMs = Math.max(0, Number(process.env.OPENING_DEAL_DELAY_MS ?? 3200));
  private readonly declareTimeoutMs = Math.max(
    1000,
    Number(process.env.DECLARE_TIMEOUT_MS ?? DEFAULT_DECLARE_TIMEOUT_MS),
  );
  private readonly lobbySeatHoldMs = Math.max(1000, Number(process.env.LOBBY_SEAT_HOLD_MS ?? 60000));
  private readonly waitingRoomIdleMs = Math.max(1000, Number(process.env.WAITING_ROOM_IDLE_MS ?? 60000));
  private readonly activeRoomIdleMs = Math.max(1000, Number(process.env.ACTIVE_ROOM_IDLE_MS ?? 300000));
  private readonly matchWaitMs = Math.max(1000, Number(process.env.MATCH_WAIT_MS ?? 12_000));
  private readonly matchFullStartMs = Math.max(250, Number(process.env.MATCH_FULL_START_MS ?? 900));
  private readonly reconnectGraceMs = Math.max(
    0,
    Number(process.env.RECONNECT_GRACE_MS ?? DEFAULT_RECONNECT_GRACE_MS),
  );
  private readonly debugScenariosEnabled = isDebugScenarioFeatureEnabled(
    process.env.NODE_ENV,
    process.env.ENABLE_DEBUG_SCENARIOS,
  );
  private readonly logEnabled = (process.env.ROOM_LOG ?? "1") !== "0";
  private readonly traceEnabled = (process.env.ROOM_TRACE ?? "0") === "1";
  private readonly traceCards = (process.env.ROOM_TRACE_CARDS ?? "0") === "1";
  private readonly roomLogCards = (process.env.ROOM_LOG_CARDS ?? "0") === "1";
  private readonly huLogEnabled = (process.env.HU_LOG ?? "1") !== "0";
  private readonly huLogCards = (process.env.HU_LOG_CARDS ?? "0") !== "0";
  private readonly huLogMode: HuLogMode =
    ((process.env.HU_LOG_MODE ?? "success") as HuLogMode) || "success";
  private readonly stateLogMode: StateLogMode =
    ((process.env.ROOM_STATE_LOG_MODE ?? "compact") as StateLogMode) || "compact";
  private lastTerminalFingerprint = "";
  private readonly huLogDedup = new Set<string>();
  private huChecksTotal = 0;
  private huChecksValid = 0;
  private readonly huChecksBySeat = new Map<string, { total: number; valid: number }>();
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private matchStartTimer: ReturnType<typeof setTimeout> | null = null;
  private matchReplayTimer: ReturnType<typeof setTimeout> | null = null;
  private declareTimer: ReturnType<typeof setTimeout> | null = null;
  private declareIntroTimer: ReturnType<typeof setTimeout> | null = null;
  private declareIntroStageTimers: ReturnType<typeof setTimeout>[] = [];
  private collectiveTimer: ReturnType<typeof setTimeout> | null = null;
  private declareTimerTotalMs = 0;
  private responseTimerTotalMs = 0;
  private declareDecisionWindowId = 0;
  private responseDecisionWindowId = 0;
  private collectiveResponseEndsAt = 0;
  private debugSeq = 0;
  private lastRoundResult: {
    winnerId: string | null;
    groups: string[];
    players: RoundResultPlayer[];
    remainingDeck: Card[];
    scoringMode: "single" | "cumulative";
    roundNumber: number;
  } | null = null;
  private readonly gameSession = new GameSession(PUTIAN_V1_RULE_REF);
  private stateOps: RoomStateOps | null = null;

  private get deck(): Card[] { return this.gameSession.state.deck; }
  private set deck(value: Card[]) { this.gameSession.state.deck = value; }
  private get playerHands(): Map<string, Card[]> { return this.gameSession.state.playerHands; }
  private set playerHands(value: Map<string, Card[]>) { this.gameSession.state.playerHands = value; }
  private get playerOrder(): string[] { return this.gameSession.state.playerOrder; }
  private set playerOrder(value: string[]) { this.gameSession.state.playerOrder = value; }
  private get botIds(): Set<string> { return this.gameSession.state.botIds; }
  private set botIds(value: Set<string>) { this.gameSession.state.botIds = value; }
  private get pendingResponse(): PendingResponse | null { return this.gameSession.state.pendingResponse; }
  private set pendingResponse(value: PendingResponse | null) { this.gameSession.state.pendingResponse = value; }
  private get publicGeneralPool(): Card[] { return this.gameSession.state.publicGeneralPool; }
  private set publicGeneralPool(value: Card[]) { this.gameSession.state.publicGeneralPool = value; }
  private get dealerCard(): Card | null { return this.gameSession.state.dealerCard; }
  private set dealerCard(value: Card | null) { this.gameSession.state.dealerCard = value; }
  private get dealerPickerId(): string | null { return this.gameSession.state.dealerPickerId; }
  private set dealerPickerId(value: string | null) { this.gameSession.state.dealerPickerId = value; }
  private get nextRoundSetup(): RoundBootstrapSetup | null { return this.gameSession.state.nextRoundSetup; }
  private set nextRoundSetup(value: RoundBootstrapSetup | null) { this.gameSession.state.nextRoundSetup = value; }
  private get awaitingDiscardOwnerId(): string | null { return this.gameSession.state.awaitingDiscardOwnerId; }
  private set awaitingDiscardOwnerId(value: string | null) { this.gameSession.state.awaitingDiscardOwnerId = value; }
  private get pendingFishDeclarations(): Map<string, Card[]> { return this.gameSession.state.pendingFishDeclarations; }
  private get collectiveQueue(): string[] { return this.gameSession.state.collectiveQueue; }
  private set collectiveQueue(value: string[]) { this.gameSession.state.collectiveQueue = value; }
  private get collectiveCursor(): number { return this.gameSession.state.collectiveCursor; }
  private set collectiveCursor(value: number) { this.gameSession.state.collectiveCursor = value; }
  private get collectiveResponderId(): string | null { return this.gameSession.state.collectiveResponderId; }
  private set collectiveResponderId(value: string | null) { this.gameSession.state.collectiveResponderId = value; }
  private get roundDealerId(): string | null { return this.gameSession.state.roundDealerId; }
  private set roundDealerId(value: string | null) { this.gameSession.state.roundDealerId = value; }

  private get ruleVersion(): "legacy" | "1.0" {
    return legacyVersionFromRuleRef(this.gameSession.ruleRef);
  }

  private set ruleVersion(value: "legacy" | "1.0") {
    this.gameSession.useRuleSet(ruleRefFromLegacyVersion(value));
  }

  private get ops(): RoomStateOps {
    if (!this.stateOps) {
      this.stateOps = createRoomStateOps(
        this.state,
        this.playerHands,
        () => this.pendingResponse?.ownerId ?? null,
        () => this.gameSession.rules.enforceDeclaredKans,
        (hand, cardId, declaredKongs) => this.gameSession.rules.canDiscard(hand, cardId, declaredKongs),
      );
    }
    return this.stateOps;
  }

  /**
   * 作用：房间创建入口，注册消息路由并初始化状态容器。
   * 关键输入/输出：无入参；输出为事件监听完成的房间实例。
   * 副作用：创建 `GameState`、初始化 `stateOps`、绑定所有消息处理器。
   */
  onCreate(options: RoomCreateOptions = {}): void {
    const recoverySnapshot = options.recoverySnapshot;
    if (recoverySnapshot) {
      assertRoomRecoverySnapshot(recoverySnapshot);
    }

    if (recoverySnapshot) {
      const recoveredState = new GameState();
      recoveredState.restore(recoverySnapshot.state as never);
      recoveredState.stateRevision = Math.max(0, Number(recoveredState.stateRevision ?? 0));
      this.roomId = recoverySnapshot.roomId;
      this.setState(recoveredState);
      this.restoreRecoveryPrivateState(recoverySnapshot);
    } else {
      this.setState(new GameState());
      this.state.roomMode = options.roomMode === "friends" || options.roomMode === "match"
        ? options.roomMode
        : "practice";
      this.hostKey = String(options.hostKey ?? "").trim();
      if (options.tutorial === true && this.state.roomMode === "practice") {
        this.tutorial = { seatId: "", step: "intro", track: options.tutorialTrack ?? "beginner" };
      }
    }
    if (this.state.roomMode === "match") {
      this.maxClients = this.targetSeats;
    }
    this.stateOps = createRoomStateOps(
      this.state,
      this.playerHands,
      () => this.pendingResponse?.ownerId ?? null,
      () => this.gameSession.rules.enforceDeclaredKans,
      (hand, cardId, declaredKongs) => this.gameSession.rules.canDiscard(hand, cardId, declaredKongs),
    );
    this.syncRoomMetadata();
    registerRoom(this.roomId, this);

    this.onMessage("friend_seat", (client, command: FriendSeatCommand) => {
      this.handleFriendSeat(client, command);
    });

    this.onMessage("start_game", (client, payload?: { waitingRevision?: number }) => {
      this.handleStartGame(client, payload?.waitingRevision);
    });

    this.onMessage("next_round", (client) => {
      this.handleNextRound(client);
    });

    this.onMessage("accept_settlement", (client, payload: { roundNumber?: unknown } | undefined) => {
      this.handleAcceptSettlement(client, payload);
    });

    this.onMessage("return_lobby", (client) => {
      this.handleReturnLobby(client);
    });

    this.onMessage("dissolve_room", (client) => {
      void this.handleDissolveRoom(client);
    });

    this.onMessage("set_scoring_mode", (client, payload: { mode?: unknown } | undefined) => {
      this.handleSetScoringMode(client, payload);
    });

    this.onMessage("set_lobby_ready", (client, payload: { ready?: unknown } | undefined) => {
      this.handleSetLobbyReady(client, payload);
    });

    this.onMessage("claim_seat", (client, payload: { seatIndex?: number }) => {
      this.handleClaimSeat(client, payload);
    });

    this.onMessage("add_bot", (client, payload: { seatIndex?: number; strength?: number }) => {
      this.handleAddBot(client, payload);
    });

    this.onMessage("fill_bots", (client) => {
      this.handleFillBots(client);
    });

    this.onMessage("update_bot", (client, payload: { seatIndex?: number; strength?: number }) => {
      this.handleUpdateBot(client, payload);
    });

    this.onMessage("remove_seat", (client, payload: { seatIndex?: number; occupancyId?: string }) => {
      this.handleRemoveSeat(client, payload);
    });

    this.onMessage("declare_kongs", (client, value: number) => {
      const seatId = this.seatBySession.get(client.sessionId);
      if (!seatId || this.botIds.has(seatId) || this.state.phase !== "declaring") {
        return;
      }
      this.submitKongDeclaration(seatId, value);
    });

    this.onMessage("declare_fish", (client, payload: DeclareFishPayload) => {
      const seatId = this.seatBySession.get(client.sessionId);
      if (!seatId || this.botIds.has(seatId) || this.state.phase !== "declaring") {
        return;
      }
      this.submitFishDeclaration(seatId, payload ?? {});
    });

    this.onMessage("set_auto_play", (client, payload: { enabled?: unknown } | undefined) => {
      this.handleSetAutoPlay(client, payload);
    });

    this.onMessage("quick_phrase", (client, payload: { phraseId?: unknown } | undefined) => {
      const seatId = this.seatBySession.get(client.sessionId);
      const phraseId = String(payload?.phraseId ?? "").trim();
      const phrase = QUICK_PHRASES_BY_ID.get(phraseId);
      const now = Date.now();
      if (!seatId || !phrase || now < this.quickPhraseBusyUntil) return;
      this.quickPhraseBusyUntil = now + quickPhraseWindowMs;
      this.broadcast("quick_phrase", {
        seatId,
        phraseId: phrase.id,
        text: phrase.label,
        sequence: ++this.quickPhraseSequence,
        sentAt: now,
      });
    });

    this.onMessage("action", (client, payload: ActionRequest) => {
      this.tutorialActionAccepted = false;
      this.handleAction(client, payload);
      this.advanceTutorialAfterAction(client, typeof payload === "string" ? payload : payload?.action ?? "");
    });

    this.onMessage("discard_card", (client, payload: DiscardCardRequest) => {
      this.tutorialActionAccepted = false;
      this.handleDiscardCard(client, payload);
      this.advanceTutorialAfterAction(client, "discard", typeof payload === "string" ? payload : payload?.cardId);
    });

    this.onMessage("tutorial_next", (client) => {
      if (this.tutorial?.seatId !== this.seatBySession.get(client.sessionId) || this.tutorial?.step !== "intro") return;
      this.tutorial.step = "grab";
      this.recordTutorialStep();
      this.broadcastAvailableActions();
    });
    this.onMessage("tutorial_restart", (client) => {
      if (!this.tutorial || this.tutorial.seatId !== this.seatBySession.get(client.sessionId)) return;
      this.bootstrapRound();
    });

    this.onMessage("sync_state", (client) => {
      this.syncClientState(client);
    });

    this.onMessage("connection_probe", (client, payload: { nonce?: unknown } | undefined) => {
      const nonce = Number(payload?.nonce);
      if (!Number.isSafeInteger(nonce) || nonce <= 0) {
        return;
      }
      client.send("connection_probe_ack", { nonce });
    });

    if (this.debugScenariosEnabled) {
      this.onMessage("debug_setup", (client, scenario: string) => {
        const seatId = this.seatBySession.get(client.sessionId);
        const ok = canUseDebugScenario(this.debugScenariosEnabled, seatId, this.state.hostPlayerId)
          ? this.applyDebugScenario(seatId!, scenario)
          : false;
        // Make the debug acknowledgement a table-wide synchronization barrier.
        // Schema patches and private messages otherwise travel independently,
        // so a second browser can still be rendering the previous decision.
        if (ok) {
          for (const connectedClient of this.clients) {
            this.syncClientState(connectedClient);
          }
        }
        client.send("debug_applied", {
          scenario,
          ok,
          ts: Date.now(),
          actions: ok && seatId ? this.buildClientDecisionView(seatId).availableActions : [],
        });
      });
    }

    // HTTP room creation and the WebSocket join are separate requests. Keep the
    // room available for the configured grace period, but do not leak a room
    // forever when the browser closes before completing the join.
    if (recoverySnapshot) {
      this.resumeRecoveredRoom();
    } else {
      this.scheduleRoomIdleIfEmpty();
    }
  }

  /**
   * 作用：玩家加入入口，处理新进房与 token 重连。
   * 关键输入/输出：输入客户端和 join 参数；输出为座位分配或拒绝结果。
   * 副作用：更新 seat 映射、玩家信息、大厅动作面板。
   */
  private analyticsVisits = new Map<string, string>();
  onJoin(client: Client, options: RoomJoinOptions): void {
    if (typeof options?.analyticsVisitId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(options.analyticsVisitId)) {
      this.analyticsVisits.set(client.sessionId, options.analyticsVisitId);
    }
    this.clearRoomIdleTimer();
    const inputName = normalizeNameUtil(options?.name);
    const inputToken = normalizeTokenUtil(options?.playerToken);
    const inputProfileToken = normalizeGuestProfileToken(options?.profileToken);

    if (inputToken && this.seatByToken.has(inputToken)) {
      const seatId = this.seatByToken.get(inputToken)!;
      this.reclaimSeat(client, seatId, inputToken, inputName, inputProfileToken);
      return;
    }

    // A reservation can outlive the listing that produced it. Recheck at admission.
    if (this.state.roomMode === "match" && this.state.completedRounds > 0 &&
        (options?.matchOpen !== true || options.freshMatch === true)) {
      client.leave(MATCH_REPLAY_CLOSED);
      this.scheduleRoomIdleIfEmpty();
      return;
    }

    if (this.state.phase !== "waiting") {
      client.send("join_error", { message: "游戏已开始，当前仅支持重连玩家进入。" });
      client.leave(4100);
      return;
    }

    const inputHostKey = String(options?.hostKey ?? "").trim();
    const mayClaimHostSeat = Boolean(
      !this.hostKeyConsumed && this.hostKey && inputHostKey && inputHostKey === this.hostKey,
    );
    if (mayClaimHostSeat) {
      this.hostKeyConsumed = true;
      this.pendingNameBySession.set(client.sessionId, inputName);
      this.rememberPendingProfile(client.sessionId, inputProfileToken);
      this.claimSeatForClient(client, 0, inputToken || generateRoomToken());
      return;
    }

    // Legacy/practice rooms keep their one-click behavior. Friend-room invitees
    // deliberately remain unseated until they choose one of the four positions.
    if (this.state.roomMode === "practice") {
      const hasReservedHumanSeat = [...this.state.players.values()].some(
        (player) => !player.isConfiguredBot,
      );
      if (hasReservedHumanSeat) {
        client.send("join_error", {
          message: "这是单人练习房，已有玩家在练习。请返回首页重新开始。",
        });
        client.leave(4106, "practice room already has a human seat");
        this.scheduleRoomIdleIfEmpty();
        return;
      }
      const firstEmpty = this.findFirstEmptySeatIndex();
      if (firstEmpty < 0) {
        client.send("join_error", { message: "房间已满。" });
        client.leave(4101);
        return;
      }
      this.pendingNameBySession.set(client.sessionId, inputName);
      this.rememberPendingProfile(client.sessionId, inputProfileToken);
      this.claimSeatForClient(client, firstEmpty, inputToken || generateRoomToken());
      return;
    }

    if (this.state.roomMode === "match") {
      const firstEmpty = this.findFirstEmptySeatIndex();
      if (firstEmpty < 0) {
        client.send("join_error", { message: "这桌刚好坐满了，正在为你寻找下一桌。" });
        client.leave(4101, "quick match room full");
        return;
      }
      this.pendingNameBySession.set(client.sessionId, inputName);
      this.rememberPendingProfile(client.sessionId, inputProfileToken);
      if (this.claimSeatForClient(client, firstEmpty, inputToken || generateRoomToken())) {
        this.onMatchRosterChanged();
      }
      return;
    }

    this.pendingNameBySession.set(client.sessionId, inputName || "玩家");
    this.pendingTokenBySession.set(client.sessionId, inputToken || generateRoomToken());
    this.rememberPendingProfile(client.sessionId, inputProfileToken);
    client.send("lobby_presence", { roomId: this.roomId, seated: false });
    this.broadcastAvailableActions();
  }

  /**
   * 作用：玩家离开入口，执行托管接管或空房重置。
   * 关键输入/输出：输入离开客户端；输出无返回值。
   * 副作用：更新在线态与 botIds，必要时重置到 fresh lobby。
   */
  onLeave(client: Client, code?: number): void {
    this.analyticsVisits.delete(client.sessionId);
    const seatId = this.seatBySession.get(client.sessionId);
    const wasWaiting = this.pendingNameBySession.delete(client.sessionId);
    this.pendingTokenBySession.delete(client.sessionId);
    this.pendingProfileTokenBySession.delete(client.sessionId);
    if (!seatId) {
      if (wasWaiting && this.isFriendLobby()) this.broadcastAvailableActions();
      this.scheduleRoomIdleIfEmpty();
      return;
    }
    this.seatBySession.delete(client.sessionId);

    const player = this.state.players.get(seatId);
    if (!player) {
      return;
    }

    player.connected = false;
    const baseName = this.baseNameBySeat.get(seatId) ?? player.name;
    const consentedLeave = code === CloseCode.CONSENTED;
    if (consentedLeave && this.tutorial?.seatId === seatId) {
      this.tutorial = null;
      this.clearBotTimer();
      this.resetCollectivePolling();
      void this.disconnect();
      return;
    }
    if (!consentedLeave && this.tutorial?.seatId === seatId) {
      player.isBot = false; player.isAutoPlay = false;
      this.botIds.delete(seatId);
      this.scheduleRoomIdleIfEmpty();
      this.broadcastAvailableActions();
      return;
    }
    if (consentedLeave && this.state.roomMode === "match" && this.state.phase === "ended") {
      // Keep the immutable result for anyone still reviewing. A deliberate
      // exit only drops this player's seat and recovery credential.
      this.removeSeat(seatId, false);
      if (this.state.hostPlayerId === seatId) this.transferHostToLowestOnlineHuman();
      this.broadcastAvailableActions();
      this.scheduleRoomIdleIfEmpty();
      return;
    }
    if (this.state.phase === "waiting") {
      if (consentedLeave) {
        const wasHost = this.state.hostPlayerId === seatId;
        this.removeSeat(seatId, false);
        if (wasHost) {
          this.transferHostToLowestOnlineHuman();
        }
        this.state.lastAction = `SEAT_LEFT ${seatId}`;
        this.broadcastAvailableActions();
        this.onMatchRosterChanged();
        this.scheduleRoomIdleIfEmpty();
        return;
      }
      player.isBot = false;
      player.isAutoPlay = false;
      player.name = baseName;
      this.botIds.delete(seatId);
      this.state.lastAction = `OFFLINE ${seatId}`;
      this.scheduleSeatRelease(seatId);
      this.onMatchRosterChanged();
    } else {
      player.isBot = false;
      player.botStrength = 50;
      player.name = baseName;
      if (consentedLeave) {
        player.isAutoPlay = false;
        this.botIds.delete(seatId);
        this.activateTemporaryTakeover(seatId);
        this.scheduleRoomIdleIfEmpty();
        return;
      }
      if (player.isAutoPlay) {
        // Explicit auto play keeps the round moving even while the browser is
        // inside its reconnect grace window.
        this.botIds.add(seatId);
        this.state.lastAction = `AUTOPLAY_OFFLINE ${seatId}`;
      } else {
        this.botIds.delete(seatId);
        this.state.lastAction = `RECONNECT_WAIT ${seatId}`;
      }
      this.scheduleTemporaryTakeover(seatId);
    }

    if (this.state.phase === "playing" || this.state.phase === "declaring") {
      this.tickBots();
    } else {
      this.broadcastAvailableActions();
    }
    this.scheduleRoomIdleIfEmpty();
  }

  onDispose(): void {
    this.clearPresentation();
    unregisterRoom(this.roomId);
    void removeRoomSnapshot(this.roomId);
    this.clearBotTimer();
    this.clearDeclareTimer();
    this.clearDeclareIntroTimer();
    this.clearCollectiveTimer();
    this.clearRoomIdleTimer();
    this.clearMatchStartTimer();
    this.clearMatchReplayTimer();
    for (const timer of this.seatDisconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.seatDisconnectTimers.clear();
    this.clearAllTakeoverTimers();
  }

  /**
   * Produces the complete private server snapshot needed to resume this exact
   * decision after a process restart. This object must only be written to the
   * internal snapshot store: it intentionally contains hands and room tokens.
   */
  exportRecoverySnapshot(now = Date.now()): RoomRecoverySnapshot {
    this.updatePublicHandCounts();
    const cloneCards = (cards: Card[]) => cards.map((card) => ({ ...card }));
    const ttlMs = this.state.phase === "ended" ? ENDED_ROOM_SNAPSHOT_TTL_MS : ACTIVE_ROOM_SNAPSHOT_TTL_MS;
    const roomIsEmpty = this.seatBySession.size === 0 && this.pendingNameBySession.size === 0;
    const idleExpiry = roomIsEmpty && this.roomIdleExpiresAt > 0
      ? Math.max(now + 1, this.roomIdleExpiresAt)
      : 0;
    const expiresAt = idleExpiry > 0 ? Math.min(now + ttlMs, idleExpiry) : now + ttlMs;
    return {
      version: ROOM_RECOVERY_VERSION,
      roomId: this.roomId,
      savedAt: now,
      expiresAt,
      state: JSON.parse(JSON.stringify(this.state)) as Record<string, unknown>,
      privateState: {
        ruleRef: { ...this.gameSession.ruleRef },
        ruleVersion: this.ruleVersion,
        tutorial: this.tutorial ? { ...this.tutorial } : null,
        roomIdleExpiresAt: idleExpiry,
        deck: cloneCards(this.deck),
        playerHands: [...this.playerHands].map(([seatId, cards]) => [seatId, cloneCards(cards)]),
        playerOrder: [...this.playerOrder],
        botIds: [...this.botIds],
        configuredBotIds: [...this.configuredBotIds],
        seatByToken: [...this.seatByToken],
        baseNameBySeat: [...this.baseNameBySeat],
        profileTokenBySeat: [...this.profileTokenBySeat],
        hostKey: this.hostKey,
        hostKeyConsumed: this.hostKeyConsumed,
        pendingResponse: this.pendingResponse
          ? {
              ownerId: this.pendingResponse.ownerId,
              card: { ...this.pendingResponse.card },
              collectives: [...this.pendingResponse.collectives].map(([seatId, choice]) => [seatId, { ...choice }]),
              collectiveResolved: this.pendingResponse.collectiveResolved,
              responsePhaseAfterNoResponse: this.pendingResponse.responsePhaseAfterNoResponse,
            }
          : null,
        publicGeneralPool: cloneCards(this.publicGeneralPool),
        dealerCard: this.dealerCard ? { ...this.dealerCard } : null,
        dealerPickerId: this.dealerPickerId,
        nextRoundSetup: this.nextRoundSetup ? { ...this.nextRoundSetup } : null,
        awaitingDiscardOwnerId: this.awaitingDiscardOwnerId,
        pendingFishDeclarations: [...this.pendingFishDeclarations]
          .map(([seatId, cards]) => [seatId, cloneCards(cards)]),
        declareTimerTotalMs: this.declareTimerTotalMs,
        responseTimerTotalMs: this.responseTimerTotalMs,
        collectiveResponseEndsAt: this.collectiveResponseEndsAt,
        declareDecisionWindowId: this.declareDecisionWindowId,
        responseDecisionWindowId: this.responseDecisionWindowId,
        collectiveQueue: [...this.collectiveQueue],
        collectiveCursor: this.collectiveCursor,
        collectiveResponderId: this.collectiveResponderId,
        debugSeq: this.debugSeq,
        roundDealerId: this.roundDealerId,
        pendingPresentationEnd: this.pendingPresentationEnd,
        lastRoundResult: this.lastRoundResult
          ? JSON.parse(JSON.stringify(this.lastRoundResult)) as typeof this.lastRoundResult
          : null,
      },
    };
  }

  private restoreRecoveryPrivateState(snapshot: RoomRecoverySnapshot): void {
    const privateState = snapshot.privateState;
    this.gameSession.useRuleSet(privateState.ruleRef ?? ruleRefFromLegacyVersion(privateState.ruleVersion));
    this.tutorial = privateState.tutorial ? { ...privateState.tutorial, track: privateState.tutorial.track ?? "beginner" } : null;
    this.pendingPresentationEnd = privateState.pendingPresentationEnd ?? null;
    const cloneCards = (cards: Card[]) => cards.map((card) => ({ ...card }));
    this.roomIdleExpiresAt = privateState.roomIdleExpiresAt;
    if (this.state.roomMode === "friends") {
      for (const player of this.state.players.values()) player.occupancyId ||= randomUUID();
    }
    this.deck = cloneCards(privateState.deck);
    this.playerHands = new Map(
      privateState.playerHands.map(([seatId, cards]) => [seatId, cloneCards(cards)]),
    );
    this.playerOrder = [...privateState.playerOrder];
    this.configuredBotIds = new Set(privateState.configuredBotIds);
    this.botIds = new Set(privateState.botIds);
    this.seatBySession = new Map();
    this.seatByToken = new Map(privateState.seatByToken);
    this.baseNameBySeat = new Map(privateState.baseNameBySeat);
    this.seatRequests.clear();
    this.pendingNameBySession = new Map();
    this.pendingTokenBySession = new Map();
    this.pendingProfileTokenBySession = new Map();
    this.profileTokenBySeat = new Map(privateState.profileTokenBySeat);
    this.hostKey = privateState.hostKey;
    this.hostKeyConsumed = privateState.hostKeyConsumed;
    this.pendingResponse = privateState.pendingResponse
      ? {
          ownerId: privateState.pendingResponse.ownerId,
          card: { ...privateState.pendingResponse.card },
          collectives: new Map(
            privateState.pendingResponse.collectives.map(([seatId, choice]) => [seatId, { ...choice }]),
          ),
          collectiveResolved: privateState.pendingResponse.collectiveResolved,
          responsePhaseAfterNoResponse: privateState.pendingResponse.responsePhaseAfterNoResponse,
        }
      : null;
    this.publicGeneralPool = cloneCards(privateState.publicGeneralPool);
    this.dealerCard = privateState.dealerCard ? { ...privateState.dealerCard } : null;
    this.dealerPickerId = privateState.dealerPickerId;
    this.nextRoundSetup = privateState.nextRoundSetup ? { ...privateState.nextRoundSetup } : null;
    this.awaitingDiscardOwnerId = privateState.awaitingDiscardOwnerId;
    this.pendingFishDeclarations.clear();
    for (const [seatId, cards] of privateState.pendingFishDeclarations) {
      const cloned = cloneCards(cards);
      this.pendingFishDeclarations.set(seatId, cloned);
      const player = this.state.players.get(seatId);
      if (!player) continue;
      // 旧快照会把待亮鱼留在私有手牌中；恢复时必须归一化到分阶段模型，
      // 避免声明过程中部署导致同一张牌重复出现或提前暴露。
      const fishIds = new Set(cloned.map((card) => card.id));
      this.playerHands.set(
        seatId,
        (this.playerHands.get(seatId) ?? []).filter((card) => !fishIds.has(card.id)),
      );
      if (player.pendingFishGroupSizes.length === 0) {
        for (const size of buildFishGroupSizes(cloned)) player.pendingFishGroupSizes.push(size);
      }
      player.declarationStep = player.declaredReady ? "done" : "kong";
    }
    for (const seatId of this.playerOrder) {
      const player = this.state.players.get(seatId);
      if (player?.declaredReady) player.declarationStep = "done";
    }
    if (this.state.phase === "playing") {
      normalizeRecoveredMelds(this.state);
      this.updatePublicHandCounts();
    }
    this.declareTimerTotalMs = privateState.declareTimerTotalMs;
    this.responseTimerTotalMs = privateState.responseTimerTotalMs;
    this.collectiveResponseEndsAt = privateState.collectiveResponseEndsAt ??
      (this.state.responsePhase === "collective" ? Number(snapshot.state.responseEndsAt) || 0 : 0);
    this.declareDecisionWindowId = privateState.declareDecisionWindowId;
    this.responseDecisionWindowId = privateState.responseDecisionWindowId;
    this.collectiveQueue = [...privateState.collectiveQueue];
    this.collectiveCursor = privateState.collectiveCursor;
    this.collectiveResponderId = privateState.collectiveResponderId;
    if (this.state.roomMode === "practice" && this.state.responsePhase === "collective") {
      // Older practice and tutorial snapshots could carry a shared deadline.
      // Rebuild the poll from the saved choices under the self-paced rules.
      this.collectiveResponseEndsAt = 0;
      this.collectiveResponderId = null;
    }
    this.debugSeq = privateState.debugSeq;
    this.roundDealerId = privateState.roundDealerId;
    this.lastRoundResult = privateState.lastRoundResult
      ? JSON.parse(JSON.stringify(privateState.lastRoundResult)) as typeof this.lastRoundResult
      : null;

    // Socket sessions never survive a process restart. Keep configured bots as
    // bots, but give every human seat its normal reconnect grace before the
    // existing temporary-takeover mechanism is allowed to act.
    for (const [seatId, player] of this.state.players.entries()) {
      player.clientId = seatId;
      if (this.configuredBotIds.has(seatId) || player.isConfiguredBot) {
        player.connected = false;
        player.isBot = true;
        player.isConfiguredBot = true;
        this.configuredBotIds.add(seatId);
        this.botIds.add(seatId);
        continue;
      }
      player.connected = false;
      player.isBot = false;
      player.isConfiguredBot = false;
      player.name = this.baseNameBySeat.get(seatId) ?? player.name;
      if (player.isAutoPlay) {
        this.botIds.add(seatId);
      } else {
        this.botIds.delete(seatId);
      }
    }
  }

  private resumeRecoveredRoom(): void {
    const recoveredIdleExpiresAt = this.roomIdleExpiresAt;
    this.roomIdleTimer = null;
    this.scheduleRoomIdleIfEmpty(recoveredIdleExpiresAt > 0 ? recoveredIdleExpiresAt : undefined);
    if (!this.isMatchReplayLobby()) this.state.matchStartsAt = 0;
    this.state.declareEndsAt = 0;
    this.state.responseEndsAt = 0;

    for (const seatId of this.playerOrder) {
      const player = this.state.players.get(seatId);
      if (!player || player.isConfiguredBot) {
        continue;
      }
      if (this.state.phase === "waiting") {
        this.scheduleSeatRelease(seatId);
      } else if (!player.isAutoPlay) {
        this.scheduleTemporaryTakeover(seatId);
      }
    }

    if (this.state.phase === "waiting") {
      this.onMatchRosterChanged();
    } else if (this.state.phase === "ended" && this.state.matchReplayEndsAt > 0) {
      this.scheduleMatchReplay(this.state.matchReplayEndsAt);
    } else if (this.state.phase === "declaring") {
      this.startDeclaringPhase();
    } else if (this.state.phase === "playing") {
      if (this.state.responsePhase !== "collective") {
        this.responseTimerTotalMs = this.localTimeoutMs;
        this.responseDecisionWindowId += 1;
      }
      this.tickBots();
    }
  }

  // ===== 房间生命周期与消息入口 =====

  /**
   * 作用：处理 start_game 消息并校验开局条件。
   * 关键输入/输出：输入发起客户端；输出无返回值。
   * 副作用：可能补齐机器人并启动新局。
   */
  private handleStartGame(client: Client, waitingRevision?: number): void {
    const seatId = this.seatBySession.get(client.sessionId);
    if (seatId && this.state.phase === "waiting") {
      if (!this.state.hostPlayerId || !this.state.players.has(this.state.hostPlayerId)) {
        this.state.hostPlayerId = seatId;
      }
    }
    const decision = decideStartGame(
      seatId,
      this.state.phase,
      this.state.hostPlayerId,
      this.seatByToken.size,
      this.minPlayersToStart,
    );
    if (!decision.ok && decision.reason === "not_waiting") {
      client.send("join_error", { message: "当前不在等待阶段，无法开始。" });
      return;
    }
    if (!decision.ok && decision.reason === "not_host") {
      client.send("join_error", { message: "仅房主可开始游戏。" });
      return;
    }
    if (!decision.ok && decision.reason === "not_enough_players") {
      client.send("join_error", { message: `至少需要 ${this.minPlayersToStart} 名真人玩家。` });
      return;
    }
    if (!decision.ok) {
      return;
    }

    if (this.state.roomMode === "friends") {
      if ((this.pendingNameBySession.size || waitingRevision !== undefined)
          && waitingRevision !== this.state.stateRevision) {
        this.sendLobbyError(client, "waiting_changed", "等座或座位情况有变化，请重新确认开局。");
        return;
      }
      const problem = this.friendRoomStartProblem();
      if (problem) {
        this.sendLobbyError(client, "cannot_start", problem);
        return;
      }
    } else if (this.state.roomMode === "match") {
      if (this.hasDisconnectedMatchHuman()) {
        this.sendLobbyError(client, "waiting_reconnect", "有牌友正在重连，请稍等一下。");
        return;
      }
      this.clearMatchStartTimer();
      this.updateMatchOpen(false);
      this.ensureBotSeatsForStart();
    } else {
      this.ensureBotSeatsForStart();
    }
    this.removeUnseatedClientsForGameStart();
    this.bootstrapRound();
  }

  /**
   * 作用：处理 next_round 消息，仅 ended 阶段房主可触发。
   * 关键输入/输出：输入发起客户端；输出无返回值。
   * 副作用：可能补齐机器人并重启回合。
   */
  private handleNextRound(client: Client): void {
    if (this.state.roomMode === "match") {
      this.sendLobbyError(client, "individual_rematch", "快速配桌结束后，请选择“同桌继续”或“换桌重配”。");
      return;
    }
    const seatId = this.seatBySession.get(client.sessionId);
    if (!canStartNextRound(seatId, this.state.phase, this.state.hostPlayerId)) {
      return;
    }
    if (this.state.roomMode === "friends") {
      // A completed friend round already has four seats. An offline
      // player's computer covers the new hand until the player reconnects.
      for (const [playerId, player] of this.state.players) {
        if (!player.isConfiguredBot && !player.connected) {
          this.clearTakeoverTimer(playerId);
          player.isBot = true;
          this.botIds.add(playerId);
        }
      }
    } else {
      this.ensureBotSeatsForStart();
    }
    this.bootstrapRound();
  }

  private handleAcceptSettlement(client: Client, payload: { roundNumber?: unknown } | undefined): void {
    const seatId = this.seatBySession.get(client.sessionId);
    const player = seatId ? this.state.players.get(seatId) : undefined;
    if (this.state.phase !== "ended" || !this.lastRoundResult ||
        payload?.roundNumber !== this.state.completedRounds ||
        !player?.connected || player.isConfiguredBot || player.settlementAccepted) return;

    if (this.state.roomMode === "match") {
      const now = Date.now();
      if (this.state.matchReplayEndsAt <= now) return;
      this.scheduleMatchReplay(Math.min(this.state.matchReplayEndsAt, now + MATCH_REPLAY_GATHER_MS));
    } else if (this.state.roomMode !== "friends" || seatId === this.state.hostPlayerId) {
      return;
    }
    player.settlementAccepted = true;
    this.broadcastAvailableActions();
  }

  /**
   * 作用：处理 return_lobby 消息，回到等待大厅。
   * 关键输入/输出：输入发起客户端；输出无返回值。
   * 副作用：清理局内运行态并刷新大厅视图。
   */
  private handleReturnLobby(client: Client): void {
    if (this.state.roomMode === "match") {
      this.sendLobbyError(client, "individual_rematch", "快速配桌不让单个玩家带整桌返回，请重新配桌。");
      return;
    }
    const seatId = this.seatBySession.get(client.sessionId);
    if (!canReturnLobby(seatId, this.state.phase) || seatId !== this.state.hostPlayerId) {
      this.sendLobbyError(client, "not_host", "仅房主可让全桌返回大厅。");
      return;
    }
    this.backToLobby();
  }

  /**
   * 作用：由好友房房主在等待大厅解散整张桌，并阻止所有客户端重连。
   * 关键输入/输出：输入发起客户端；成功时向全部连接发送终止原因。
   * 副作用：清除房间 token，并用终止码关闭 Colyseus 房间。
   */
  private async handleDissolveRoom(client: Client): Promise<void> {
    const seatId = this.seatBySession.get(client.sessionId);
    if (this.state.roomMode !== "friends" || this.state.phase !== "waiting") {
      this.sendLobbyError(client, "cannot_dissolve", "只能在好友房等待大厅解散本桌。");
      return;
    }
    if (!seatId || seatId !== this.state.hostPlayerId) {
      this.sendLobbyError(client, "not_host", "仅房主可解散整张桌。");
      return;
    }

    const reason = "房主已解散本桌，大家已返回模式选择。";
    this.state.lastAction = `ROOM_DISSOLVED ${seatId}`;
    for (const target of this.clients) {
      target.send("room_dissolved", { reason });
    }
    this.seatByToken.clear();
    this.profileTokenBySeat.clear();
    this.pendingProfileTokenBySession.clear();
    await this.disconnect(4110);
  }

  /**
   * 作用：由好友房房主在首局开始前选择单局或本桌累计计分。
   * 关键输入/输出：输入模式；首局结束后保持锁定，避免中途改变榜单含义。
   * 副作用：更新公开房间状态并刷新等待大厅。
   */
  private handleSetScoringMode(client: Client, payload?: { mode?: unknown }): void {
    const seatId = this.seatBySession.get(client.sessionId);
    const mode = payload?.mode;
    if (this.state.roomMode !== "friends" || this.state.phase !== "waiting") {
      this.sendLobbyError(client, "cannot_set_scoring", "只有好友房等待阶段可以选择计分方式。");
      return;
    }
    if (!seatId || seatId !== this.state.hostPlayerId) {
      this.sendLobbyError(client, "not_host", "仅房主可选择计分方式。");
      return;
    }
    if (this.state.completedRounds > 0) {
      this.sendLobbyError(client, "scoring_locked", "本桌已经完成过牌局，计分方式要到解散后重新选择。");
      return;
    }
    if (mode !== "single" && mode !== "cumulative") {
      this.sendLobbyError(client, "invalid_scoring_mode", "计分方式无效。");
      return;
    }
    if (this.state.scoringMode === mode) {
      return;
    }
    this.state.scoringMode = mode;
    for (const player of this.state.players.values()) {
      player.cumulativeScore = 0;
      if (!player.isConfiguredBot && player.clientId !== this.state.hostPlayerId) {
        player.lobbyReady = false;
      }
    }
    this.state.lastAction = `SCORING_MODE ${mode}`;
    this.broadcastAvailableActions();
  }

  /**
   * 作用：记录好友房非房主真人在等待大厅的明确准备状态。
   * 关键输入/输出：输入布尔准备值；无返回值。
   * 副作用：更新公开座位状态并刷新大厅，供房主开局校验使用。
   */
  private handleSetLobbyReady(client: Client, payload?: { ready?: unknown }): void {
    const seatId = this.seatBySession.get(client.sessionId);
    const player = seatId ? this.state.players.get(seatId) : undefined;
    if (this.state.roomMode !== "friends" || this.state.phase !== "waiting") {
      this.sendLobbyError(client, "cannot_ready", "只有好友房等待阶段可以准备。");
      return;
    }
    if (!seatId || !player || player.isConfiguredBot || !player.connected) {
      this.sendLobbyError(client, "not_seated", "请先选择座位，再确认准备。");
      return;
    }
    if (seatId === this.state.hostPlayerId) {
      this.sendLobbyError(client, "host_does_not_ready", "房主点击开始就是最终确认，无需单独准备。");
      return;
    }
    if (typeof payload?.ready !== "boolean") {
      this.sendLobbyError(client, "invalid_ready", "准备状态无效，请重试。");
      return;
    }
    if (player.lobbyReady === payload.ready) {
      return;
    }
    player.lobbyReady = payload.ready;
    this.state.lastAction = `LOBBY_READY ${seatId} ${payload.ready ? "ON" : "OFF"}`;
    this.broadcastAvailableActions();
  }

  private seatIdForIndex(seatIndex: number): string {
    return `seat_${seatIndex}`;
  }

  private seatIndexFromId(seatId: string): number {
    const match = /^seat_([0-3])$/.exec(seatId);
    return match ? Number(match[1]) : -1;
  }

  private normalizeSeatIndex(value: unknown): number | null {
    const seatIndex = Number(value);
    return Number.isInteger(seatIndex) && seatIndex >= 0 && seatIndex < this.targetSeats ? seatIndex : null;
  }

  private normalizeBotStrength(value: unknown): number {
    const strength = Number(value);
    return Math.round(Math.max(0, Math.min(100, Number.isFinite(strength) ? strength : 50)));
  }

  private sortPlayerOrder(): void {
    this.playerOrder.sort((a, b) => this.seatIndexFromId(a) - this.seatIndexFromId(b));
  }

  private findFirstEmptySeatIndex(): number {
    for (let seatIndex = 0; seatIndex < this.targetSeats; seatIndex += 1) {
      if (!this.state.players.has(this.seatIdForIndex(seatIndex))) {
        return seatIndex;
      }
    }
    return -1;
  }

  private sendLobbyError(client: Client, code: string, message: string): void {
    client.send("lobby_error", { code, message });
  }

  private isHostClient(client: Client): boolean {
    return this.seatBySession.get(client.sessionId) === this.state.hostPlayerId;
  }

  private isFriendLobby(): boolean {
    return this.state.roomMode === "friends" && this.state.phase === "waiting";
  }

  private matchingLobbyBot(seatIndex: number, occupancyId: string): PlayerState | undefined {
    if (!occupancyId || !Number.isInteger(seatIndex) || this.normalizeSeatIndex(seatIndex) === null) return;
    const id = this.seatIdForIndex(seatIndex);
    const bot = this.state.players.get(id);
    if (id !== this.state.hostPlayerId && bot?.isConfiguredBot && bot.isBot && !bot.connected
        && this.configuredBotIds.has(id) && bot.occupancyId === occupancyId) return bot;
  }

  private sendSeatInbox(client: Client): void {
    if (!this.isFriendLobby()) return;
    const host = this.isHostClient(client);
    if (!host && !this.pendingNameBySession.has(client.sessionId)) return;
    const own = this.seatRequests.get(client.sessionId);
    const inbox: FriendSeatInbox = {
      revision: this.state.stateRevision,
      waiting: host ? this.pendingNameBySession.size : 0,
      requests: host ? [...this.seatRequests.values()] : own ? [own] : [],
    };
    client.send("friend_seats", inbox);
  }

  private handleFriendSeat(client: Client, command: FriendSeatCommand): void {
    const stale = () => this.sendLobbyError(client, "seat_request_changed", "申请或座位已变化，请核对后重试。");
    if (!this.isFriendLobby() || !command) return stale();
    const session = client.sessionId;
    if (command.action === "request") {
      const name = this.pendingNameBySession.get(session);
      if (!name || this.findFirstEmptySeatIndex() >= 0 || this.seatBySession.has(session) || this.seatRequests.has(session)
          || !this.matchingLobbyBot(command.seatIndex, command.occupancyId)) return stale();
      this.seatRequests.set(session, {
        id: randomUUID(), name, seatIndex: command.seatIndex, occupancyId: command.occupancyId,
      });
    } else if (command.action === "cancel") {
      const own = this.seatRequests.get(session);
      if (!own || own.id !== command.id) return stale();
      this.seatRequests.delete(session);
    } else {
      if (!this.isHostClient(client) || command.revision !== this.state.stateRevision) return stale();
      const entry = [...this.seatRequests].find(([, request]) => request.id === command.id);
      if (!entry) return stale();
      const [guestId, request] = entry;
      const guest = this.clients.find(candidate => candidate.sessionId === guestId);
      const token = this.pendingTokenBySession.get(guestId);
      if (!guest || !token || !this.pendingNameBySession.has(guestId) || this.seatBySession.has(guestId)
          || this.seatByToken.has(token) || !this.matchingLobbyBot(request.seatIndex, request.occupancyId)) return stale();
      if (command.action === "approve") {
        // Replace in one synchronous claim. Never expose a vacant seat between two messages.
        this.claimSeatForClient(guest, request.seatIndex, token, request.occupancyId);
        return;
      }
      if (command.action !== "decline") return stale();
      this.seatRequests.delete(guestId);
      this.broadcastAvailableActions();
      this.sendLobbyError(guest, "seat_declined", "房主暂未同意，请选择其他座位或等待。");
      return;
    }
    this.broadcastAvailableActions();
  }

  private handleClaimSeat(client: Client, payload: { seatIndex?: number }): void {
    if (this.state.roomMode === "match") {
      this.sendLobbyError(client, "fixed_match_seat", "快速配桌会按加入顺序安排座位，无需手动选座。");
      return;
    }
    if (this.state.phase !== "waiting") {
      this.sendLobbyError(client, "not_waiting", "游戏已经开始，无法再选择座位。");
      return;
    }
    const seatIndex = this.normalizeSeatIndex(payload?.seatIndex);
    if (seatIndex === null) {
      this.sendLobbyError(client, "invalid_seat", "座位编号无效。");
      return;
    }
    const currentSeatId = this.seatBySession.get(client.sessionId);
    const token = currentSeatId
      ? this.findTokenBySeatId(currentSeatId)
      : this.pendingTokenBySession.get(client.sessionId) || generateRoomToken();
    this.claimSeatForClient(client, seatIndex, token);
  }

  private claimSeatForClient(client: Client, seatIndex: number, token: string, replaceBot?: string): boolean {
    const targetSeatId = this.seatIdForIndex(seatIndex);
    const currentSeatId = this.seatBySession.get(client.sessionId);
    const profileToken = this.pendingProfileTokenBySession.get(client.sessionId)
      || (currentSeatId ? this.profileTokenBySeat.get(currentSeatId) : "")
      || "";
    const movingHost = Boolean(currentSeatId && currentSeatId === this.state.hostPlayerId);
    const replaced = replaceBot && !currentSeatId && this.isFriendLobby()
      ? this.matchingLobbyBot(seatIndex, replaceBot) : undefined;
    if ((replaceBot && !replaced) || (!replaced && this.state.players.has(targetSeatId) && currentSeatId !== targetSeatId)) {
      this.sendLobbyError(client, "seat_occupied", "该座位刚刚已被占用，请选择其他空位。");
      return false;
    }

    const requestedName = this.pendingNameBySession.get(client.sessionId) || "玩家";
    let player = currentSeatId ? this.state.players.get(currentSeatId) : undefined;
    if (currentSeatId && currentSeatId !== targetSeatId && player) {
      const hand = this.playerHands.get(currentSeatId) ?? [];
      const baseName = this.baseNameBySeat.get(currentSeatId) ?? player.name;
      this.state.players.delete(currentSeatId);
      this.playerHands.delete(currentSeatId);
      this.baseNameBySeat.delete(currentSeatId);
      this.profileTokenBySeat.delete(currentSeatId);
      this.playerOrder = this.playerOrder.filter((id) => id !== currentSeatId);
      player.clientId = targetSeatId;
      player.seatIndex = seatIndex;
      player.occupancyId = randomUUID();
      this.state.players.set(targetSeatId, player);
      this.playerHands.set(targetSeatId, hand);
      this.baseNameBySeat.set(targetSeatId, baseName);
      for (const [mappedToken, mappedSeatId] of this.seatByToken.entries()) {
        if (mappedSeatId === currentSeatId) {
          this.seatByToken.set(mappedToken, targetSeatId);
        }
      }
    } else if (!player) {
      const name = makeUniqueHumanName(
        requestedName,
        [...this.state.players.entries()]
          .filter(([seatId]) => seatId !== targetSeatId)
          .map(([, existingPlayer]) => existingPlayer.name),
      );
      player = new PlayerState();
      if (replaced) player.cumulativeScore = replaced.cumulativeScore;
      player.clientId = targetSeatId;
      player.seatIndex = seatIndex;
      player.name = name;
      player.isBot = false;
      player.isAutoPlay = false;
      player.isConfiguredBot = false;
      player.botStrength = 50;
      player.connected = true;
      this.state.players.set(targetSeatId, player);
      this.playerHands.set(targetSeatId, []);
      this.baseNameBySeat.set(targetSeatId, name);
    }

    if (!player.occupancyId) player.occupancyId = randomUUID();
    player.name = this.baseNameBySeat.get(targetSeatId) || requestedName;
    if (currentSeatId !== targetSeatId) {
      player.lobbyReady = false;
    }
    player.connected = true;
    player.isBot = false;
    player.isAutoPlay = false;
    player.isConfiguredBot = false;
    this.botIds.delete(targetSeatId);
    this.configuredBotIds.delete(targetSeatId);
    this.seatBySession.set(client.sessionId, targetSeatId);
    this.seatByToken.set(token, targetSeatId);
    if (!this.playerOrder.includes(targetSeatId)) {
      this.playerOrder.push(targetSeatId);
    }
    this.sortPlayerOrder();
    this.pendingNameBySession.delete(client.sessionId);
    this.pendingTokenBySession.delete(client.sessionId);
    this.pendingProfileTokenBySession.delete(client.sessionId);
    this.bindGuestProfile(targetSeatId, profileToken, requestedName);
    if (!currentSeatId) emitProductEvent({ name: "join_success", id: `${this.roomId}_${client.sessionId}`, mode: this.tutorial ? "tutorial" : this.state.roomMode, humans: this.analyticsHumanCount() }, profileToken);
    if (!currentSeatId && this.state.roomMode === "friends" && this.analyticsVisits.has(client.sessionId)) {
      emitProductEvent({ name: "invite_join_success", id: this.analyticsVisits.get(client.sessionId)!, visitId: this.analyticsVisits.get(client.sessionId), mode: "friends", humans: this.analyticsHumanCount() }, profileToken);
    }
    this.clearSeatReleaseTimer(targetSeatId);
    if (movingHost || !this.state.hostPlayerId) {
      this.state.hostPlayerId = targetSeatId;
    }
    this.state.lastAction = `LOBBY ${this.playerOrder.length}/${this.targetSeats}`;
    this.sendSessionToken(client, targetSeatId, token, false);
    this.broadcastAvailableActions();
    return true;
  }

  private handleAddBot(client: Client, payload: { seatIndex?: number; strength?: number }): void {
    if (this.state.phase !== "waiting" || this.state.roomMode !== "friends") {
      this.sendLobbyError(client, "not_friend_waiting", "只有好友房等待阶段可以添加机器人。");
      return;
    }
    if (!this.isHostClient(client)) {
      this.sendLobbyError(client, "not_host", "仅房主可添加机器人。");
      return;
    }
    const seatIndex = this.normalizeSeatIndex(payload?.seatIndex);
    if (seatIndex === null) {
      this.sendLobbyError(client, "invalid_seat", "座位编号无效。");
      return;
    }
    const seatId = this.seatIdForIndex(seatIndex);
    if (this.state.players.has(seatId)) {
      this.sendLobbyError(client, "seat_occupied", "该座位已被占用。");
      return;
    }
    const bot = new PlayerState();
    bot.clientId = seatId;
    bot.seatIndex = seatIndex;
    bot.name = chooseBotDisplayName([...this.state.players.values()].map((player) => player.name));
    bot.isBot = true;
    bot.isConfiguredBot = true;
    bot.botStrength = this.normalizeBotStrength(payload?.strength);
    bot.occupancyId = randomUUID();
    bot.connected = false;
    this.state.players.set(seatId, bot);
    this.playerHands.set(seatId, []);
    this.playerOrder.push(seatId);
    this.sortPlayerOrder();
    this.botIds.add(seatId);
    this.configuredBotIds.add(seatId);
    this.state.lastAction = `BOT_ADD ${seatId}`;
    this.broadcastAvailableActions();
  }

  /**
   * 作用：让好友房房主用标准难度机器人一次补齐所有空座。
   * 关键输入/输出：输入发起客户端；成功时创建零到多个配置机器人。
   * 副作用：批量更新玩家、手牌和机器人索引，并只广播一次大厅状态。
   */
  private handleFillBots(client: Client): void {
    if (this.state.phase !== "waiting" || this.state.roomMode !== "friends") {
      this.sendLobbyError(client, "not_friend_waiting", "只有好友房等待阶段可以补齐电脑。");
      return;
    }
    if (!this.isHostClient(client)) {
      this.sendLobbyError(client, "not_host", "仅房主可补齐电脑。");
      return;
    }

    const emptySeatIndexes = Array.from({ length: this.targetSeats }, (_, seatIndex) => seatIndex)
      .filter((seatIndex) => !this.state.players.has(this.seatIdForIndex(seatIndex)));
    if (emptySeatIndexes.length === 0) {
      this.sendLobbyError(client, "room_full", "四个座位已经坐满，无需补齐电脑。");
      return;
    }

    const plannedBots: Array<{ seatId: string; bot: PlayerState }> = [];
    const plannedNames = [...this.state.players.values()].map((player) => player.name);
    for (const seatIndex of emptySeatIndexes) {
      const seatId = this.seatIdForIndex(seatIndex);
      const bot = new PlayerState();
      bot.clientId = seatId;
      bot.seatIndex = seatIndex;
      bot.name = chooseBotDisplayName(plannedNames);
      bot.isBot = true;
      bot.isConfiguredBot = true;
      bot.botStrength = 50;
      bot.occupancyId = randomUUID();
      bot.connected = false;
      plannedBots.push({ seatId, bot });
      plannedNames.push(bot.name);
    }

    for (const { seatId, bot } of plannedBots) {
      this.state.players.set(seatId, bot);
      this.playerHands.set(seatId, []);
      this.playerOrder.push(seatId);
      this.botIds.add(seatId);
      this.configuredBotIds.add(seatId);
    }

    this.sortPlayerOrder();
    this.state.lastAction = `BOT_FILL ${emptySeatIndexes.length}`;
    this.broadcastAvailableActions();
  }

  private handleUpdateBot(client: Client, payload: { seatIndex?: number; strength?: number }): void {
    if (this.state.phase !== "waiting" || this.state.roomMode !== "friends") {
      this.sendLobbyError(client, "not_friend_waiting", "只有好友房等待阶段可以调整机器人。");
      return;
    }
    if (!this.isHostClient(client)) {
      this.sendLobbyError(client, "not_host", "仅房主可调整机器人。");
      return;
    }
    const seatIndex = this.normalizeSeatIndex(payload?.seatIndex);
    const seatId = seatIndex === null ? "" : this.seatIdForIndex(seatIndex);
    const player = seatId ? this.state.players.get(seatId) : undefined;
    if (!player || !player.isConfiguredBot) {
      this.sendLobbyError(client, "not_configured_bot", "该座位不是可配置机器人。");
      return;
    }
    player.botStrength = this.normalizeBotStrength(payload?.strength);
    this.state.lastAction = `BOT_LEVEL ${seatId}`;
    this.broadcastAvailableActions();
  }

  private handleRemoveSeat(client: Client, payload: { seatIndex?: number; occupancyId?: string }): void {
    if (this.state.phase !== "waiting" || this.state.roomMode !== "friends") {
      this.sendLobbyError(client, "not_friend_waiting", "只有好友房等待阶段可以移除座位成员。");
      return;
    }
    if (!this.isHostClient(client)) {
      this.sendLobbyError(client, "not_host", "仅房主可移除座位成员。");
      return;
    }
    const seatIndex = this.normalizeSeatIndex(payload?.seatIndex);
    const seatId = seatIndex === null ? "" : this.seatIdForIndex(seatIndex);
    const player = seatId ? this.state.players.get(seatId) : undefined;
    if (!player) {
      this.sendLobbyError(client, "empty_seat", "该座位当前为空。");
      return;
    }
    if (seatId === this.state.hostPlayerId) {
      this.sendLobbyError(client, "cannot_remove_host", "不能移除当前房主。");
      return;
    }
    const occupancyId = payload?.occupancyId;
    if (occupancyId ? occupancyId !== player.occupancyId : !player.isConfiguredBot) {
      this.sendLobbyError(client, "seat_occupant_changed", "请核对当前座位上的牌友，重新确认移出。");
      return;
    }
    this.removeSeat(seatId, true);
    this.state.lastAction = `SEAT_REMOVE ${seatId}`;
    this.broadcastAvailableActions();
  }

  private removeSeat(seatId: string, notifyClient: boolean): void {
    if (this.isMatchReplayLobby()) {
      if (this.lastRoundResult?.winnerId === seatId) this.lastRoundResult = null;
      if (this.nextRoundSetup?.mode === "fixed" && this.nextRoundSetup.dealerId === seatId) this.nextRoundSetup = null;
    }
    this.clearSeatReleaseTimer(seatId);
    this.clearTakeoverTimer(seatId);
    const sessionIds = [...this.seatBySession.entries()]
      .filter(([, mappedSeat]) => mappedSeat === seatId)
      .map(([sessionId]) => sessionId);
    for (const sessionId of sessionIds) {
      this.seatBySession.delete(sessionId);
      const target = this.clients.find((item) => item.sessionId === sessionId);
      if (notifyClient && target) {
        target.send("removed_from_room", { reason: "你已被房主移出房间。" });
        target.leave(4104);
      }
    }
    for (const [token, mappedSeat] of [...this.seatByToken.entries()]) {
      if (mappedSeat === seatId) {
        this.seatByToken.delete(token);
      }
    }
    this.state.players.delete(seatId);
    this.playerHands.delete(seatId);
    this.baseNameBySeat.delete(seatId);
    this.profileTokenBySeat.delete(seatId);
    this.botIds.delete(seatId);
    this.configuredBotIds.delete(seatId);
    this.playerOrder = this.playerOrder.filter((id) => id !== seatId);
  }

  private clearSeatReleaseTimer(seatId: string): void {
    const timer = this.seatDisconnectTimers.get(seatId);
    if (timer) {
      clearTimeout(timer);
      this.seatDisconnectTimers.delete(seatId);
    }
  }

  private scheduleSeatRelease(seatId: string): void {
    this.clearSeatReleaseTimer(seatId);
    const timer = setTimeout(() => {
      this.seatDisconnectTimers.delete(seatId);
      const player = this.state.players.get(seatId);
      if (this.state.phase !== "waiting" || !player || player.connected || player.isConfiguredBot) {
        return;
      }
      this.removeSeat(seatId, false);
      if (this.state.hostPlayerId === seatId) {
        this.transferHostToLowestOnlineHuman();
      }
      this.state.lastAction = `SEAT_EXPIRED ${seatId}`;
      this.broadcastAvailableActions();
      this.onMatchRosterChanged();
    }, this.lobbySeatHoldMs);
    this.seatDisconnectTimers.set(seatId, timer);
  }

  private clearTakeoverTimer(seatId: string): void {
    const timer = this.takeoverTimers.get(seatId);
    if (timer) {
      clearTimeout(timer);
      this.takeoverTimers.delete(seatId);
    }
  }

  private clearAllTakeoverTimers(): void {
    for (const timer of this.takeoverTimers.values()) {
      clearTimeout(timer);
    }
    this.takeoverTimers.clear();
  }

  private scheduleTemporaryTakeover(seatId: string): void {
    this.clearTakeoverTimer(seatId);
    if (this.tutorial?.seatId === seatId) return;
    if (this.reconnectGraceMs === 0) {
      this.activateTemporaryTakeover(seatId);
      return;
    }
    this.takeoverTimers.set(seatId, setTimeout(() => {
      this.takeoverTimers.delete(seatId);
      this.activateTemporaryTakeover(seatId);
    }, this.reconnectGraceMs));
  }

  private activateTemporaryTakeover(seatId: string): void {
    this.clearTakeoverTimer(seatId);
    if (this.tutorial?.seatId === seatId) return;
    const player = this.state.players.get(seatId);
    if (!player || player.connected || player.isConfiguredBot) {
      return;
    }
    if (this.state.phase === "waiting") {
      player.isBot = false;
      this.botIds.delete(seatId);
      this.scheduleSeatRelease(seatId);
      this.broadcastAvailableActions();
      return;
    }
    player.isBot = true;
    player.botStrength = 50;
    this.botIds.add(seatId);
    if (this.state.hostPlayerId === seatId) {
      this.transferHostToLowestOnlineHuman();
    }
    // Keep the ceremony's deadline and public cue. startDeclaringPhase will
    // submit for this seat only if it is still under bot control then.
    if (this.state.phase === "declaring" && this.declareIntroTimer) {
      this.broadcastAvailableActions();
      return;
    }
    this.state.lastAction = `TAKEOVER ${seatId}`;
    if (this.state.phase === "declaring" && !player.declaredReady) {
      this.submitDefaultDeclaration(seatId, true);
      return;
    }
    if (this.state.phase === "playing" || this.state.phase === "declaring") {
      this.tickBots();
    } else {
      this.broadcastAvailableActions();
    }
  }

  private transferHostToLowestOnlineHuman(): void {
    const nextHost = this.playerOrder.find((seatId) => {
      const player = this.state.players.get(seatId);
      return Boolean(player && !player.isConfiguredBot && player.connected);
    });
    this.state.hostPlayerId = nextHost ?? "";
  }

  private friendRoomStartProblem(): string {
    if (this.playerOrder.length !== this.targetSeats) {
      return "四个座位尚未坐满。";
    }
    const hasEmpty = Array.from({ length: this.targetSeats }, (_, index) => this.seatIdForIndex(index)).some(
      (seatId) => !this.state.players.has(seatId),
    );
    if (hasEmpty) {
      return "四个座位尚未坐满。";
    }
    const hasOfflineHuman = this.playerOrder.some((seatId) => {
      const player = this.state.players.get(seatId);
      return Boolean(player && !player.isConfiguredBot && !player.connected);
    });
    if (hasOfflineHuman) {
      return "仍有真人玩家离线，请等待其重连或由房主移除。";
    }
    const unreadyHumanCount = this.playerOrder.filter((seatId) => {
      const player = this.state.players.get(seatId);
      return Boolean(
        player &&
          seatId !== this.state.hostPlayerId &&
          !player.isConfiguredBot &&
          !player.lobbyReady,
      );
    }).length;
    return unreadyHumanCount > 0 ? `还有 ${unreadyHumanCount} 位牌友未准备。` : "";
  }

  private removeUnseatedClientsForGameStart(): void {
    this.seatRequests.clear();
    for (const client of this.clients) {
      if (this.seatBySession.has(client.sessionId)) {
        continue;
      }
      this.pendingNameBySession.delete(client.sessionId);
      this.pendingTokenBySession.delete(client.sessionId);
      this.pendingProfileTokenBySession.delete(client.sessionId);
      client.send("lobby_error", { code: "game_started", message: "牌局已经开始，本局不开放旁观。" });
      client.leave(4105);
    }
  }

  private clearRoomIdleTimer(): void {
    if (this.roomIdleTimer) {
      clearTimeout(this.roomIdleTimer);
      this.roomIdleTimer = null;
    }
    this.roomIdleExpiresAt = 0;
  }

  private scheduleRoomIdleIfEmpty(expiresAtOverride?: number): void {
    if (this.seatBySession.size > 0 || this.pendingNameBySession.size > 0 || this.roomIdleTimer) {
      return;
    }
    const now = Date.now();
    const defaultTimeoutMs = this.state.phase === "waiting" ? this.waitingRoomIdleMs : this.activeRoomIdleMs;
    this.roomIdleExpiresAt = expiresAtOverride ?? now + defaultTimeoutMs;
    const timeoutMs = Math.max(1, this.roomIdleExpiresAt - now);
    this.roomIdleTimer = setTimeout(() => {
      this.roomIdleTimer = null;
      this.roomIdleExpiresAt = 0;
      if (this.seatBySession.size === 0 && this.pendingNameBySession.size === 0) {
        void this.disconnect(4000);
      }
    }, timeoutMs);
    scheduleRoomSnapshot(this.exportRecoverySnapshot(now));
  }

  private connectedMatchHumanCount(): number {
    return [...this.state.players.values()].filter(
      (player) => !player.isConfiguredBot && player.connected,
    ).length;
  }

  private hasDisconnectedMatchHuman(): boolean {
    return [...this.state.players.values()].some(
      (player) => !player.isConfiguredBot && !player.connected,
    );
  }

  private isMatchReplayLobby(): boolean {
    return this.state.roomMode === "match" && this.state.phase === "waiting" && this.state.completedRounds > 0;
  }

  private clearMatchReplayTimer(): void {
    if (this.matchReplayTimer) clearTimeout(this.matchReplayTimer);
    this.matchReplayTimer = null;
  }

  private scheduleMatchReplay(deadline: number): void {
    this.clearMatchReplayTimer();
    this.state.matchReplayEndsAt = deadline;
    this.matchReplayTimer = setTimeout(() => this.finishMatchReplayChoice(), Math.max(0, deadline - Date.now()));
  }

  private finishMatchReplayChoice(): void {
    this.clearMatchReplayTimer();
    this.state.matchReplayEndsAt = 0;
    if (this.state.roomMode !== "match" || this.state.phase !== "ended") return;
    const retainedSeatIds = new Set(
      [...this.state.players.values()]
        .filter((player) => !player.isConfiguredBot && player.connected && player.settlementAccepted)
        .map((player) => player.clientId),
    );
    if (!retainedSeatIds.size) {
      this.broadcastAvailableActions();
      return;
    }
    for (const client of this.clients.slice()) {
      const seatId = this.seatBySession.get(client.sessionId);
      if (seatId && !retainedSeatIds.has(seatId)) {
        client.send("match_settlement_closed");
        client.leave(MATCH_REPLAY_CLOSED);
      }
    }
    for (const seatId of this.playerOrder) {
      if (!retainedSeatIds.has(seatId)) this.removeSeat(seatId, false);
    }
    if (!retainedSeatIds.has(this.state.hostPlayerId)) this.transferHostToLowestOnlineHuman();
    // A continuing small-hu winner keeps the deal. If that player leaves,
    // an incoming occupant of the same seat must not inherit the win.
    if (this.lastRoundResult?.winnerId && !retainedSeatIds.has(this.lastRoundResult.winnerId)) this.lastRoundResult = null;
    if (this.nextRoundSetup?.mode === "fixed" && !retainedSeatIds.has(this.nextRoundSetup.dealerId)) this.nextRoundSetup = null;
    this.backToLobby();
    this.onMatchRosterChanged();
  }

  private updateMatchOpen(matchOpen: boolean): void {
    void this.setMetadata({
      phase: this.state.phase,
      roomMode: "match",
      matchOpen,
      freshMatch: this.state.completedRounds === 0,
      hostPlayerId: this.state.hostPlayerId,
      occupiedSeats: this.playerOrder.length,
    });
  }

  private clearMatchStartTimer(): void {
    if (this.matchStartTimer) {
      clearTimeout(this.matchStartTimer);
      this.matchStartTimer = null;
    }
    this.state.matchStartsAt = 0;
  }

  private scheduleMatchStart(delayMs: number): void {
    const requestedDeadline = Date.now() + delayMs;
    const deadline = this.state.matchStartsAt > 0
      ? Math.min(this.state.matchStartsAt, requestedDeadline)
      : requestedDeadline;
    if (this.matchStartTimer) {
      clearTimeout(this.matchStartTimer);
    }
    this.state.matchStartsAt = deadline;
    this.matchStartTimer = setTimeout(() => {
      this.matchStartTimer = null;
      this.attemptMatchStart();
    }, Math.max(0, deadline - Date.now()));
  }

  /**
   * Quick-match seats are fixed and the first player starts a short shared
   * countdown. More arrivals never restart that wait; a full human table only
   * shortens it so everyone can see the final roster before play begins.
   */
  private onMatchRosterChanged(): void {
    if (this.state.roomMode !== "match" || this.state.phase !== "waiting") {
      return;
    }
    // A disconnected client no longer counts toward Colyseus maxClients, but
    // its fixed seat is still reserved. Stop advertising a table whose four
    // state seats are occupied, otherwise a fifth player can be matched here
    // only to be rejected by onJoin.
    const connectedHumans = this.connectedMatchHumanCount();
    const hasDisconnectedHuman = this.hasDisconnectedMatchHuman();
    this.updateMatchOpen(
      this.state.players.size < this.targetSeats && !hasDisconnectedHuman,
    );
    if (connectedHumans === 0 && !hasDisconnectedHuman) {
      this.clearMatchStartTimer();
      return;
    }
    // A refresh must not restart the visible countdown. Keep its authoritative
    // deadline while a reserved seat is offline; when that seat reconnects (or
    // expires), the same deadline is resumed and an elapsed one starts at once.
    const replayLobby = this.isMatchReplayLobby();
    if (hasDisconnectedHuman && !replayLobby) {
      return;
    }
    const roomIsFull = this.state.players.size >= this.targetSeats;
    this.scheduleMatchStart(roomIsFull && !hasDisconnectedHuman ? this.matchFullStartMs
      : replayLobby ? MATCH_REPLAY_FILL_MS : this.matchWaitMs);
    // Pair the absolute deadline with a fresh server clock sample. Client
    // device clocks are not guaranteed to match the host that runs this room.
    this.broadcastAvailableActions();
  }

  private attemptMatchStart(): void {
    if (this.isMatchReplayLobby()) {
      // The short replay fill deadline also releases disconnected reserves, so
      // one player closing the page cannot make the others wait a minute.
      for (const seatId of this.playerOrder) {
        const player = this.state.players.get(seatId);
        if (player && !player.isConfiguredBot && !player.connected) this.removeSeat(seatId, false);
      }
      if (!this.state.players.get(this.state.hostPlayerId)?.connected) this.transferHostToLowestOnlineHuman();
      if (this.connectedMatchHumanCount() === 0) this.clearMatchStartTimer();
    }
    if (
      this.state.roomMode !== "match" ||
      this.state.phase !== "waiting" ||
      this.connectedMatchHumanCount() === 0 ||
      this.hasDisconnectedMatchHuman()
    ) {
      if (this.state.roomMode === "match" && this.state.phase === "waiting") {
        this.updateMatchOpen(
          this.state.players.size < this.targetSeats && !this.hasDisconnectedMatchHuman(),
        );
      }
      return;
    }
    this.clearMatchStartTimer();
    this.updateMatchOpen(false);
    this.ensureBotSeatsForStart();
    this.removeUnseatedClientsForGameStart();
    this.bootstrapRound();
  }

  /**
   * 作用：重连回收座位，踢掉旧会话并恢复真人控制。
   * 关键输入/输出：输入客户端、seat/token/name；输出无返回值。
   * 副作用：更新在线态、会话映射并触发动作刷新。
   */
  private reclaimSeat(
    client: Client,
    seatId: string,
    token: string,
    rawName: string,
    profileToken = "",
  ): void {
    this.clearSeatReleaseTimer(seatId);
    this.clearTakeoverTimer(seatId);
    for (const [sessionId, mappedSeat] of this.seatBySession.entries()) {
      if (mappedSeat !== seatId || sessionId === client.sessionId) {
        continue;
      }
      this.seatBySession.delete(sessionId);
      const oldClient = this.clients.find((c) => c.sessionId === sessionId);
      oldClient?.send("session_replaced", {
        message: "这个座位已在其他窗口恢复。本页面已停止重连，避免重复抢占座位。",
      });
      oldClient?.leave(4102, "seat replaced by another session");
    }

    const ok = reclaimSeatStateFlow(
      {
        state: this.state,
        baseNameBySeat: this.baseNameBySeat,
        botIds: this.botIds,
        seatBySession: this.seatBySession,
        seatByToken: this.seatByToken,
      },
      client.sessionId,
      seatId,
      token,
      rawName,
    );
    if (!ok) {
      client.send("join_error", { message: "重连失败：座位不存在。" });
      client.leave(4103);
      return;
    }

    const player = this.state.players.get(seatId);
    if (player) {
      player.seatIndex = this.seatIndexFromId(seatId);
      player.isConfiguredBot = false;
      player.botStrength = 50;
    }
    this.pendingNameBySession.delete(client.sessionId);
    this.pendingProfileTokenBySession.delete(client.sessionId);
    this.bindGuestProfile(seatId, profileToken || this.profileTokenBySeat.get(seatId) || "", rawName);
    const analyticsVisit = this.analyticsVisits.get(client.sessionId);
    if (analyticsVisit && this.state.roomMode === "friends") emitProductEvent({ name: "invite_join_success", id: analyticsVisit, visitId: analyticsVisit, mode: "friends", humans: this.analyticsHumanCount() }, this.profileTokenBySeat.get(seatId) ?? "");
    if (!this.state.hostPlayerId) {
      this.state.hostPlayerId = seatId;
    }

    this.restorePracticeUntimedDecision(seatId);
    this.sendSessionToken(client, seatId, token, true);
    this.syncAllPrivateHands();
    this.broadcastAvailableActions();
    this.onMatchRosterChanged();
    this.tickBots();
  }

  /**
   * A recovered practice room initially treats its human as disconnected, so
   * the decision receives a finite takeover timer. Once the original player
   * reclaims the seat, restore practice mode's normal untimed decision before
   * sending the refreshed action panel.
   */
  private restorePracticeUntimedDecision(seatId: string): void {
    if (!this.isPracticeDecisionUntimed(seatId)) {
      return;
    }
    if (this.state.phase === "declaring") {
      this.clearDeclareTimer();
      this.declareTimerTotalMs = 0;
      this.state.declareEndsAt = 0;
      this.declareDecisionWindowId += 1;
      return;
    }
    if (this.state.phase === "playing") {
      this.clearCollectiveTimer();
      this.responseTimerTotalMs = 0;
      this.state.responseEndsAt = 0;
      this.responseDecisionWindowId += 1;
    }
  }

  /**
   * 作用：给客户端下发当前会话 token 与座位信息。
   * 关键输入/输出：输入客户端、seat、token、reclaimed；输出无返回值。
   * 副作用：发送 `session_token` 消息。
   */
  private sendSessionToken(client: Client, seatId: string, token: string, reclaimed: boolean): void {
    client.send("session_token", {
      playerToken: token,
      seatId,
      hostPlayerId: this.state.hostPlayerId,
      roomId: this.roomId,
      seatIndex: this.seatIndexFromId(seatId),
      reclaimed,
    });
  }

  private rememberPendingProfile(sessionId: string, token: string): void {
    if (token) {
      this.pendingProfileTokenBySession.set(sessionId, token);
    } else {
      this.pendingProfileTokenBySession.delete(sessionId);
    }
  }

  private bindGuestProfile(seatId: string, token: string, nickname: string): void {
    const normalized = normalizeGuestProfileToken(token);
    if (!normalized) {
      return;
    }
    this.profileTokenBySeat.set(seatId, normalized);
    void touchGuestProfile(normalized, nickname);
  }

  private findTokenBySeatId(seatId: string): string {
    for (const [token, mappedSeatId] of this.seatByToken.entries()) {
      if (mappedSeatId === seatId) {
        return token;
      }
    }
    return "";
  }

  /**
   * 作用：确保开局前座位数补齐到目标人数。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：可能新增 BOT 玩家并写入 botIds。
   */
  private ensureBotSeatsForStart(): void {
    for (let seatIndex = 0; seatIndex < this.targetSeats; seatIndex += 1) {
      const seatId = this.seatIdForIndex(seatIndex);
      if (this.state.players.has(seatId)) {
        continue;
      }
      const bot = new PlayerState();
      bot.clientId = seatId;
      bot.seatIndex = seatIndex;
      bot.name = chooseBotDisplayName([...this.state.players.values()].map((player) => player.name));
      bot.isBot = true;
      bot.isConfiguredBot = true;
      bot.botStrength = 50;
      bot.connected = false;
      this.state.players.set(seatId, bot);
      this.playerHands.set(seatId, []);
      this.playerOrder.push(seatId);
      this.botIds.add(seatId);
      this.configuredBotIds.add(seatId);
    }
    this.sortPlayerOrder();
  }

  private resolveBootstrapSetup(): RoundBootstrapSetup {
    if (this.nextRoundSetup?.mode === "fixed" && this.state.players.has(this.nextRoundSetup.dealerId)) {
      return this.nextRoundSetup;
    }
    if (this.nextRoundSetup?.mode === "picker" && this.state.players.has(this.nextRoundSetup.pickerId)) {
      return this.nextRoundSetup;
    }
    return {
      mode: "picker",
      pickerId: this.gameSession.pickInitialDealer(this.playerOrder),
    };
  }

  private chooseDealerCardFromDealerHand(dealerId: string): Card | null {
    const hand = this.playerHands.get(dealerId) ?? [];
    if (!hand.length) {
      return null;
    }
    const index = Math.floor(Math.random() * hand.length);
    const picked = hand[index];
    return picked ? { ...picked } : null;
  }

  private startDeclareIntroSequence(dealerId: string, pickerId: string | null): void {
    this.clearDeclareIntroTimer();
    const leadMs = pickerId ? this.dealerPickIntroMs + this.dealerRevealIntroMs : this.dealerRevealIntroMs;
    const totalIntroMs = leadMs + this.openingDealDelayMs;
    this.state.responseEndsAt = totalIntroMs > 0 ? Date.now() + totalIntroMs : 0;
    this.state.lastAction = pickerId ? `DEALER_PICK ${pickerId}` : `DEALER_CARD ${dealerId}`;
    this.broadcastAvailableActions();

    if (totalIntroMs <= 0) {
      this.state.lastAction = `DECLARING ${this.declareTimeoutMs}ms`;
      this.startDeclaringPhase();
      return;
    }

    const registerTimer = (delayMs: number, run: () => void) => {
      const timer = setTimeout(() => {
        if (this.state.phase !== "declaring") {
          return;
        }
        run();
      }, delayMs);
      this.declareIntroStageTimers.push(timer);
      return timer;
    };

    if (pickerId) {
      registerTimer(this.dealerPickIntroMs, () => {
        this.state.lastAction = `DEALER_CARD ${dealerId}`;
        this.broadcastAvailableActions();
      });
    }

    registerTimer(leadMs, () => {
      this.state.lastAction = `DEALER ${dealerId}`;
      this.broadcastAvailableActions();
    });

    this.declareIntroTimer = registerTimer(totalIntroMs, () => {
      this.declareIntroTimer = null;
      this.state.responseEndsAt = 0;
      this.state.lastAction = `DECLARING ${this.declareTimeoutMs}ms`;
      this.startDeclaringPhase();
      this.declareIntroStageTimers = [];
    });
  }

  // ===== 开局与声明阶段 =====

  /**
   * 作用：初始化一局牌（洗牌、发牌、定庄、亮公将）。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：重置局内状态，写入手牌/庄家/声明倒计时并进入声明阶段。
   */
  private advanceTutorialAfterAction(client: Client, action: string, cardId?: string): void {
    if (!this.tutorialActionAccepted || !this.tutorial || this.tutorial.seatId !== this.seatBySession.get(client.sessionId)) return;
    const previousStep = this.tutorial.step;
    this.tutorial.step = advanceTutorial(previousStep, action, cardId);
    if (this.tutorial.step !== previousStep) this.recordTutorialStep();
    this.broadcastAvailableActions();
  }

  private bootstrapTutorial(): void {
    const learner = this.playerOrder.find(id => !this.configuredBotIds.has(id));
    if (!learner || !this.tutorial) return;
    this.clearBotTimer();
    this.resetCollectivePolling();
    this.responseDecisionWindowId += 1;
    this.tutorial.seatId = learner;
    this.tutorial.step = "intro";
    this.recordTutorialStep();
    const deal = createTutorialDeal();
    this.deck = deal.deck;
    this.playerHands.set(learner, deal.hand);
    this.playerOrder.filter(id => id !== learner).forEach((id, index) => this.playerHands.set(id, [deal.opponents[index]!]));
    for (const player of this.state.players.values()) {
      player.declaredReady = true; player.declarationStep = "done"; player.declaredKongs = 0;
    }
    const previous = this.playerOrder[(this.playerOrder.indexOf(learner) + 3) % 4]!;
    this.roundDealerId = learner;
    this.state.dealerId = learner;
    this.state.dealerPickerId = "";
    this.state.dealerCard = new CardSchema();
    this.state.phase = "playing";
    this.state.responsePhase = "local_upper";
    this.state.currentPlayerId = learner;
    this.state.currentTurnPlayerId = learner;
    this.state.pendingReceiverId = learner;
    this.state.pollOriginPlayerId = previous;
    this.state.declareEndsAt = 0;
    this.state.deckCount = this.deck.length;
    this.state.lastAction = "教学演练";
    this.pendingResponse = createPendingResponse(learner, deal.upper, "upper");
    this.ops.pushDiscard(previous, deal.upper);
    this.ops.setResponseCard(deal.upper, "upper");
    this.nextRoundSetup = null;
    this.updatePublicHandCounts();
    this.syncAllPrivateHands();
    this.tickBots();
    this.broadcastAvailableActions();
  }

  private analyticsHumanCount(): number {
    return [...this.state.players.values()].filter(player => !player.isConfiguredBot).length;
  }

  private recordProductRound(name: "round_start" | "round_complete", roundNumber: number): void {
    const round = `${this.roomId}_${roundNumber}`;
    for (const [seat, token] of this.profileTokenBySeat) {
      if (this.state.players.get(seat)?.isConfiguredBot) continue;
      emitProductEvent({ name, id: round, visitId: round, mode: this.tutorial ? "tutorial" : this.state.roomMode, humans: this.analyticsHumanCount() }, token);
    }
  }

  private recordTutorialStep(): void {
    if (!this.tutorial) return;
    const step = tutorialStepNumber(this.tutorial.step);
    if (step === 0) return;
    const token = this.profileTokenBySeat.get(this.tutorial.seatId);
    if (token) emitProductEvent({
      name: "tutorial_step", id: this.roomId, visitId: this.roomId, mode: "tutorial", tutorialStep: step,
    }, token);
  }

  private recordDeclarationResult(seatId: string, outcome: "ready" | "failed"): void {
    const mode = this.state.roomMode;
    if ((mode !== "match" && mode !== "friends") || this.state.declareEndsAt <= 0) return;
    const player = this.state.players.get(seatId);
    const stage = player?.declarationStep;
    if (player?.isConfiguredBot || player?.isBot || player?.isAutoPlay || (stage !== "fish" && stage !== "kong")) return;
    const token = this.profileTokenBySeat.get(seatId);
    if (token) emitProductEvent({
      name: "declaration_result", id: `${this.roomId}_${this.state.completedRounds + 1}_${seatId}`,
      mode, declarationStage: stage, outcome,
    }, token);
  }

  private bootstrapRound(): void {
    this.ruleVersion = "1.0";
    this.clearPresentation();
    this.clearDeclareTimer();
    this.clearDeclareIntroTimer();
    this.state.phase = "declaring";
    this.state.matchReplayEndsAt = 0;
    this.deck = this.gameSession.createShuffledDeck();
    this.publicGeneralPool = [];
    this.dealerCard = null;
    this.dealerPickerId = null;
    this.ops.clearResponseCard();
    this.pendingResponse = null;
    this.pendingFishDeclarations.clear();
    this.awaitingDiscardOwnerId = null;
    const previousWinner = this.lastRoundResult?.players.find(
      (player) => player.clientId === this.lastRoundResult?.winnerId,
    );
    this.state.previousWinnerId = previousWinner?.clientId ?? "";
    this.state.previousWinnerName = previousWinner?.name ?? "";
    this.state.previousHuType = previousWinner?.huType ?? "";
    this.lastRoundResult = null;
    this.huLogDedup.clear();
    this.huChecksTotal = 0;
    this.huChecksValid = 0;
    this.huChecksBySeat.clear();

    resetRoundPlayersFlow(this.state, this.playerOrder);
    this.recordProductRound("round_start", this.state.completedRounds + 1);
    if (this.tutorial) { this.bootstrapTutorial(); return; }
    const setup = this.resolveBootstrapSetup();
    const pickerId = setup.mode === "picker" ? setup.pickerId : null;

    let dealerId = setup.mode === "fixed" ? setup.dealerId : "";
    let dealerCard: Card | null = null;
    if (setup.mode === "picker") {
      dealerCard = this.deck.shift() ?? null;
      dealerId = dealerCard
        ? this.gameSession.resolveDealer(this.playerOrder, setup.pickerId, dealerCard)
        : setup.pickerId;
    }

    this.roundDealerId = dealerId;
    this.dealerPickerId = pickerId;
    this.state.dealerId = dealerId;
    this.state.dealerPickerId = pickerId ?? "";
    dealInitialHandsFlow(this.playerOrder, this.deck, this.playerHands);

    if (setup.mode === "picker" && dealerCard) {
      const dealerHand = this.playerHands.get(dealerId) ?? [];
      dealerHand.unshift(dealerCard);
      this.playerHands.set(dealerId, dealerHand);
    } else {
      const extraCard = this.deck.shift();
      if (extraCard) {
        const dealerHand = this.playerHands.get(dealerId) ?? [];
        dealerHand.unshift(extraCard);
        this.playerHands.set(dealerId, dealerHand);
      }
      dealerCard = this.chooseDealerCardFromDealerHand(dealerId);
    }
    this.dealerCard = dealerCard;
    this.state.dealerCard = dealerCard
      ? this.ops.toSchemaCard(dealerCard, false, dealerCard.source ?? "upper")
      : new CardSchema();

    this.state.deckCount = this.deck.length;
    this.state.currentPlayerId = dealerId;
    this.state.responsePhase = "collective";
    this.state.declareEndsAt = 0;
    // Publish the new round (including each recipient's private hand) before
    // the legacy private_hand compatibility message. Otherwise a fast
    // private_hand delivery can expose the next hand while the client still
    // renders the previous round's settlement state.
    this.updatePublicHandCounts();
    this.startDeclareIntroSequence(dealerId, pickerId);
    this.syncAllPrivateHands();
    this.nextRoundSetup = null;
  }

  /**
   * 作用：启动声明阶段流程（机器人自动声明+超时托底）。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：可能推进到声明完成并进入 playing。
   */
  private startDeclaringPhase(): void {
    this.clearDeclareIntroTimer();
    this.state.responseEndsAt = 0;
    const practiceUntimed = this.playerOrder.some((seatId) => this.isPracticeDecisionUntimed(seatId));
    this.declareTimerTotalMs = practiceUntimed ? 0 : this.declareTimeoutMs;
    this.declareDecisionWindowId += 1;
    this.state.declareEndsAt = practiceUntimed ? 0 : Date.now() + this.declareTimeoutMs;
    // 没有鱼候选时由服务端直接跳过；即使真人断线，也不能依赖客户端挂载
    // 声明面板才能越过一个没有任何选择的阶段。
    for (const seatId of this.playerOrder) {
      const hand = this.playerHands.get(seatId) ?? [];
      if (this.gameSession.buildDefaultDeclarationPayload(hand).fishCardIds.length === 0) {
        this.submitFishDeclaration(seatId, { fishCardIds: [] }, true);
        if (this.state.phase !== "declaring") return;
      }
    }
    startDeclaringFlow({
      playerOrder: this.playerOrder,
      getPlayer: (seatId) => this.state.players.get(seatId),
      submitDeclaration: (seatId, force) => this.submitDefaultDeclaration(seatId, force),
      syncAllPrivateHands: () => this.syncAllPrivateHands(),
      broadcastAvailableActions: () => this.broadcastAvailableActions(),
      allReady: () => this.areAllDeclarationsReady(),
      finishDeclaringPhase: () => this.finishDeclaringPhase(),
      scheduleDeclareTimeout: () => {
        if (!practiceUntimed) {
          this.scheduleDeclareTimeout();
        }
      },
    });
  }

  /**
   * 作用：安排声明阶段超时处理。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：设置 `declareTimer`，超时后强制提交未声明玩家。
   */
  private scheduleDeclareTimeout(delayMs = this.declareTimeoutMs): void {
    this.clearDeclareTimer();
    this.declareTimer = setTimeout(() => {
      this.declareTimer = null;
      if (this.state.phase !== "declaring") {
        return;
      }
      runDeclaringTimeoutFlow({
        playerOrder: this.playerOrder,
        getPlayer: (seatId) => this.state.players.get(seatId),
        submitDeclaration: (seatId, force) => {
          this.recordDeclarationResult(seatId, "failed");
          this.submitDefaultDeclaration(seatId, force);
        },
        allReady: () => this.areAllDeclarationsReady(),
        finishDeclaringPhase: () => this.finishDeclaringPhase(),
      });
    }, Math.max(1, delayMs));
  }

  /**
   * 作用：清理声明阶段计时器。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：清空 `declareTimer`。
   */
  private clearDeclareTimer(): void {
    if (this.declareTimer) {
      clearTimeout(this.declareTimer);
      this.declareTimer = null;
    }
  }

  private clearDeclareIntroTimer(): void {
    if (this.declareIntroStageTimers.length > 0) {
      for (const timer of this.declareIntroStageTimers) {
        clearTimeout(timer);
      }
      this.declareIntroStageTimers = [];
    }
    if (this.declareIntroTimer) {
      clearTimeout(this.declareIntroTimer);
      this.declareIntroTimer = null;
    }
  }

  private buildDecisionTimerSnapshot(seatId: string): {
    untimed: boolean;
    totalMs: number;
    endsAt: number;
    decisionKey: string;
    legalDiscardCardIds: string[];
  } {
    const untimed = this.isPracticeDecisionUntimed(seatId);
    const totalMs = untimed
      ? 0
      : this.state.phase === "declaring"
        ? this.declareTimerTotalMs || this.declareTimeoutMs
        : this.state.phase === "playing"
          ? this.responseTimerTotalMs || this.operationTimeoutMs
          : 0;
    return {
      legalDiscardCardIds: this.state.phase === "playing" && this.awaitingDiscardOwnerId === seatId
        ? (this.playerHands.get(seatId) ?? []).filter(card => this.ops.canDiscardCard(seatId, card.id)).map(card => card.id)
        : [],
      untimed,
      totalMs,
      endsAt: untimed
        ? 0
        : this.state.phase === "declaring"
          ? this.state.declareEndsAt
          : this.state.phase === "playing"
            ? this.state.responseEndsAt
            : 0,
      decisionKey:
        this.state.phase === "declaring"
          ? `declare:${this.declareDecisionWindowId}`
          : this.state.phase === "playing"
            ? `play:${this.responseDecisionWindowId}`
            : "",
    };
  }

  /**
   * 作用：判断某座位当前是否享有单人练习的真人不限时决策。
   * 练习只等待真人确实可做的决策，单纯预览吃牌不阻塞轮询。教学还等待学员断线重连。
   */
  private isPracticeDecisionUntimed(seatId: string): boolean {
    if (this.state.roomMode !== "practice") {
      return false;
    }
    const player = this.state.players.get(seatId);
    const learner = this.tutorial?.seatId === seatId;
    if (!player || (!player.connected && !learner) || player.isBot || this.botIds.has(seatId)) {
      return false;
    }
    if (this.state.phase === "declaring") {
      return !player.declaredReady;
    }
    if (this.state.phase !== "playing" || !this.pendingResponse) {
      return false;
    }
    if (this.state.responsePhase === "collective") {
      return this.collectiveResponderId === seatId &&
        !this.pendingResponse.collectives.has(seatId) &&
        (learner || this.hasCollectiveActionBeyondPass(seatId));
    }
    return (
      this.pendingResponse.ownerId === seatId &&
      (this.state.currentPlayerId === seatId || this.awaitingDiscardOwnerId === seatId)
    );
  }

  /**
   * 作用：开启或取消真人玩家主动托管，同时保留真人身份。
   * 关键输入/输出：仅接受当前连接对应座位的布尔开关；无返回值。
   * 副作用：更新 bot 调度集合、动作记录，并立即重排当前决策。
   */
  private handleSetAutoPlay(client: Client, payload?: { enabled?: unknown }): void {
    const seatId = this.seatBySession.get(client.sessionId);
    if (seatId && this.tutorial?.seatId === seatId && payload?.enabled === true) {
      this.rejectAction(client, "action_unavailable", seatId); return;
    }
    const player = seatId ? this.state.players.get(seatId) : undefined;
    if (
      !seatId ||
      !player ||
      !player.connected ||
      player.isBot ||
      player.isConfiguredBot ||
      typeof payload?.enabled !== "boolean" ||
      !(
        this.state.phase === "declaring" ||
        this.state.phase === "playing" ||
        (this.state.phase === "ended" && player.isAutoPlay && payload.enabled === false)
      )
    ) {
      return;
    }

    const enabled = payload.enabled;
    if (player.isAutoPlay === enabled) {
      this.broadcastAvailableActions();
      return;
    }

    this.clearBotTimer();
    if (this.state.phase === "playing") {
      this.clearCollectiveTimer();
    }
    const dealerIntroActive =
      this.state.phase === "declaring" &&
      (this.declareIntroTimer !== null ||
        (/^DEALER(?:_PICK|_CARD)?\s+\S+/.test(this.state.lastAction) && this.state.responseEndsAt > 0));
    player.isAutoPlay = enabled;
    player.isBot = false;
    if (enabled) {
      this.botIds.add(seatId);
    } else {
      this.botIds.delete(seatId);
    }
    if (!dealerIntroActive) {
      this.state.lastAction = `${enabled ? "AUTOPLAY_ON" : "AUTOPLAY_OFF"} ${seatId}`;
    }

    if (enabled && this.state.phase === "declaring" && !dealerIntroActive && !player.declaredReady) {
      this.submitDefaultDeclaration(seatId, true);
      return;
    }
    if (dealerIntroActive) {
      this.broadcastAvailableActions();
      return;
    }
    this.tickBots();
  }

  /**
   * 作用：判断是否所有玩家都完成声明。
   * 关键输入/输出：无入参；输出布尔值。
   * 副作用：无。
   */
  private areAllDeclarationsReady(): boolean {
    return areAllDeclarationsReadyUtil(this.playerOrder, (seatId) => this.state.players.get(seatId));
  }

  /**
   * 作用：声明阶段收尾并进入首轮出牌。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：切换 `phase=playing`，并让庄家先进入弃牌阶段。
   */
  private finishDeclaringPhase(): void {
    this.clearDeclareTimer();
    for (const [seatId, selectedCards] of this.pendingFishDeclarations.entries()) {
      const player = this.state.players.get(seatId);
      if (!player || selectedCards.length === 0) {
        continue;
      }
      for (const card of selectedCards) {
        player.fishArea.push(this.ops.toSchemaCard(card, true, card.source ?? "upper"));
      }
    }
    for (const seatId of this.playerOrder) this.state.players.get(seatId)?.pendingFishGroupSizes.clear();
    this.pendingFishDeclarations.clear();
    const dealerId = this.roundDealerId && this.state.players.has(this.roundDealerId)
      ? this.roundDealerId
      : this.playerOrder[0];
    applyPlayingStartAfterDeclaring(this.state, dealerId, this.getPreviousPlayerId(dealerId));
    this.syncAllPrivateHands();
    this.enterDiscardStage(dealerId, "OPENING_DISCARD");
  }

  private rejectDeclaration(seatId: string, reason: string): void {
    const target = this.clients.find((client) => this.seatBySession.get(client.sessionId) === seatId);
    target?.send("declare_rejected", { reason });
  }

  /**
   * 先确认鱼再计算坎：选中的鱼立即移出私有手牌，公共状态只发布每组张数。
   * 这样第二阶段的坎候选来自权威剩余手牌，同时不会在正式开局前暴露鱼牌面。
   */
  private submitFishDeclaration(seatId: string, payload: DeclareFishPayload, force = false): void {
    if (this.state.phase !== "declaring") return;
    const player = this.state.players.get(seatId);
    if (!player || player.declaredReady || player.declarationStep !== "fish") return;

    const hand = this.playerHands.get(seatId) ?? [];
    const requestedIds = force
      ? this.gameSession.buildDefaultDeclarationPayload(hand).fishCardIds
      : Array.isArray(payload.fishCardIds) ? payload.fishCardIds : [];
    const selection = this.gameSession.buildDeclarationSelection(hand, { declaredKongs: 0, fishCardIds: requestedIds });
    if (!selection.idMatch || !selection.fishValid) {
      this.rejectDeclaration(seatId, "亮鱼组合不合法或牌不在手中");
      return;
    }

    const selectedIds = new Set(selection.selectedCards.map((card) => card.id));
    this.playerHands.set(seatId, hand.filter((card) => !selectedIds.has(card.id)));
    this.pendingFishDeclarations.set(seatId, selection.selectedCards.map((card) => ({ ...card })));
    player.pendingFishGroupSizes.clear();
    for (const size of selection.fishGroupSizes) player.pendingFishGroupSizes.push(size);
    if (!force) this.recordDeclarationResult(seatId, "ready");
    player.declarationStep = "kong";
    this.syncAllPrivateHands();
    this.broadcastAvailableActions();

    // 剩余手牌没有坎时不存在玩家决策，直接完成第二阶段，避免闪现空面板。
    const remaining = this.playerHands.get(seatId) ?? [];
    const maximum = this.gameSession.buildDeclarationSelection(remaining, { declaredKongs: Number.MAX_SAFE_INTEGER }).declaredKongs;
    if (maximum === 0) this.submitKongDeclaration(seatId, 0, true);
  }

  /** 完成坎声明；客户端选择数字只改草稿，必须再点“开始游戏”才会提交。 */
  private submitKongDeclaration(seatId: string, rawCount: number, force = false): void {
    if (this.state.phase !== "declaring") return;
    const player = this.state.players.get(seatId);
    if (!player || player.declaredReady || player.declarationStep !== "kong") return;
    const hand = this.playerHands.get(seatId) ?? [];
    const maximum = this.gameSession.buildDeclarationSelection(hand, { declaredKongs: Number.MAX_SAFE_INTEGER }).declaredKongs;
    const requested = Number.isFinite(Number(rawCount)) ? Math.floor(Number(rawCount)) : maximum;
    if (!force && (requested < 0 || requested > maximum)) {
      this.rejectDeclaration(seatId, "声明坎数超过当前手牌可声明数量");
      return;
    }
    if (!force) this.recordDeclarationResult(seatId, "ready");
    player.declaredKongs = force ? maximum : requested;
    player.declarationStep = "done";
    player.declaredReady = true;
    this.syncAllPrivateHands();
    this.broadcastAvailableActions();
    if (this.areAllDeclarationsReady()) this.finishDeclaringPhase();
  }

  private submitDefaultDeclaration(seatId: string, force = true): void {
    if (this.state.phase !== "declaring") return;
    const player = this.state.players.get(seatId);
    if (!player || player.declaredReady) return;
    if (player.declarationStep === "fish") {
      this.submitFishDeclaration(seatId, {}, force);
    }
    if (this.state.phase !== "declaring" || player.declaredReady) return;
    if (player.declarationStep === "kong") {
      this.submitKongDeclaration(seatId, Number.MAX_SAFE_INTEGER, force);
    }
  }

  // ===== 回合主循环 =====

  /**
   * 作用：开启指定牌主的回合起点（transition -> draw）。
   * 关键输入/输出：输入 owner 与 tag；输出无返回值。
   * 副作用：重置 collective 运行态并进入摸牌处理。
   */
  private startTurn(ownerId: string, tag: string): void {
    if (this.state.phase !== "playing") {
      return;
    }
    this.traceStep("start_turn", `owner=${ownerId} tag=${tag}`);
    this.resetCollectivePolling();
    applyTurnTransitionState(this.state, ownerId);
    this.drawForOwner(ownerId, tag);
  }

  /**
   * 作用：执行牌主摸牌并进入 collective 轮询。
   * 关键输入/输出：输入 owner 与 tag；输出无返回值。
   * 副作用：消费牌堆、重建 pending、更新 responseCard 并启动轮询。
   */
  private drawForOwner(ownerId: string, tag: string): void {
    this.traceStep("draw_for_owner:begin", `owner=${ownerId} tag=${tag}`);
    this.gameSession.drawForOwner(
      {
        phase: this.state.phase,
        deck: this.deck,
        setDeckCount: (count) => {
          this.state.deckCount = count;
        },
        endRound: (lastAction) => this.endRound(lastAction),
        createPendingResponse: ({ ownerId: ownerIdArg, card, source }) => createPendingResponse(ownerIdArg, card, source),
        setPendingResponse: (pending) => {
          this.pendingResponse = pending;
        },
        clearAwaitingDiscardOwner: () => {
          this.awaitingDiscardOwnerId = null;
        },
        setResponseCard: (card, source) => this.ops.setResponseCard(card, source),
        applyCollectivePollState: (ownerIdArg, previousPlayerId, pollOriginPlayerId, lastAction) => {
          applyCollectivePollState(this.state, ownerIdArg, previousPlayerId, pollOriginPlayerId, lastAction);
          this.state.pendingReceiverId = ownerIdArg;
        },
        getPreviousPlayerId: (ownerIdArg) => this.getPreviousPlayerId(ownerIdArg),
        syncAllPrivateHands: () => this.syncAllPrivateHands(),
        startCollectivePolling: () => this.startCollectivePolling(),
      },
      ownerId,
      tag,
    );
    this.traceStep("draw_for_owner:end", `owner=${ownerId} tag=${tag}`);
  }

  private exposeGeneralCard(ownerId: string, card: Card): void {
    this.publicGeneralPool.push(card);
    this.ops.addWildcardCardToPlayer(ownerId, card, "draw");
    this.state.lastAction = `${ownerId} DRAW_GENERAL`;
  }

  /**
   * 作用：自动从当前玩家打出一张合法牌并发起 collective。
   * 关键输入/输出：输入 owner；输出无返回值。
   * 副作用：清理 awaitingDiscardOwner、写入弃牌并进入 collective。
   */
  private discardFromAndCollective(ownerId: string, cardId?: string): void {
    if (this.state.phase !== "playing" || this.awaitingDiscardOwnerId !== ownerId) {
      return;
    }
    this.gameSession.discardFromAndCollective(
      {
        pickDiscardCard: (ownerIdArg) =>
          (cardId ? this.ops.discardCardById(ownerIdArg, cardId) : null) ?? this.ops.pickDiscardCard(ownerIdArg),
        pushDiscard: (ownerIdArg, card) => this.ops.pushDiscard(ownerIdArg, card),
        beginCollectiveFromDiscard: (ownerIdArg, discard) => this.beginCollectiveFromDiscard(ownerIdArg, discard),
        clearAwaitingDiscardOwner: () => {
          this.awaitingDiscardOwnerId = null;
        },
        declareNoDiscardWin: (ownerIdArg, tag) => this.finishWithoutDiscard(ownerIdArg, tag),
      },
      ownerId,
    );
  }

  /**
   * 作用：以“玩家刚弃牌”为起点，建立 collective 响应上下文。
   * 关键输入/输出：输入 owner 与弃牌；输出无返回值。
   * 副作用：更新 pending/responseCard/轮询状态并广播动作。
   */
  private beginCollectiveFromDiscard(ownerId: string, discard: Card): void {
    this.traceStep("collective_from_discard", `owner=${ownerId} discard=${this.formatTraceCard(discard)}`);
    this.gameSession.beginCollectiveFromDiscard(
      {
        createPendingResponse: ({ ownerId: ownerIdArg, card, source }) => createPendingResponse(ownerIdArg, card, source),
        setPendingResponse: (pending) => {
          this.pendingResponse = pending;
        },
        clearAwaitingDiscardOwner: () => {
          this.awaitingDiscardOwnerId = null;
        },
        setResponseCard: (card, source) => this.ops.setResponseCard(card, source),
        applyCollectivePollState: (ownerIdArg, previousPlayerId, pollOriginPlayerId, lastAction) => {
          applyCollectivePollState(this.state, ownerIdArg, previousPlayerId, pollOriginPlayerId, lastAction);
          this.state.pendingReceiverId = this.getNextPlayerId(ownerIdArg);
        },
        syncAllPrivateHands: () => this.syncAllPrivateHands(),
        startCollectivePolling: () => this.startCollectivePolling(),
      },
      ownerId,
      discard,
    );
  }

  // ===== 动作处理与分发 =====

  /**
   * 作用：处理 action 消息并按当前 responsePhase 分发动作。
   * 关键输入/输出：输入客户端动作；输出无返回值。
   * 副作用：可能写入 collective 选择，或触发 chi/zhua/pass_to_next。
   */
  private normalizeActionRequest(payload: ActionRequest): {
    action: ActionType;
    candidateId?: string;
    deferred?: boolean;
    decisionKey?: string;
  } | null {
    if (typeof payload === "string") {
      const action = normalizeActionUtil(payload);
      return action ? { action } : null;
    }
    if (!payload || typeof payload !== "object") {
      return null;
    }
    const rawAction = typeof (payload as { action?: unknown }).action === "string" ? (payload as { action: string }).action : "";
    if (!rawAction) {
      return null;
    }
    const action = normalizeActionUtil(rawAction);
    if (!action) {
      return null;
    }
    const candidateId = typeof payload.candidateId === "string" ? payload.candidateId.trim() : "";
    const deferred = payload.deferred === true;
    const decisionKey = typeof payload.decisionKey === "string" ? payload.decisionKey.trim() : "";
    return {
      action,
      candidateId: candidateId || undefined,
      deferred: deferred || undefined,
      decisionKey: decisionKey || undefined,
    };
  }

  private acceptsDecisionKey(seatId: string, decisionKey?: string): boolean {
    // Old clients remain compatible. New clients attach the server-issued key
    // so a delayed tap cannot act on the next player's decision window.
    return !decisionKey || decisionKey === this.buildDecisionTimerSnapshot(seatId).decisionKey;
  }

  private isManualCandidateAction(action: ActionType): boolean {
    return action === "kai" || action === "peng" || action === "chi";
  }

  private isCandidateValidForAction(item: AvailableActionEntry | undefined, candidateId?: string): boolean {
    if (!candidateId) {
      return false;
    }
    return Boolean(item?.candidates?.some((candidate) => candidate.id === candidateId));
  }

  private actionRejectionMessage(reason: string): string {
    const messages: Record<string, string> = {
      stale_decision: "牌局已经继续，操作已为你刷新。",
      candidate_required: "请先选择一组牌。",
      invalid_candidate: "这组牌已经不能使用，请重新选择。",
      invalid_action_payload: "操作内容无效，请重新选择。",
      action_unavailable: "当前不能这样操作，操作已为你刷新。",
      discard_unavailable: "这张牌现在不能打出，请重新选择。",
    };
    return messages[reason] ?? "这次操作没有生效，请按当前提示重新选择。";
  }

  private rejectAction(client: Client, reason: string, seatId?: string): void {
    if (seatId) emitProductEvent({ name: "action_rejected", id: `${this.roomId}_${this.state.completedRounds}_${this.responseDecisionWindowId}_${reason}`, mode: this.tutorial ? "tutorial" : this.state.roomMode, humans: this.analyticsHumanCount(), outcome: "failed" }, this.profileTokenBySeat.get(seatId) ?? "");
    client.send("action_rejected", {
      reason,
      decisionKey: seatId ? this.buildDecisionTimerSnapshot(seatId).decisionKey : "",
      message: this.actionRejectionMessage(reason),
    });
    this.traceStep("action_rejected", reason);
  }

  private acknowledgeAction(
    client: Client,
    seatId: string,
    action: ActionType | "discard",
    submittedDecisionKey?: string,
  ): void {
    // A collective Chi reserves a choice. Advance the lesson when local Chi actually executes.
    if (this.tutorial?.seatId === seatId && !(action === "chi" && this.state.responsePhase === "collective")) {
      this.tutorialActionAccepted = true;
    }
    client.send("action_received", {
      action,
      decisionKey: submittedDecisionKey || this.buildDecisionTimerSnapshot(seatId).decisionKey,
      message: "操作已收到，正在继续牌局。",
    });
  }

  private handleAction(client: Client, payload: ActionRequest): void {
    const seatId = this.seatBySession.get(client.sessionId);
    if (!seatId || this.botIds.has(seatId)) {
      return;
    }
    if (this.state.presentationUntil > Date.now()) {
      this.rejectAction(client, "action_unavailable", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }

    if (!this.pendingResponse || this.state.phase !== "playing") {
      this.rejectAction(client, "action_unavailable", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }

    const pending = this.pendingResponse;
    const parsed = this.normalizeActionRequest(payload);
    if (!parsed) {
      this.rejectAction(client, "invalid_action_payload", seatId);
      return;
    }
    const { action, candidateId, deferred, decisionKey } = parsed;
    if (!this.acceptsDecisionKey(seatId, decisionKey)) {
      this.traceStep("action_stale", `seat=${seatId} decision=${decisionKey ?? "-"}`);
      this.rejectAction(client, "stale_decision", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }
    if (this.state.responsePhase === "collective" && pending.collectives.has(seatId)) {
      this.traceStep("action_duplicate_collective", `seat=${seatId} action=${action}`);
      this.rejectAction(client, "action_unavailable", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }
    const availableActions = this.getAvailableActions(seatId);
    const enabledActions = availableActions.filter((x) => x.enabled).map((x) => x.action);
    const actionItem = availableActions.find((item) => item.action === action);
    const requestedDeferredChi = action === "chi" && deferred === true;
    const isDeferredChi = Boolean(
      requestedDeferredChi &&
      this.state.responsePhase === "collective" &&
      actionItem?.deferred,
    );
    // Deferred Chi is a confirmed local intent, but its public collective
    // signal must remain Pass so Hu/Kai/Peng priority and the privacy floor do
    // not change. Only the explicit deferred request may opt into this path;
    // ordinary Pass still has to be enabled by the rules.
    const dispatchEnabledActions = isDeferredChi
      ? [...enabledActions, "chi" as ActionType]
      : requestedDeferredChi
        ? enabledActions.filter((enabledAction) => enabledAction !== "chi")
        : enabledActions;
    const canCollectivePreselect = this.canSeatPreselectCollective(seatId);
    const decision = this.gameSession.decideAction({
      pendingOwnerId: pending.ownerId,
      seatId,
      action,
      enabledActions: dispatchEnabledActions,
      responsePhase: this.state.responsePhase,
      collectiveResponderId: this.collectiveResponderId,
      canCollectivePreselect,
      awaitingDiscardOwnerId: this.awaitingDiscardOwnerId,
    });
    this.traceStep(
      "action_dispatch",
      `seat=${seatId} action=${action} deferred=${isDeferredChi ? "1" : "0"} candidate=${candidateId ?? "-"} decision=${decision} enabled=${enabledActions.join(",") || "-"}`,
    );

    const requireCandidate =
      !this.botIds.has(seatId) &&
      this.isManualCandidateAction(action) &&
      (decision === "collective_accept" || decision === "local_chi");
    if (requireCandidate && !this.isCandidateValidForAction(actionItem, candidateId)) {
      this.rejectAction(client, candidateId ? "invalid_candidate" : "candidate_required", seatId);
      return;
    }

    if (decision === "collective_accept") {
      this.acknowledgeAction(client, seatId, action, decisionKey);
      const isCurrentResponder = this.collectiveResponderId === seatId;
      const collectiveAction = isDeferredChi ? "pass" : action;
      pending.collectives.set(seatId, {
        action: collectiveAction,
        candidateId: collectiveAction === "pass" ? undefined : candidateId,
      });

      // 任何拦截信号都交给服务端统一裁决。若已有候选胜者，当前这个“过”
      // 也可能刚好解除最后一个更高优先级阻塞，必须立即重算，不能硬等三秒。
      const hasInterrupt = [...pending.collectives.values()].some((choice) =>
        this.isCollectiveInterruptAction(choice.action),
      );
      if (hasInterrupt && this.tryResolveCollectiveInterrupt()) {
        return;
      }

      const shortenedCollectiveWindow =
        collectiveAction === "pass" && this.shortenCollectiveWindowToPrivacyFloorIfReady();
      const waitsForCollectiveWindow =
        collectiveAction === "pass" &&
        isCurrentResponder &&
        this.collectiveResponseRemainingMsForSeat(seatId) > 0;
      if (isCurrentResponder && !waitsForCollectiveWindow) {
        this.clearCollectiveTimer();
      }
      this.traceStep(
        waitsForCollectiveWindow
          ? "collective_choice_held_until_deadline"
          : isCurrentResponder
            ? "collective_accept"
            : "collective_preselect",
        `seat=${seatId} action=${action} collective=${collectiveAction} candidate=${candidateId ?? "-"}`,
      );
      if (waitsForCollectiveWindow) {
        this.scheduleCollectiveTimeout(
          Math.max(1, this.collectiveResponseEndsAt - Date.now()),
          true,
        );
        this.broadcastAvailableActions();
        return;
      }
      if (isCurrentResponder) {
        this.collectiveCursor += 1;
      }
      if (isCurrentResponder && this.state.responsePhase === "collective" && this.pendingResponse === pending) {
        this.advanceCollectivePolling();
      } else {
        if (shortenedCollectiveWindow && this.state.responsePhase === "collective" && this.pendingResponse === pending) {
          this.scheduleCollectiveTimeout(
            Math.max(1, this.collectiveResponseEndsAt - Date.now()),
            true,
          );
        }
        this.broadcastAvailableActions();
      }
      return;
    }
    if (decision === "local_chi") {
      // A successful meld clears the old timer and may immediately arm a
      // discard timer. Acknowledge only the committed choice, before that switch.
      if (!this.executeEat(seatId, candidateId, () => this.acknowledgeAction(client, seatId, action, decisionKey))) {
        this.rejectAction(client, "invalid_candidate", seatId);
        this.sendAvailableActionsToClient(client, seatId);
      }
      return;
    }
    if (decision === "local_pass_upper") {
      this.acknowledgeAction(client, seatId, action, decisionKey);
      this.clearCollectiveTimer();
      this.executeGrab(seatId);
      return;
    }
    if (decision === "local_pass_draw") {
      this.acknowledgeAction(client, seatId, action, decisionKey);
      this.clearCollectiveTimer();
      this.executePassToNext(seatId);
      return;
    }
    this.rejectAction(client, "action_unavailable", seatId);
    this.sendAvailableActionsToClient(client, seatId);
  }

  /**
   * 作用：处理 discard_card 消息（仅限 local 阶段牌主）。
   * 关键输入/输出：输入客户端与 cardId；输出无返回值。
   * 副作用：从手牌移除目标牌并进入 collective。
   */
  private handleDiscardCard(client: Client, payload: DiscardCardRequest): void {
    const seatId = this.seatBySession.get(client.sessionId);
    if (!seatId || this.botIds.has(seatId)) {
      return;
    }
    if (this.state.presentationUntil > Date.now()) {
      this.rejectAction(client, "action_unavailable", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }

    const decisionKey = typeof payload === "object" && typeof payload?.decisionKey === "string"
      ? payload.decisionKey.trim()
      : "";
    if (!this.acceptsDecisionKey(seatId, decisionKey || undefined)) {
      this.traceStep("discard_stale", `seat=${seatId} decision=${decisionKey || "-"}`);
      this.rejectAction(client, "stale_decision", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }

    const pending = this.pendingResponse;
    if (
      !canAcceptDiscardRequest({
        hasPending: Boolean(pending),
        phase: this.state.phase,
        pendingOwnerId: pending?.ownerId ?? "",
        seatId,
        awaitingDiscardOwnerId: this.awaitingDiscardOwnerId,
        responsePhase: this.state.responsePhase,
      })
    ) {
      this.rejectAction(client, "action_unavailable", seatId);
      this.sendAvailableActionsToClient(client, seatId);
      return;
    }

    const cardId = normalizeDiscardCardId(payload);
    if (!cardId) {
      this.rejectAction(client, "discard_unavailable", seatId);
      return;
    }
    this.traceStep("discard_request", `seat=${seatId} cardId=${cardId}`);

    const discard = this.ops.discardCardById(seatId, cardId);
    if (!discard) {
      this.traceStep("discard_rejected", `seat=${seatId} cardId=${cardId}`);
      this.rejectAction(client, "discard_unavailable", seatId);
      return;
    }

    this.acknowledgeAction(client, seatId, "discard", decisionKey || undefined);
    this.clearCollectiveTimer();
    this.traceStep("discard_accept", `seat=${seatId} discard=${this.formatTraceCard(discard)}`);
    this.ops.pushDiscard(seatId, discard);
    this.beginCollectiveFromDiscard(seatId, discard);
  }

  /**
   * 作用：让牌主进入“待手动弃牌”本地阶段。
   * 关键输入/输出：输入 owner 与触发标签；输出无返回值。
   * 副作用：写入 awaitingDiscardOwner 与 local_draw 状态。
   */
  private enterDiscardStage(ownerId: string, tag: string): void {
    this.traceStep("enter_discard_stage", `owner=${ownerId} tag=${tag}`);
    this.gameSession.enterDiscardStage(
      {
        playerHand: this.playerHands.get(ownerId) ?? [],
        canDiscardCard: (cardId) => this.ops.canDiscardCard(ownerId, cardId),
        declareNoDiscardWin: (ownerIdArg, tagArg) => this.finishWithoutDiscard(ownerIdArg, tagArg),
        createPendingResponse: ({ ownerId: ownerIdArg, card, source }) => createPendingResponse(ownerIdArg, card, source),
        setPendingResponse: (pending) => {
          this.pendingResponse = pending;
        },
        setAwaitingDiscardOwner: (ownerIdArg) => {
          this.awaitingDiscardOwnerId = ownerIdArg;
        },
        resetCollectivePolling: () => this.resetCollectivePolling(),
        applyEnterDiscardStageState: (ownerIdArg, tagArg) => applyEnterDiscardStageState(this.state, ownerIdArg, tagArg),
        clearResponseCard: () => this.ops.clearResponseCard(),
        syncAllPrivateHands: () => this.syncAllPrivateHands(),
        tickBots: () => this.tickBots(),
      },
      ownerId,
      tag,
    );
  }

  /**
   * 作用：collective 轮询结束后的统一决议入口。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：触发胜者动作，或转入无响应本地阶段。
   */
  private resolveCollectivePhase(): void {
    const pending = this.pendingResponse;
    const hasInterrupt = Boolean(
      pending && [...pending.collectives.values()].some((choice) => this.isCollectiveInterruptAction(choice.action)),
    );
    const windowRemainingMs = Math.max(0, this.collectiveResponseEndsAt - Date.now());
    if (pending && !hasInterrupt && windowRemainingMs > 0) {
      if (this.collectiveTimer) {
        clearTimeout(this.collectiveTimer);
      }
      this.collectiveTimer = setTimeout(() => {
        this.collectiveTimer = null;
        this.collectiveResponseEndsAt = 0;
        this.resolveCollectivePhase();
      }, windowRemainingMs);
      this.state.responseEndsAt = this.collectiveResponseEndsAt;
      this.broadcastAvailableActions();
      return;
    }
    this.collectiveResponseEndsAt = 0;
    this.traceStep("resolve_collective:begin");
    this.gameSession.resolveCollective({
      pending: this.pendingResponse,
      playerOrder: this.playerOrder,
      executeResponseWinner: (winnerId, action) => this.executeResponseWinner(winnerId, action),
      setLastAction: (action) => {
        this.state.lastAction = action;
      },
      enterOwnerLocalPhaseAfterNoResponse: (ownerId) => this.enterOwnerLocalPhaseAfterNoResponse(ownerId),
    });
    this.traceStep("resolve_collective:end");
  }

  private hasCollectiveActionBeyondPass(seatId: string): boolean {
    const acts = this.getAvailableActions(seatId, true);
    return acts.some((item) =>
      this.isCollectiveInterruptAction(item.action) && item.enabled,
    );
  }

  /**
   * 作用：返回该真人座位仍可参与全局拦截的共享剩余时间。
   * 设计原因：吃、抓属于下一接牌者的本地决策，不能把全局阶段拖成 30 秒；
   * 所有人共用同一个最多 3 秒的截止点，才能同时保护手牌隐私和保持流程迅速。
   */
  private collectiveResponseRemainingMsForSeat(seatId: string): number {
    if (!this.isHumanCollectiveSeat(seatId)) {
      return 0;
    }
    const choice = this.pendingResponse?.collectives.get(seatId);
    if (choice && this.isCollectiveInterruptAction(choice.action)) {
      return 0;
    }
    return Math.max(0, this.collectiveResponseEndsAt - Date.now());
  }

  /**
   * Once every human who can still Hu/Kai/Peng has explicitly answered, the
   * ten-second thinking allowance is no longer useful. Keep only the shared
   * privacy floor measured from the original collective start, so time the
   * player already spent deciding counts toward those three seconds.
   */
  private shortenCollectiveWindowToPrivacyFloorIfReady(): boolean {
    const pending = this.pendingResponse;
    if (
      !pending ||
      this.state.responsePhase !== "collective" ||
      (this.state.roomMode !== "friends" && this.state.roomMode !== "match") ||
      this.collectiveResponseEndsAt <= 0 ||
      this.responseTimerTotalMs <= 0
    ) {
      return false;
    }

    const hasUnansweredManualInterrupt = this.playerOrder.some((seatId) =>
      this.isHumanCollectiveSeat(seatId) &&
      !pending.collectives.has(seatId) &&
      this.hasCollectiveActionBeyondPass(seatId),
    );
    if (hasUnansweredManualInterrupt) {
      return false;
    }

    const previousTotalMs = this.responseTimerTotalMs;
    const privacyFloorMs = Math.min(3_000, previousTotalMs);
    const collectiveStartedAt = this.collectiveResponseEndsAt - previousTotalMs;
    const privacyFloorEndsAt = collectiveStartedAt + privacyFloorMs;
    if (privacyFloorEndsAt >= this.collectiveResponseEndsAt) {
      return false;
    }

    this.responseTimerTotalMs = privacyFloorMs;
    this.collectiveResponseEndsAt = privacyFloorEndsAt;
    this.state.responseEndsAt = privacyFloorEndsAt;
    this.traceStep(
      "collective_window_shortened_to_privacy_floor",
      `floorMs=${privacyFloorMs} remainingMs=${Math.max(0, privacyFloorEndsAt - Date.now())}`,
    );
    return true;
  }

  private isCollectiveInterruptAction(action: ActionType): boolean {
    return this.gameSession.rules.collectivePriority(action) > 0;
  }

  /** 已提交候选不再有更高或更靠前的潜在阻塞者时，立即完成全局裁决。 */
  private tryResolveCollectiveInterrupt(): boolean {
    const pending = this.pendingResponse;
    if (!pending || this.state.responsePhase !== "collective") return false;
    const order = this.getCollectiveOrder(pending);
    const winner = this.gameSession.rules.pickCollectiveWinner(order, pending.collectives);
    if (!winner) return false;

    const winnerRank = this.gameSession.rules.collectivePriority(winner.choice.action);
    const winnerIndex = order.indexOf(winner.id);
    const blockers = order.filter((seatId, index) => {
      if (pending.collectives.has(seatId)) return false;
      const enabled = this.getAvailableActions(seatId, true).filter((item) => item.enabled).map((item) => item.action);
      return enabled.some((action) => {
        const actionRank = this.gameSession.rules.collectivePriority(action);
        return actionRank > winnerRank || actionRank === winnerRank && actionRank > 0 && index < winnerIndex;
      });
    });

    for (const seatId of order) {
      if (!pending.collectives.has(seatId) && !blockers.includes(seatId)) {
        pending.collectives.set(seatId, { action: "pass" });
      }
    }
    this.clearCollectiveTimer();
    if (blockers.length > 0) {
      this.collectiveQueue = blockers;
      this.collectiveCursor = 0;
      this.collectiveResponderId = null;
      this.advanceCollectivePolling();
      return true;
    }
    this.collectiveResponderId = null;
    this.state.activeResponderId = "";
    this.resolveCollectivePhase();
    return true;
  }

  private isHumanCollectiveSeat(seatId: string): boolean {
    // 打出上家牌的人不能再响应同一张牌，这是公开事实，不需要为他等待。
    if (
      this.pendingResponse?.card.source === "upper" &&
      this.pendingResponse.ownerId === seatId
    ) {
      return false;
    }
    const player = this.state.players.get(seatId);
    if (!player?.connected || player.isConfiguredBot || player.isAutoPlay || this.botIds.has(seatId)) {
      return false;
    }
    return true;
  }

  private currentCollectiveResponseWindowMs(): number {
    // One human and bots need no shared privacy window. Poll actual interrupts only.
    if (this.state.roomMode === "practice") return 0;
    const connectedHumans = this.playerOrder.filter((seatId) => {
      const player = this.state.players.get(seatId);
      return Boolean(player?.connected && !player.isConfiguredBot && !this.botIds.has(seatId));
    });
    const protectedHumans = connectedHumans.filter((seatId) => this.isHumanCollectiveSeat(seatId));
    const needsManualInterruptDecision = protectedHumans.some((seatId) => this.hasCollectiveActionBeyondPass(seatId));
    if (needsManualInterruptDecision) return this.collectiveResponseWindowMs ?? 10_000;
    // 单人练习没有真人需要响应时跳过空等；多人局仍保留短窗口。
    return connectedHumans.length >= 2 ? this.collectiveResponseWindowMs ?? 3_000 : 0;
  }

  private canSeatPreselectCollective(seatId: string): boolean {
    return Boolean(
      this.pendingResponse &&
      this.state.responsePhase === "collective" &&
      this.collectiveResponderId !== seatId &&
      this.collectiveQueue.includes(seatId) &&
      !this.pendingResponse.collectives.has(seatId) &&
      !this.botIds.has(seatId),
    );
  }

  private isEatResponder(ownerId: string, responderId: string): boolean {
    // Rule v1.0: only one adjacent player can eat discarded card.
    return this.getNextPlayerId(ownerId) === responderId;
  }

  /**
   * 作用：执行 collective 决胜动作（胡/开/碰/吃）调度。
   * 关键输入/输出：输入胜者与动作；输出无返回值。
   * 副作用：按动作分发到执行器并推进主循环。
   */
  private executeResponseWinner(winnerId: string, choice: { action: ActionType; candidateId?: string }): void {
    const pending = this.pendingResponse;
    // A late collective callback must not disturb a newer discard decision.
    if (!pending || this.awaitingDiscardOwnerId || this.state.responsePhase !== "collective") return;
    this.collectiveResponseEndsAt = 0;
    const consumePendingDiscard = () => {
      if (pending.card.source === "upper") {
        this.ops.consumePendingDiscard(this.state.pollOriginPlayerId || pending.ownerId, pending.card);
      }
    };
    this.traceStep(
      "execute_response_winner",
      `winner=${winnerId} action=${choice.action} candidate=${choice.candidateId ?? "-"}`,
    );
    const operationDeps = this.ops.buildOperationExecutorDeps();
    this.gameSession.executeResponseWinner(
      {
        getHand: (seatId) => this.playerHands.get(seatId) ?? [],
        explainHuForSeat: (seatId, hand, responseCard) =>
          this.ops.explainHuForSeat(seatId, hand, responseCard, this.getHuWildcardCount()),
        logHuCheck: (stage, seatId, hand, response, valid) => this.logHuCheck(stage, seatId, hand, response, valid),
        executeKaiOperation: (seatId, pendingCard, candidateId) => {
          if (!candidateId || !this.preservesDeclaredKongsAfterAction(seatId, "kai", pendingCard, candidateId)) {
            return false;
          }
          const before = [...(this.playerHands.get(seatId) ?? [])];
          const ok = tryExecuteKai(operationDeps, seatId, pendingCard, candidateId);
          if (ok) this.recordMeld(seatId, pendingCard, before, "meld", "KAI");
          if (ok) {
            this.consumeDeclaredKongForKai(seatId);
          }
          return ok;
        },
        executePengOperation: (seatId, pendingCard, candidateId) => {
          if (!candidateId || !this.preservesDeclaredKongsAfterAction(seatId, "peng", pendingCard, candidateId)) {
            return false;
          }
          const before = [...(this.playerHands.get(seatId) ?? [])];
          const ok = tryExecutePeng(operationDeps, seatId, pendingCard, candidateId);
          if (ok) this.recordMeld(seatId, pendingCard, before, "meld", "PENG");
          return ok;
        },
        executeChiOperation: (seatId, pendingCard, candidateId) => {
          if (!candidateId || !this.preservesDeclaredKongsAfterAction(seatId, "chi", pendingCard, candidateId)) {
            return false;
          }
          const before = [...(this.playerHands.get(seatId) ?? [])];
          const ok = tryExecuteChi(operationDeps, seatId, pendingCard, candidateId).ok;
          if (ok) this.recordMeld(seatId, pendingCard, before);
          return ok;
        },
        isEatResponder: (ownerId, responderId) => this.isEatResponder(ownerId, responderId),
        getNextPlayerId: (playerId) => this.getNextPlayerId(playerId),
        setLastAction: (value) => {
          this.state.lastAction = value;
        },
        startTurn: (ownerId, tag) => this.startTurn(ownerId, tag),
        enterDiscardStage: (ownerId, tag) => {
          consumePendingDiscard();
          this.enterDiscardStage(ownerId, tag);
        },
        enterNoResponsePath: () => this.enterNoResponsePath(),
        endRound: (lastAction, winnerIdArg, groups) => {
          if (winnerIdArg) {
            consumePendingDiscard();
            const result = this.ops.explainHuForSeat(winnerIdArg, this.playerHands.get(winnerIdArg) ?? [], pending.card, 0);
            const group = result.details?.find((item) => item.cards.some((card) => card.id === pending.card.id));
            this.recordMeld(winnerIdArg, pending.card, group?.cards.filter((card) => card.id !== pending.card.id) ?? [], "hu");
          }
          this.endRound(lastAction, winnerIdArg, groups);
        },
      },
      pending,
      winnerId,
      choice,
    );
  }

  /**
   * 作用：collective 无响应时进入本地分支。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：更新 lastAction 并转到牌主 local 阶段。
   */
  private enterNoResponsePath(): void {
    const ownerId = this.pendingResponse?.ownerId;
    if (!ownerId) {
      return;
    }
    this.state.lastAction = "NO_RESPONSE";
    this.traceStep("no_response_path", `owner=${ownerId}`);
    this.scheduleOwnerLocalPhaseAfterNoResponse(ownerId);
  }

  private scheduleOwnerLocalPhaseAfterNoResponse(ownerId: string): void {
    const pending = this.pendingResponse;
    if (!pending) {
      return;
    }
    const plan = planLocalPhaseAfterNoResponse(
      ownerId,
      pending.card.source,
      this.getNextPlayerId(ownerId),
      pending.responsePhaseAfterNoResponse,
    );
    this.state.currentPlayerId = plan.localOwnerId;
    this.state.currentTurnPlayerId = plan.localOwnerId;
    this.clearBotTimer();
    this.resetCollectivePolling();
    pending.collectiveResolved = true;
    this.state.loopStage = "transition";
    if (this.localTransitionDelayMs <= 0) {
      this.state.responseEndsAt = 0;
      this.enterOwnerLocalPhaseAfterNoResponse(ownerId);
      return;
    }
    this.state.responseEndsAt = Date.now() + this.localTransitionDelayMs;
    this.collectiveTimer = setTimeout(() => {
      this.collectiveTimer = null;
      this.state.responseEndsAt = 0;
      if (this.state.phase !== "playing" || this.pendingResponse !== pending || !pending.collectiveResolved) {
        return;
      }
      this.enterOwnerLocalPhaseAfterNoResponse(ownerId);
    }, this.localTransitionDelayMs);
    this.broadcastAvailableActions();
  }

  /**
   * 作用：根据 pending 牌来源进入 local_upper/local_draw。
   * 关键输入/输出：输入 ownerId；输出无返回值。
   * 副作用：可能重绑 pending.owner，并更新 local 阶段状态字段。
   */
  private enterOwnerLocalPhaseAfterNoResponse(ownerId: string): void {
    const pending = this.pendingResponse;
    if (pending?.card.source === "upper") {
      this.recordTableTransition("flow", [{ card: pending.card, from: { zone: "center" }, to: { zone: "flow", playerId: ownerId } }]);
    }
    // A normal drawn card only needs a local_draw stop when the drawer really
    // has a legal Chi choice. Otherwise GAME_RULES requires it to flow directly
    // to the next player's local_upper decision instead of asking the drawer to
    // press a no-choice Pass or wait for another timeout.
    if (pending?.card.source === "draw" && !this.gameSession.rules.isDiscardRestricted(pending.card)) {
      const drawerCanChi = this.gameSession.rules.buildChiCandidates(
        this.ops.getHandWithoutPending(ownerId, pending.card),
        pending.card,
        [],
      ).some((candidate) =>
        this.preservesDeclaredKongsAfterAction(ownerId, "chi", pending.card, candidate.id),
      );
      if (!drawerCanChi) {
        this.traceStep("local_draw_auto_pass_no_chi", `owner=${ownerId}`);
        this.executePassToNext(ownerId);
        return;
      }
    }
    // 全局阶段只处理胡、开、碰。无人拦截后，仅在确有本地选择时进入
    // local_upper/local_draw；提前选择的吃会由客户端在这里自动兑现。
    this.gameSession.enterOwnerLocal({
      pending: this.pendingResponse,
      ownerId,
      getNextPlayerId: (playerId) => this.getNextPlayerId(playerId),
      setPendingOwner: (nextOwnerId) => {
        if (this.pendingResponse) {
          this.pendingResponse.ownerId = nextOwnerId;
        }
      },
      setResponsePhase: (phase) => {
        this.state.responsePhase = phase;
      },
      setCurrentPlayer: (nextOwnerId) => {
        this.state.currentPlayerId = nextOwnerId;
      },
      setCurrentTurnPlayer: (nextOwnerId) => {
        this.state.currentTurnPlayerId = nextOwnerId;
      },
      setLoopStageLocal: () => {
        this.state.loopStage = "local_poll";
      },
      clearActiveResponder: () => {
        this.state.activeResponderId = "";
      },
      clearResponseEndsAt: () => {
        this.state.responseEndsAt = 0;
      },
      syncAllPrivateHands: () => this.syncAllPrivateHands(),
      tickBots: () => this.tickBots(),
    });
  }

  /**
   * 作用：执行 local 吃动作并进入后续弃牌。
   * 关键输入/输出：输入 ownerId；输出无返回值。
   * 副作用：更新 lastAction 并进入手动弃牌阶段。
   */
  private executeEat(ownerId: string, candidateId?: string, onCommitted?: () => void): boolean {
    const operationDeps = this.ops.buildOperationExecutorDeps();
    const ok = this.gameSession.executeEat(
      {
        pending: this.pendingResponse,
        executeChiOperation: (ownerIdArg, pendingCard) => {
          if (!candidateId || !this.preservesDeclaredKongsAfterAction(ownerIdArg, "chi", pendingCard, candidateId)) {
            return { ok: false };
          }
          const before = [...(this.playerHands.get(ownerIdArg) ?? [])];
          const result = tryExecuteChi(operationDeps, ownerIdArg, pendingCard, candidateId);
          if (result.ok) {
            onCommitted?.();
            this.recordMeld(ownerIdArg, pendingCard, before);
          }
          if (result.ok && pendingCard.source === "upper" && this.pendingResponse) {
            const sourceOwnerId = String(this.state.pollOriginPlayerId || this.pendingResponse.ownerId || "");
            this.ops.consumePendingDiscard(sourceOwnerId, pendingCard);
          }
          return result;
        },
        setLastAction: (action) => {
          this.state.lastAction = action;
        },
        enterDiscardStage: (ownerIdArg, tag) => this.enterDiscardStage(ownerIdArg, tag),
      },
      ownerId,
    );
    this.traceStep("execute_eat", `owner=${ownerId} ok=${ok}`);
    return ok;
  }

  /**
   * 作用：把 local_draw 中不能过出的将牌或金条作为单张牌组放入明示区。
   * 关键输入/输出：输入牌主，输出是否完成收牌。
   * 副作用：写入 exposedArea，并进入弃牌阶段。
   */
  private retainPendingSpecial(ownerId: string): boolean {
    const pending = this.pendingResponse;
    if (
      !pending ||
      pending.ownerId !== ownerId ||
      this.state.responsePhase !== "local_draw" ||
      !this.gameSession.rules.isDiscardRestricted(pending.card)
    ) {
      return false;
    }
    this.ops.pushExposedGroup(ownerId, [pending.card], true, "chi");
    this.recordMeld(ownerId, pending.card, [], "meld", "FORCE_TAKE");
    this.state.lastAction = `${ownerId} FORCE_TAKE`;
    this.enterDiscardStage(ownerId, "FORCE_TAKE");
    this.traceStep("retain_pending_special", `owner=${ownerId} card=${this.formatTraceCard(pending.card)}`);
    return true;
  }

  /**
   * 作用：执行 local_upper 的 pass（抓牌）路径。
   * 关键输入/输出：输入 ownerId；输出无返回值。
   * 副作用：可能流局，或重建 collective 进行新一轮响应。
   */
  private executeGrab(ownerId: string): void {
    this.traceStep("execute_grab", `owner=${ownerId}`);
    this.gameSession.executeGrab(
      {
        pending: this.pendingResponse,
        deck: this.deck,
        shouldEndDrawAfterUpperPass,
        endRound: (lastAction) => this.endRound(lastAction),
        setDeckCount: (deckCount) => {
          this.state.deckCount = deckCount;
        },
        setupCollectiveAfterGrab: (ownerIdArg, card) => {
          const previousPlayerId = this.getPreviousPlayerId(ownerIdArg);
          this.pendingResponse = createPendingResponse(ownerIdArg, card, "draw");
          this.state.responsePhase = "collective";
          this.ops.setResponseCard(card, "draw");
          this.state.currentPlayerId = ownerIdArg;
          this.state.currentTurnPlayerId = ownerIdArg;
          this.state.previousPlayerId = previousPlayerId;
          this.state.loopStage = "global_poll";
          this.state.activeResponderId = "";
          this.state.pollOriginPlayerId = ownerIdArg;
          this.state.responseEndsAt = 0;
        },
        setLastAction: (action) => {
          this.state.lastAction = action;
        },
        syncAllPrivateHands: () => this.syncAllPrivateHands(),
        startCollectivePolling: () => this.startCollectivePolling(),
      },
      ownerId,
    );
  }

  /**
   * 作用：中央轮询后，将未取得的普通摸牌直接放入摸牌者的下行流水。
   * 关键输入/输出：输入 ownerId；输出无返回值。
   * 副作用：保留原出牌归属，只开放下家的本地吃／抓，不重新轮询。
   */
  private executePassToNext(ownerId: string): void {
    const pending = this.pendingResponse;
    if (!pending || this.gameSession.rules.isDiscardRestricted(pending.card)) return;
    this.ops.pushDiscard(ownerId, pending.card);
    const nextId = this.getNextPlayerId(ownerId);
    this.pendingResponse = createPendingResponse(nextId, pending.card, "upper");
    this.state.pollOriginPlayerId = ownerId;
    this.state.previousPlayerId = ownerId;
    this.state.currentPlayerId = nextId;
    this.state.currentTurnPlayerId = nextId;
    this.state.responsePhase = "local_upper";
    this.state.loopStage = "local_poll";
    this.ops.setResponseCard(pending.card, "upper");
    this.resetCollectivePolling();
    this.state.lastAction = `${ownerId} PASS`;
    this.recordTableTransition("flow", [{ card: pending.card, from: { zone: "center" }, to: { zone: "flow", playerId: ownerId } }]);
    this.syncAllPrivateHands();
    this.tickBots();
  }

  private buildRoundResultPlayers(winnerId: string | null, groups: string[]): RoundResultPlayer[] {
    const response = this.pendingResponse?.card;
    const players = buildRoundResultPlayersFlow(
      this.playerOrder,
      this.state.players,
      this.playerHands,
      (card) => this.ops.toPlainCard(card),
      winnerId,
      groups,
      response ? { ...response } : null,
    );
    return this.gameSession.settleRound(players);
  }

  private buildRemainingDeckPreview(): Card[] {
    return this.deck.slice(0, 8).map((card) => ({ ...card }));
  }

  private preservesDeclaredKongsAfterAction(
    seatId: string,
    action: "kai" | "peng" | "chi",
    pendingCard: Card,
    candidateId?: string,
  ): boolean {
    return this.gameSession.canCompleteMeld(
      this.ops.getHandWithoutPending(seatId, pendingCard),
      pendingCard,
      this.ops.getWildcardPoolCards(seatId),
      this.state.players.get(seatId)?.declaredKongs ?? 0,
      action,
      candidateId,
    );
  }

  private consumeDeclaredKongForKai(seatId: string): void {
    const player = this.state.players.get(seatId);
    if (!player) {
      return;
    }
    player.declaredKongs = Math.max(0, Number(player.declaredKongs ?? 0) - 1);
  }

  private backToLobby(): void {
    resetToLobby({
      state: this.state,
      playerOrder: this.playerOrder,
      botIds: this.botIds,
      configuredBotIds: this.configuredBotIds,
      playerHands: this.playerHands,
      baseNameBySeat: this.baseNameBySeat,
      seatBySession: this.seatBySession,
      seatByToken: this.seatByToken,
      targetSeats: this.targetSeats,
      resetRuntime: () => {
        this.clearPresentation();
        this.clearAllTakeoverTimers();
        this.clearBotTimer();
        this.clearDeclareTimer();
        this.clearDeclareIntroTimer();
        this.resetCollectivePolling();
        this.deck = [];
        this.pendingResponse = null;
        this.pendingFishDeclarations.clear();
        this.publicGeneralPool = [];
        this.dealerCard = null;
        this.dealerPickerId = null;
        if (this.state.roomMode !== "match") this.nextRoundSetup = null;
        this.state.previousWinnerId = "";
        this.state.previousWinnerName = "";
        this.state.previousHuType = "";
        if (this.state.roomMode === "practice") {
          this.lastRoundResult = null;
        }
        this.awaitingDiscardOwnerId = null;
        this.lastTerminalFingerprint = "";
        this.huLogDedup.clear();
        this.huChecksTotal = 0;
        this.huChecksValid = 0;
        this.huChecksBySeat.clear();
        this.roundDealerId = null;
      },
      syncAllPrivateHands: () => this.syncAllPrivateHands(),
      broadcastAvailableActions: () => this.broadcastAvailableActions(),
    });
    if (this.state.roomMode === "practice") {
      for (const seatId of [...this.configuredBotIds]) {
        this.removeSeat(seatId, false);
      }
      this.broadcastAvailableActions();
    }
    for (const seatId of this.playerOrder) {
      const player = this.state.players.get(seatId);
      if (player && !player.isConfiguredBot && !player.connected) {
        this.scheduleSeatRelease(seatId);
      }
    }
    if (!this.state.players.get(this.state.hostPlayerId)?.connected) {
      this.transferHostToLowestOnlineHuman();
    }
  }

  private endRound(lastAction: string, winnerId: string | null = null, groups: string[] = []): void {
    if (this.state.presentationUntil > Date.now()) {
      this.pendingPresentationEnd = { lastAction, winnerId, groups };
      this.waitForPresentation();
      return;
    }
    // Multiple asynchronous paths can observe the same terminal move. Only the
    // first one may settle the round, otherwise a cumulative table would score
    // one hand more than once.
    if (this.state.phase === "ended") {
      return;
    }
    if (winnerId) {
      const previewPlayers = this.buildRoundResultPlayers(winnerId, groups);
      const winnerView = previewPlayers.find((player) => player.clientId === winnerId);
      this.prepareNextRoundSetup(winnerId, winnerView?.huType ?? null);
    } else {
      this.prepareNextRoundSetup(null, null);
    }
    endRoundFlow(
      {
        state: this.state,
        resetCollectivePolling: () => this.resetCollectivePolling(),
        clearBotTimer: () => this.clearBotTimer(),
        setPendingResponseNull: () => {
          this.pendingResponse = null;
        },
        setAwaitingDiscardOwnerNull: () => {
          this.awaitingDiscardOwnerId = null;
        },
        broadcast: (event, payload) => {
          if (event === "round_result") {
            const baseResult = payload as {
              winnerId: string | null;
              groups: string[];
              players: RoundResultPlayer[];
              remainingDeck: Card[];
            };
            const completedPlayers = finalizeRoomScores(this.state, baseResult.players);
            this.lastRoundResult = {
              ...baseResult,
              players: completedPlayers,
              scoringMode: this.state.scoringMode,
              roundNumber: this.state.completedRounds,
            };
            if (this.state.roomMode === "match" && this.analyticsHumanCount() >= 2) {
              this.scheduleMatchReplay(Date.now() + MATCH_REPLAY_CHOICE_MS);
            }
            this.recordProductRound("round_complete", this.state.completedRounds);
            if (this.tutorial) this.tutorial.step = winnerId === this.tutorial.seatId ? "complete" : "retry";
            if (!this.tutorial) recordActiveGuestRoundResults(
              `${this.roomId}:${this.state.completedRounds}`,
              winnerId,
              completedPlayers,
              this.profileTokenBySeat,
            );
            this.broadcast(event, this.lastRoundResult);
            return;
          }
          this.broadcast(event, payload);
        },
        buildRoundResultPlayers: (winnerIdArg, groupArgs) => this.buildRoundResultPlayers(winnerIdArg, groupArgs),
        buildRemainingDeckPreview: () => this.buildRemainingDeckPreview(),
        broadcastAvailableActions: () => this.broadcastAvailableActions(),
      },
      lastAction,
      winnerId,
      groups,
    );
  }

  private getAvailableActions(seatId: string, probeCollectiveResponder = false): AvailableActionEntry[] {
    if (this.state.presentationUntil > Date.now() && !probeCollectiveResponder) return [];
    const hand = this.playerHands.get(seatId) ?? [];
    const allowCollectivePreselection = !probeCollectiveResponder && this.canSeatPreselectCollective(seatId);
    const entries = this.gameSession.getAvailableActions({
      phase: this.state.phase,
      seatId,
      pending: this.pendingResponse,
      responsePhase: this.state.responsePhase,
      collectiveResponderId: this.collectiveResponderId,
      probeCollectiveResponder,
      allowCollectivePreselection,
      awaitingDiscardOwnerId: this.awaitingDiscardOwnerId,
      hand,
      wildcardPool: [],
      explainHuForSeat: (seatIdArg, handArg, responseCard) =>
        this.ops.explainHuForSeat(seatIdArg, handArg, responseCard, this.getHuWildcardCount()),
      logHuCheck: (stage, seatIdArg, handArg, response, valid) => this.logHuCheck(stage, seatIdArg, handArg, response, valid),
      getHandWithoutPending: (seatIdArg, pendingCard) => this.ops.getHandWithoutPending(seatIdArg, pendingCard),
      getNextPlayerId: (seatIdArg) => this.getNextPlayerId(seatIdArg),
    });
    const pendingCard = this.pendingResponse?.card;
    const filteredEntries = !pendingCard ? entries : entries.map((entry) => {
      if (entry.action === "pass") {
        return entry;
      }
      if ((entry.action !== "kai" && entry.action !== "peng" && entry.action !== "chi") || !entry.candidates?.length) {
        return entry;
      }
      const meldAction = entry.action;
      const filtered = entry.candidates.filter((candidate) =>
        this.preservesDeclaredKongsAfterAction(seatId, meldAction, pendingCard, candidate.id),
      );
      return {
        ...entry,
        enabled: entry.deferred ? false : filtered.length > 0,
        candidates: filtered,
        deferred: entry.deferred && filtered.length > 0,
      };
    });
    if (
      allowCollectivePreselection &&
      !filteredEntries.some((entry) => Boolean(entry.deferred) || (entry.enabled && entry.action !== "pass"))
    ) {
      return filteredEntries.map((entry) => ({ ...entry, enabled: false, deferred: false }));
    }
    return filteredEntries;
  }

  /**
   * 作用：把内部规则动作投影成当前客户端仍能改变的真实操作。
   * 关键输入/输出：输入座位 ID；输出该座位可提交的动作与现有决策计时。
   * 副作用：无。仅收紧私有动作列表，不改变公共轮询和超时推进。
   */
  private buildClientDecisionView(seatId: string): {
    availableActions: AvailableActionEntry[];
    decisionTimer: ReturnType<FourColorGameRoom["buildDecisionTimerSnapshot"]>;
  } {
    const decisionTimer = this.buildDecisionTimerSnapshot(seatId);
    const internalActions = this.getAvailableActions(seatId);
    if (this.state.phase !== "playing") {
      return { availableActions: [], decisionTimer };
    }

    if (this.state.responsePhase === "collective") {
      const canStillChoose = Boolean(
        this.pendingResponse &&
        !this.pendingResponse.collectives.has(seatId) &&
        (this.collectiveResponderId === seatId || this.canSeatPreselectCollective(seatId)),
      );
      // Deferred Chi is still a wire-level Pass in this collective. It may
      // belong either to the immediate receiver of an upper card or to a
      // player who will receive a drawn card after the drawer declines it.
      const isDeferredChi = (entry: AvailableActionEntry) =>
        entry.action === "chi"
        && Boolean(entry.deferred) && Boolean(entry.candidates?.length);
      const hasMeaningfulChoice = internalActions.some(
        (entry) => (this.isCollectiveInterruptAction(entry.action) && entry.enabled) || isDeferredChi(entry),
      );
      if (!canStillChoose || !hasMeaningfulChoice) {
        return { availableActions: [], decisionTimer };
      }
      return {
        availableActions: internalActions.filter((entry) =>
          isDeferredChi(entry) || ((entry.action === "pass" || this.isCollectiveInterruptAction(entry.action)) && entry.enabled),
        ),
        decisionTimer,
      };
    }

    return {
      availableActions: internalActions.filter((entry) => entry.enabled || Boolean(entry.deferred)),
      decisionTimer,
    };
  }

  // ===== 日志与广播 =====

  /**
   * 作用：向每位在线玩家广播其当前可执行动作。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：发送 `available_actions`，并可触发状态快照日志。
   */
  private broadcastAvailableActions(): void {
    this.state.stateRevision = Math.max(0, Number(this.state.stateRevision ?? 0)) + 1;
    this.syncRoomMetadata();
    scheduleRoomSnapshot(this.exportRecoverySnapshot());
    this.logStateSnapshot("STATE");
    for (const [session, request] of this.seatRequests) {
      if (!this.isFriendLobby() || this.findFirstEmptySeatIndex() >= 0 || !this.pendingNameBySession.has(session)
          || !this.matchingLobbyBot(request.seatIndex, request.occupancyId)) {
        this.seatRequests.delete(session);
      }
    }
    for (const client of this.clients) {
      this.sendSeatInbox(client);
      const seatId = this.seatBySession.get(client.sessionId);
      if (!seatId) {
        client.send("room_snapshot", this.buildRoomSnapshot());
        continue;
      }
      // 每个客户端都需要拿到自己的私有快照，否则一旦 `private_hand`
      // 消息因时序错过，前端就只能看到公共桌面状态而看不到自己的手牌。
      client.send("room_snapshot", this.buildClientRoomSnapshot(seatId));
      this.sendAvailableActionsToClient(client, seatId);
    }
  }

  private sendAvailableActionsToClient(client: Client, seatId: string): void {
    const decisionView = this.buildClientDecisionView(seatId);
    client.send("available_actions", {
      items: decisionView.availableActions,
      decisionTimer: decisionView.decisionTimer,
    });
  }

  private buildCardSnapshot(card: CardSchema | null | undefined): {
    id: string;
    color: string;
    type: string;
    source?: "upper" | "draw";
    isResponseCard?: boolean;
  } | null {
    if (!card?.id || !card?.color || !card?.type) {
      return null;
    }
    const source = card.source === "draw" || card.source === "upper" ? card.source : undefined;
    return {
      id: card.id,
      color: card.color,
      type: card.type,
      source,
      isResponseCard: Boolean(card.isResponseCard),
    };
  }

  private buildCardListSnapshot(cards: ArrayLike<CardSchema>): Array<{
    id: string;
    color: string;
    type: string;
    source?: "upper" | "draw";
    isResponseCard?: boolean;
  }> {
    const out: Array<{
      id: string;
      color: string;
      type: string;
      source?: "upper" | "draw";
      isResponseCard?: boolean;
    }> = [];
    for (let i = 0; i < cards.length; i += 1) {
      const snapshot = this.buildCardSnapshot(cards[i]);
      if (snapshot) {
        out.push(snapshot);
      }
    }
    return out;
  }

  private buildRoomSnapshot() {
    this.updatePublicHandCounts();
    return {
      roomId: this.roomId,
      stateRevision: Math.max(0, Number(this.state.stateRevision ?? 0)),
      tablePresentationVersion: 1,
      tableTransitions: readTableTransitions(this.state.tableTransitionsJson),
      presentationUntil: this.state.presentationUntil,
      roomMode: this.state.roomMode,
      scoringMode: this.state.scoringMode,
      completedRounds: this.state.completedRounds,
      phase: this.state.phase,
      serverNow: Date.now(),
      matchStartsAt: this.state.matchStartsAt,
      matchReplayEndsAt: this.state.matchReplayEndsAt,
      hostPlayerId: this.state.hostPlayerId,
      dealerId: this.state.dealerId,
      dealerPickerId: this.state.dealerPickerId,
      previousWinnerId: this.state.previousWinnerId,
      previousWinnerName: this.state.previousWinnerName,
      previousHuType: this.state.previousHuType,
      currentPlayerId: this.state.currentPlayerId,
      currentTurnPlayerId: this.state.currentTurnPlayerId,
      previousPlayerId: this.state.previousPlayerId,
      pollOriginPlayerId: this.state.pollOriginPlayerId,
      activeResponderId: this.state.activeResponderId,
      pendingReceiverId: this.state.pendingReceiverId,
      responsePhase: this.state.responsePhase,
      responseEndsAt: this.state.responseEndsAt,
      lastAction: this.state.lastAction,
      deckCount: this.state.deckCount,
      isMoCard: this.state.isMoCard,
      targetCard: this.buildCardSnapshot(this.state.targetCard),
      responseCard: this.buildCardSnapshot(this.state.responseCard),
      dealerCard: this.dealerCard
        ? {
            id: this.dealerCard.id,
            color: this.dealerCard.color,
            type: this.dealerCard.type,
            source: this.dealerCard.source === "draw" ? "draw" : "upper",
          }
        : null,
      publicDiscardPile: this.buildCardListSnapshot(this.state.publicDiscardPile),
      publicGeneralPool: [...this.publicGeneralPool].map((card) => ({
        id: card.id,
        color: card.color,
        type: card.type,
        source: card.source === "draw" ? "draw" : "upper",
      })),
      declareEndsAt: this.state.declareEndsAt,
      players: this.playerOrder
        .map((seatId) => this.state.players.get(seatId))
        .filter((player): player is PlayerState => Boolean(player))
        .map((player) => ({
          clientId: player.clientId,
          seatIndex: player.seatIndex,
          name: player.name,
          handCount: player.handCount,
          visibleGroupScore: player.visibleGroupScore,
          declaredKongs: player.declaredKongs,
          declarationStep: player.declarationStep,
          pendingFishGroupSizes: Array.from(player.pendingFishGroupSizes),
          declaredReady: player.declaredReady,
          lobbyReady: player.lobbyReady,
          occupancyId: player.occupancyId,
          settlementAccepted: player.settlementAccepted,
          isBot: player.isBot,
          isAutoPlay: player.isAutoPlay,
          isConfiguredBot: player.isConfiguredBot,
          botStrength: player.botStrength,
          cumulativeScore: player.cumulativeScore,
          connected: player.connected,
          discardPile: this.buildCardListSnapshot(player.discardPile),
          exposedArea: this.buildCardListSnapshot(player.exposedArea),
          exposedGroupSizes: Array.from(player.exposedGroupSizes),
          exposedGroupKinds: Array.from(player.exposedGroupKinds),
          generalArea: this.buildCardListSnapshot(player.generalArea),
          wildcardPool: this.buildCardListSnapshot(player.wildcardPool),
          fishArea: this.buildCardListSnapshot(player.fishArea),
        })),
      roundResult: this.state.phase === "ended" ? this.lastRoundResult : null,
    };
  }

  private listeningCache = new Map<string, { key: string; value: ListeningHints }>();

  private buildListeningKnownCards(seatId: string): Array<{ id: string; color: string; type: string }> {
    const cards: Array<{ id: string; color: string; type: string }> = [];
    const append = (items: Iterable<{ id: string; color: string; type: string }>) => {
      for (const card of items) {
        if (card.id) cards.push({ id: card.id, color: card.color, type: card.type });
      }
    };
    append(this.playerHands.get(seatId) ?? []);
    append(this.state.publicDiscardPile);
    append(this.publicGeneralPool);
    if (this.dealerCard) append([this.dealerCard]);
    if (this.pendingResponse?.card) append([this.pendingResponse.card]);
    if (this.state.targetCard.id) append([this.state.targetCard]);
    if (this.state.responseCard.id) append([this.state.responseCard]);
    for (const player of this.state.players.values()) {
      append(player.discardPile);
      append(player.exposedArea);
      append(player.generalArea);
      append(player.wildcardPool);
      append(player.fishArea);
    }
    return cards;
  }

  private buildListeningHints(seatId: string): ListeningHints {
    const decision = this.buildClientDecisionView(seatId);
    const hand = this.playerHands.get(seatId) ?? [];
    const kongs = this.state.players.get(seatId)?.declaredKongs ?? 0;
    const candidates = decision.availableActions.find((a) => a.action === "chi")?.candidates ?? [];
    const canDiscard = this.state.phase === "playing" && this.awaitingDiscardOwnerId === seatId;
    const knownCards = this.buildListeningKnownCards(seatId);
    const visibleRemainingByFace = buildVisibleRemainingByFace(knownCards);
    const knownCardSignature = [...new Map(knownCards.map((card) => [card.id, card])).values()]
      .map((card) => `${card.id}:${card.color}:${card.type}`)
      .sort();
    const key = JSON.stringify([decision.decisionTimer.decisionKey, this.pendingResponse?.card, hand, kongs, canDiscard, candidates, knownCardSignature]);
    const cached = this.listeningCache.get(seatId);
    if (cached?.key === key) return { ...cached.value, stateRevision: this.state.stateRevision };
    const value: ListeningHints = {
      stateRevision: this.state.stateRevision,
      decisionKey: decision.decisionTimer.decisionKey,
      currentWaits:
        this.state.phase === "playing" && this.awaitingDiscardOwnerId !== seatId
          ? findCurrentListeningWaits(hand, kongs, visibleRemainingByFace)
          : [],
      discards: canDiscard ? findListeningDiscards(hand, kongs, visibleRemainingByFace) : [],
      chi: [],
    };
    if (this.pendingResponse && candidates.length) {
      const response = this.pendingResponse.card;
      const base = this.ops.getHandWithoutPending(seatId, response);
      for (const { candidate, plan } of buildChiCandidates(base, response, this.ops.getWildcardPoolCards(seatId))) {
        if (!candidates.some((item) => item.id === candidate.id)) continue;
        const consumed = new Set(plan.handCards.map((card) => card.id));
        value.chi.push({
          candidateId: candidate.id,
          discards: findListeningDiscards(
            base.filter((card) => !consumed.has(card.id)),
            kongs,
            visibleRemainingByFace,
          ),
        });
      }
    }
    this.listeningCache.set(seatId, { key, value });
    return value;
  }

  private buildClientRoomSnapshot(seatId: string) {
    const decisionView = this.buildClientDecisionView(seatId);
    return {
      ...this.buildRoomSnapshot(),
      privateHand: (this.playerHands.get(seatId) ?? []).map((card) => ({
        ...card,
        isHidden: false,
      })),
      tutorial: this.tutorial?.seatId === seatId ? { step: this.tutorial.step, track: this.tutorial.track } : null,
      listeningHints: this.buildListeningHints(seatId),
      availableActions: decisionView.availableActions,
      decisionTimer: decisionView.decisionTimer,
      roundResult: this.state.phase === "ended" ? this.lastRoundResult : null,
    };
  }

  getPrivateStateByToken(token: string): PrivateStateSnapshot | null {
    const seatId = this.seatByToken.get(token);
    if (!seatId) {
      return null;
    }
    const decisionView = this.buildClientDecisionView(seatId);
    return {
      seatId,
      roomId: this.roomId,
      privateHand: (this.playerHands.get(seatId) ?? []).map((card) => ({
        ...card,
        isHidden: false,
      })),
      tutorial: this.tutorial?.seatId === seatId ? { step: this.tutorial.step, track: this.tutorial.track } : null,
      listeningHints: this.buildListeningHints(seatId),
      availableActions: decisionView.availableActions,
      decisionTimer: decisionView.decisionTimer,
      roundResult: this.state.phase === "ended" ? this.lastRoundResult : null,
    };
  }

  private syncRoomMetadata(): void {
    // Flow unit tests exercise room methods without MatchMaker initialization.
    // A real Colyseus room receives its private listing before onCreate().
    if (!("_listing" in this)) {
      return;
    }
    void this.setMetadata({
      phase: this.state.phase,
      roomMode: this.state.roomMode,
      freshMatch: this.state.completedRounds === 0,
      matchOpen:
        this.state.roomMode === "match" &&
        this.state.phase === "waiting" &&
        this.state.players.size < this.targetSeats &&
        !this.hasDisconnectedMatchHuman(),
      hostPlayerId: this.state.hostPlayerId,
      occupiedSeats: this.playerOrder.length,
    });
  }

  private updatePublicHandCounts(): void {
    for (const [seatId, player] of this.state.players.entries()) {
      player.handCount = this.playerHands.get(seatId)?.length ?? 0;
      player.visibleGroupScore = calculateVisibleGroupScore(player);
    }
  }

  private finishWithoutDiscard(ownerId: string, tag: string): void {
    if (!this.declareNoDiscardWin(ownerId, tag)) {
      this.endRound(`${ownerId} DRAW_NO_DISCARD`);
    }
  }

  private declareNoDiscardWin(ownerId: string, tag: string): boolean {
    const hand = this.playerHands.get(ownerId) ?? [];
    const quota = this.state.players.get(ownerId)?.declaredKongs ?? 0;
    if (!this.gameSession.canWinWithoutDiscard(hand, quota)) return false;
    this.traceStep("no_discard_win", `owner=${ownerId} tag=${tag}`);
    this.endRound(`${ownerId} HU`, ownerId, []);
    return true;
  }

  /**
   * 作用：按配置输出房间阶段快照日志。
   * 关键输入/输出：输入标签；输出无返回值。
   * 副作用：写控制台日志，并在结束阶段输出胡牌统计汇总。
   */
  private logStateSnapshot(tag: string): void {
    if (!this.logEnabled || !this.shouldLogStateSnapshot()) {
      return;
    }
    const fp = `${this.state.phase}|${this.state.responsePhase}|${this.state.currentPlayerId}|${this.state.lastAction}|${this.state.deckCount}`;
    if (fp === this.lastTerminalFingerprint) {
      return;
    }
    this.lastTerminalFingerprint = fp;
    const line =
      `[${new Date().toISOString()}] ` +
      `[room:${this.roomId}] ` +
      `[${tag}] phase=${this.state.phase} response=${this.state.responsePhase} ` +
      `current=${this.state.currentPlayerId || "-"} deck=${this.state.deckCount} action=${this.state.lastAction || "-"}`;
    if (!this.roomLogCards) {
      console.log(line);
      if (this.state.phase === "ended") {
        this.logHuSummary();
      }
      return;
    }
    console.log(`${line} | players=${this.summarizeAllPlayersCards()}`);
    if (this.state.phase === "ended") {
      this.logHuSummary();
    }
  }

  private shouldLogStateSnapshot(): boolean {
    return shouldLogStateSnapshotUtil(this.stateLogMode, this.state.lastAction || "", COMPACT_STATE_ACTIONS);
  }

  private summarizeAllPlayersCards(): string {
    return summarizeAllPlayersCards(this.playerOrder, this.playerHands, this.state.players);
  }

  private getHuWildcardCount(): number {
    // Wildcards are now passed by per-seat wildcardPool in explainHuForSeat.
    return 0;
  }

  private summarizeCards(cards: Card[]): string {
    return summarizeCards(cards);
  }

  private formatTraceCard(card: Card | null | undefined): string {
    if (!card) {
      return "-";
    }
    const src = card.source ?? "upper";
    return `${card.color}:${card.type}#${card.id}@${src}`;
  }

  private traceStep(event: string, extra = ""): void {
    if (!this.traceEnabled) {
      return;
    }
    const pending = this.pendingResponse;
    const base =
      `[${new Date().toISOString()}] [room:${this.roomId}] [TRACE] ${event}` +
      ` phase=${this.state.phase}` +
      ` response=${this.state.responsePhase}` +
      ` current=${this.state.currentPlayerId || "-"}` +
      ` owner=${pending?.ownerId ?? "-"}` +
      ` responder=${this.collectiveResponderId ?? "-"}` +
      ` awaiting=${this.awaitingDiscardOwnerId ?? "-"}` +
      ` cursor=${this.collectiveCursor}/${this.collectiveQueue.length}` +
      ` deck=${this.state.deckCount}` +
      ` last=${this.state.lastAction || "-"}`;
    const cardPart = this.traceCards ? ` card=${this.formatTraceCard(pending?.card)}` : "";
    const extraPart = extra ? ` | ${extra}` : "";
    console.log(`${base}${cardPart}${extraPart}`);
  }

  /**
   * 作用：记录一次胡牌判定探针日志并累计统计。
   * 关键输入/输出：输入判定上下文；输出无返回值。
   * 副作用：更新 `huChecks*` 统计并按配置输出日志。
   */
  private logHuCheck(stage: string, seatId: string, hand: Card[], response: Card, valid: boolean): void {
    this.huChecksTotal += 1;
    if (valid) {
      this.huChecksValid += 1;
    }
    const seatStats = this.huChecksBySeat.get(seatId) ?? { total: 0, valid: 0 };
    seatStats.total += 1;
    if (valid) {
      seatStats.valid += 1;
    }
    this.huChecksBySeat.set(seatId, seatStats);

    if (!this.logEnabled || !this.huLogEnabled || this.huLogMode === "off") {
      return;
    }
    if (this.huLogMode === "success" && !valid) {
      return;
    }
    if (this.huLogMode === "fail" && valid) {
      return;
    }

    const fp = `${stage}|${seatId}|${response.id}|${response.color}:${response.type}|hand=${hand.length}|wild=${this.getHuWildcardCount()}|valid=${valid}|deck=${this.state.deckCount}|action=${this.state.lastAction}`;
    if (this.huLogDedup.has(fp)) {
      return;
    }
    this.huLogDedup.add(fp);
    if (this.huLogDedup.size > 2000) {
      this.huLogDedup.clear();
    }
    const cardsPart = this.huLogCards
      ? `|seatCards=${this.summarizeCards(hand)}|players=${this.summarizeAllPlayersCards()}`
      : "";
    console.log(`[${new Date().toISOString()}] [room:${this.roomId}] [HU_CHECK] ${fp}${cardsPart}`);
  }

  /**
   * 作用：输出当前局胡牌判定统计汇总。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：写控制台日志。
   */
  private logHuSummary(): void {
    if (!this.logEnabled) {
      return;
    }
    const seatPart = this.playerOrder
      .map((seatId) => {
        const s = this.huChecksBySeat.get(seatId) ?? { total: 0, valid: 0 };
        return `${seatId}:${s.valid}/${s.total}`;
      })
      .join(",");
    console.log(
      `[${new Date().toISOString()}] [room:${this.roomId}] [HU_SUMMARY] valid=${this.huChecksValid}/${this.huChecksTotal} bySeat=${seatPart}`,
    );
  }

  private syncAllPrivateHands(): void {
    this.updatePublicHandCounts();
    syncAllPrivateHandsFlow(this.clients, this.seatBySession, this.playerHands);
  }

  private syncClientState(client: Client): void {
    this.sendSeatInbox(client);
    const seatId = this.seatBySession.get(client.sessionId);
    if (!seatId) {
      client.send("room_snapshot", this.buildRoomSnapshot());
      return;
    }
    const token = this.findTokenBySeatId(seatId);
    if (token) {
      this.sendSessionToken(client, seatId, token, true);
    }
    client.send("room_snapshot", this.buildClientRoomSnapshot(seatId));
    this.sendAvailableActionsToClient(client, seatId);
    const hand = this.playerHands.get(seatId) ?? [];
    if (this.logEnabled) {
      console.log(
        `[sync_state] room=${this.roomId} session=${client.sessionId} seat=${seatId} phase=${this.state.phase} hand=${hand.length} actions=${this.getAvailableActions(seatId).length}`,
      );
    }
    client.send("private_hand", {
      cards: hand.map((card) => ({
        ...card,
        isHidden: false,
      })),
    });
  }

  private getNextPlayerId(playerId: string): string {
    return getNextPlayerIdOrder(this.playerOrder, playerId);
  }

  private getPreviousPlayerId(playerId: string): string {
    return getPreviousPlayerIdOrder(this.playerOrder, playerId);
  }

  private getOppositePlayerId(playerId: string): string {
    const index = this.playerOrder.indexOf(playerId);
    if (index < 0 || this.playerOrder.length === 0) {
      return this.playerOrder[0] ?? "";
    }
    return this.playerOrder[(index + Math.floor(this.playerOrder.length / 2)) % this.playerOrder.length] ?? playerId;
  }

  private prepareNextRoundSetup(winnerId: string | null, huType: "small" | "big" | null): void {
    this.nextRoundSetup = this.gameSession.prepareNextRound({
      winnerId,
      huType,
      roundDealerId: this.roundDealerId,
      playerOrder: this.playerOrder,
      hasPlayer: (seatId) => this.state.players.has(seatId),
    });
  }

  // ===== AI 与计时器 =====

  /**
   * 作用：根据当前阶段推进机器人或超时调度。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：可能安排 bot 计时器、collective 超时或广播动作面板。
   */
  private clearPresentation(): void {
    if (this.presentationTimer) clearTimeout(this.presentationTimer);
    this.presentationTimer = null;
    this.pendingPresentationEnd = null;
    this.state.presentationUntil = 0;
    this.state.tableTransitionsJson = "[]";
  }

  private recordTableTransition(kind: TableTransition["kind"], moves: TableTransition["moves"]): void {
    const actor = kind === "draw" ? this.pendingResponse?.ownerId : moves[0]?.from.playerId ?? moves[0]?.to.playerId;
    const action = kind === "draw" ? "ZHUA" : kind === "discard" ? "DISCARD" : "PASS";
    appendTableTransition(this.state, kind, moves, `${actor ?? ""} ${action}`, Date.now(), this.clients.length > 0);
    this.clearBotTimer();
    this.clearCollectiveTimer();
  }

  private recordMeld(ownerId: string, response: Card, before: Card[], kind: "meld" | "hu" = "meld", action = "CHI"): void {
    const remaining = new Set((this.playerHands.get(ownerId) ?? []).map((card) => card.id));
    const handCards = kind === "hu" ? before : before.filter((card) => !remaining.has(card.id));
    const from: TableLocation = this.state.responsePhase === "local_upper"
      ? { zone: "flow", playerId: this.state.pollOriginPlayerId } : { zone: "center" };
    const to: TableLocation = { zone: "meld", playerId: ownerId };
    appendTableTransition(this.state, kind, [
      { card: response, from, to },
      ...handCards.filter((card) => card.id !== response.id).map((card) => ({ card, from: { zone: "hand" as const, playerId: ownerId }, to })),
    ], `${ownerId} ${kind === "hu" ? "HU" : action}`, Date.now(), this.clients.length > 0);
    this.clearBotTimer();
    this.clearCollectiveTimer();
  }

  private waitForPresentation(): boolean {
    const remaining = this.state.presentationUntil - Date.now();
    if (remaining <= 0) return false;
    if (!this.presentationTimer) {
      this.presentationTimer = setTimeout(() => {
        this.presentationTimer = null;
        this.tickBots();
      }, remaining);
    }
    this.broadcastAvailableActions();
    return true;
  }

  private tickBots(): void {
    if (this.state.phase === "declaring" && this.declareIntroTimer) {
      this.broadcastAvailableActions();
      return;
    }
    if (this.waitForPresentation()) return;
    if (this.pendingPresentationEnd) {
      const end = this.pendingPresentationEnd;
      this.pendingPresentationEnd = null;
      this.endRound(end.lastAction, end.winnerId, end.groups);
      return;
    }
    const pending = this.pendingResponse;
    // The collective result is final during the delayed local handoff. A
    // reconnect or autoplay toggle may cancel the timer and change lastAction.
    if (pending && this.state.phase === "playing" && this.state.responsePhase === "collective" &&
        pending.collectiveResolved) {
      this.clearCollectiveTimer();
      this.enterOwnerLocalPhaseAfterNoResponse(pending.ownerId);
      return;
    }
    const plan = this.gameSession.planBots({
      hasPending: !!pending,
      phase: this.state.phase,
      responsePhase: this.state.responsePhase,
      collectiveResponderId: this.collectiveResponderId,
      pendingOwnerId: pending?.ownerId ?? "",
      hasCollectiveTimer: !!this.collectiveTimer,
      isBot: (seatId) => this.botIds.has(seatId),
    });
    this.traceStep("tick_bots", `plan=${plan} pending=${pending ? "yes" : "no"}`);
    if (plan === "clear_and_broadcast") {
      this.clearBotTimer();
      this.clearCollectiveTimer();
      this.broadcastAvailableActions();
      return;
    }
    if (plan === "start_collective") {
      this.startCollectivePolling();
      return;
    }
    if (plan === "schedule_bot_collective") {
      // Taking over after a confirmed Pass must not replace that choice.
      if (this.collectiveResponderId && pending?.collectives.has(this.collectiveResponderId)) {
        this.scheduleCollectiveTimeout(undefined, true);
        this.broadcastAvailableActions();
        return;
      }
      this.clearCollectiveTimer();
      this.scheduleBotStep();
      this.broadcastAvailableActions();
      return;
    }
    if (plan === "schedule_collective_timeout") {
      this.scheduleCollectiveTimeout();
      this.broadcastAvailableActions();
      return;
    }
    if (plan === "schedule_bot_owner") {
      this.clearCollectiveTimer();
      this.scheduleBotStep();
      this.broadcastAvailableActions();
      return;
    }
    this.broadcastAvailableActions();
  }

  private clearBotTimer(): void {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  private clearCollectiveTimer(): void {
    if (this.collectiveTimer) {
      clearTimeout(this.collectiveTimer);
      this.collectiveTimer = null;
    }
    this.state.responseEndsAt = 0;
  }

  private resetCollectivePolling(): void {
    this.clearCollectiveTimer();
    this.collectiveQueue = [];
    this.collectiveCursor = 0;
    this.collectiveResponderId = null;
    this.state.activeResponderId = "";
    this.state.pendingReceiverId = "";
    this.collectiveResponseEndsAt = 0;
  }

  /**
   * 作用：启动 collective 轮询（构队列并进入 advance）。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：重置轮询游标、设置 activeResponder，并调度下一步。
   */
  private startCollectivePolling(): void {
    const pending = this.pendingResponse;
    if (pending && this.state.responsePhase === "collective") {
      const kind = pending.card.source === "draw" ? "draw" : "discard";
      const alreadyRecorded = readTableTransitions(this.state.tableTransitionsJson).some((event) =>
        event.round === this.state.completedRounds + 1 && event.kind === kind && event.moves.some((move) => move.card.id === pending.card.id));
      if (!alreadyRecorded) this.recordTableTransition(kind, [{ card: pending.card,
        from: kind === "draw" ? { zone: "deck" } : { zone: "hand", playerId: pending.ownerId }, to: { zone: "center" } }]);
    }
    if (this.waitForPresentation()) return;
    if (this.collectiveResponseEndsAt === 0) {
      // 一轮全局响应只创建一次共享截止点。轮询到哪位、谁有无可响应动作，
      // 都不能重新续时。本轮时长本身允许透露是否有真人响应资格。
      const responseWindowMs = this.currentCollectiveResponseWindowMs();
      this.collectiveResponseEndsAt = Date.now() + responseWindowMs;
      this.responseTimerTotalMs = responseWindowMs;
      this.responseDecisionWindowId += 1;
    }
    this.traceStep("start_collective_polling");
    this.gameSession.startCollective({
      pending: this.pendingResponse,
      responsePhase: this.state.responsePhase,
      pollOriginPlayerId: this.state.pollOriginPlayerId,
      setLoopStageGlobal: () => {
        this.state.loopStage = "global_poll";
      },
      setPollOriginPlayerId: (id) => {
        this.state.pollOriginPlayerId = id;
      },
      clearBotTimer: () => this.clearBotTimer(),
      clearCollectiveTimer: () => this.clearCollectiveTimer(),
      setQueue: (queue) => {
        this.collectiveQueue = queue;
      },
      getOrder: (pending) => this.getCollectiveOrder(pending as PendingResponse),
      resetCursorAndResponder: () => {
        this.collectiveCursor = 0;
        this.collectiveResponderId = null;
      },
      advance: () => this.advanceCollectivePolling(),
      resetAndBroadcast: () => {
        this.resetCollectivePolling();
        this.broadcastAvailableActions();
      },
    });
  }

  /**
   * 作用：按当前 pending 构造 collective 顺序。
   * 关键输入/输出：输入 pending；输出轮询 seatId 列表。
   * 副作用：无。
   */
  private getCollectiveOrder(pending: PendingResponse): string[] {
    return getCollectiveOrder(this.playerOrder, pending);
  }

  /**
   * 作用：为当前 collective 响应者设置超时自动 pass。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：设置 `collectiveTimer`，超时后写入 pass 并推进游标。
   */
  private scheduleCollectiveTimeout(
    timeoutOverrideMs?: number,
    preserveDecisionWindow = false,
  ): void {
    const isCollectivePhase = this.state.responsePhase === "collective";
    const baseTimeoutMs = isCollectivePhase ? this.responseTimerTotalMs || this.collectiveResponseWindowMs || 3_000 : this.localTimeoutMs;
    const collectiveRemainingMs = Math.max(0, this.collectiveResponseEndsAt - Date.now());
    const timeoutMs = Math.max(
      1,
      isCollectivePhase
        ? Math.min(timeoutOverrideMs ?? collectiveRemainingMs, collectiveRemainingMs || 1)
        : timeoutOverrideMs ?? baseTimeoutMs,
    );
    this.clearCollectiveTimer();
    if (!preserveDecisionWindow) {
      this.responseTimerTotalMs = baseTimeoutMs;
      this.responseDecisionWindowId += 1;
    }
    const decisionSeatId = isCollectivePhase ? this.collectiveResponderId ?? "" : this.pendingResponse?.ownerId ?? "";
    // A practice poll has no shared deadline. While the human reconnects,
    // takeover owns the grace period; a zero-length poll must not auto-pass.
    if (isCollectivePhase && this.state.roomMode === "practice" && decisionSeatId &&
        !this.state.players.get(decisionSeatId)?.connected && !this.botIds.has(decisionSeatId)) {
      return;
    }
    if (decisionSeatId && this.isPracticeDecisionUntimed(decisionSeatId)) {
      this.responseTimerTotalMs = 0;
      this.state.responseEndsAt = 0;
      this.traceStep(
        "practice_human_untimed",
        `phase=${this.state.responsePhase} seat=${decisionSeatId} awaiting=${this.awaitingDiscardOwnerId ?? "-"}`,
      );
      return;
    }
    this.state.responseEndsAt = isCollectivePhase
      ? this.collectiveResponseEndsAt
      : Date.now() + timeoutMs;
    this.traceStep(
      "schedule_collective_timeout",
      `phase=${this.state.responsePhase} ms=${timeoutMs} awaiting=${this.awaitingDiscardOwnerId ?? "-"}`,
    );
    this.collectiveTimer = setTimeout(() => {
      this.collectiveTimer = null;
      const pending = this.pendingResponse;
      if (!pending || this.state.phase !== "playing") {
        this.traceStep("collective_timeout_skip");
        return;
      }
      if (this.state.responsePhase === "collective") {
        if (Date.now() < this.collectiveResponseEndsAt) {
          this.scheduleCollectiveTimeout(
            Math.max(1, this.collectiveResponseEndsAt - Date.now()),
            true,
          );
          return;
        }
        // 共享窗口到点后一次性补齐未响应座位，不能再逐家各开 30 秒。
        // 真人可能占住整个隐私窗口，排在其后的机器人尚未轮到。这里只补真人
        // 超时的过，机器人使用与正常轮询相同的候选与策略，最后统一裁决。
        for (const seatId of this.collectiveQueue) {
          if (!pending.collectives.has(seatId)) {
            pending.collectives.set(seatId, this.botIds.has(seatId)
              ? this.chooseBotResponse(seatId, pending.card, this.getAvailableActions(seatId, true))
              : { action: "pass" });
          }
        }
        this.collectiveCursor = this.collectiveQueue.length;
        this.collectiveResponderId = null;
        this.state.activeResponderId = "";
        this.collectiveResponseEndsAt = 0;
        this.traceStep("collective_window_expired");
        this.resolveCollectivePhase();
        return;
      }

      const ownerId = pending.ownerId;
      if (this.state.responsePhase === "local_upper") {
        this.traceStep("local_timeout_pass_upper", `owner=${ownerId}`);
        this.executeGrab(ownerId);
        this.state.lastAction = `${ownerId} TIMEOUT_PASS`;
        return;
      }

      if (this.state.responsePhase === "local_draw") {
        const idleAction = this.gameSession.resolveLocalDrawIdle(this.awaitingDiscardOwnerId === ownerId, pending.card);
        if (idleAction === "discard") {
          this.traceStep("local_timeout_discard", `owner=${ownerId}`);
          this.discardFromAndCollective(ownerId);
          this.state.lastAction = `${ownerId} TIMEOUT_DISCARD`;
          return;
        }
        if (idleAction === "retain_special") {
          this.traceStep("local_timeout_retain_special", `owner=${ownerId}`);
          this.retainPendingSpecial(ownerId);
          return;
        }
        this.traceStep("local_timeout_pass_draw", `owner=${ownerId}`);
        this.executePassToNext(ownerId);
        this.state.lastAction = `${ownerId} TIMEOUT_PASS`;
        return;
      }

      this.traceStep("collective_timeout_skip", `phase=${this.state.responsePhase}`);
    }, timeoutMs);
  }

  /**
   * 作用：推进 collective 轮询到下一响应者或决议完成。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：更新 responder/cursor/currentPlayer，并触发 bot/超时调度。
   */
  private advanceCollectivePolling(): void {
    this.traceStep("advance_collective_polling:begin");
    this.gameSession.advanceCollective({
      pending: this.pendingResponse,
      hasResponded: (seatId) => this.pendingResponse?.collectives.has(seatId) ?? false,
      responsePhase: this.state.responsePhase,
      clearBotTimer: () => this.clearBotTimer(),
      clearCollectiveTimer: () => this.clearCollectiveTimer(),
      queue: this.collectiveQueue,
      cursor: this.collectiveCursor,
      hasActionBeyondPass: (seatId) => this.hasCollectiveActionBeyondPass(seatId),
      collectiveRemainingMs: (seatId) => this.collectiveResponseRemainingMsForSeat(seatId),
      setCollectivePass: (seatId) => {
        this.pendingResponse?.collectives.set(seatId, { action: "pass" });
      },
      setCursor: (cursor) => {
        this.collectiveCursor = cursor;
      },
      setResponder: (responderId) => {
        this.collectiveResponderId = responderId;
      },
      isBot: (seatId) => this.botIds.has(seatId),
      scheduleBotStep: () => this.scheduleBotStep(),
      scheduleCollectiveTimeout: (timeoutOverrideMs) =>
        this.scheduleCollectiveTimeout(timeoutOverrideMs, true),
      broadcastAvailableActions: () => this.broadcastAvailableActions(),
      clearResponseEndsAt: () => {
        this.state.responseEndsAt = 0;
      },
      resolveCollectivePhase: () => this.resolveCollectivePhase(),
      resetAndBroadcast: () => {
        this.resetCollectivePolling();
        this.broadcastAvailableActions();
      },
    });
    this.traceStep("advance_collective_polling:end");
  }

  /**
   * 作用：安排下一次机器人思考步进。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：设置 `botTimer` 或立即执行 `runBotStepNow`。
   */
  private scheduleBotStep(): void {
    const isCollective = this.state.responsePhase === "collective";
    if (isCollective && this.state.roomMode === "practice") {
      this.runBotStepNow();
      return;
    }
    const minDelayMs = isCollective ? this.botCollectiveThinkMinMs : this.botThinkMinMs;
    const maxDelayMs = isCollective ? this.botCollectiveThinkMaxMs : this.botThinkMaxMs;
    if (maxDelayMs <= 0) {
      this.traceStep("schedule_bot_step:immediate");
      this.runBotStepNow();
      return;
    }
    if (this.botTimer) {
      this.traceStep("schedule_bot_step:already_scheduled");
      return;
    }
    const delayMs = this.randomBotThinkDelayMs(minDelayMs, maxDelayMs);
    this.traceStep("schedule_bot_step", `phase=${isCollective ? "collective" : "local"} delayMs=${delayMs}`);
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      this.traceStep("bot_step_timer_fire");
      this.runBotStepNow();
    }, delayMs);
  }

  private randomBotThinkDelayMs(minDelayMs = this.botThinkMinMs, maxDelayMs = this.botThinkMaxMs): number {
    if (maxDelayMs <= minDelayMs) {
      return minDelayMs;
    }
    return minDelayMs + Math.floor(Math.random() * (maxDelayMs - minDelayMs + 1));
  }

  private chooseBotResponse(seatId: string, pendingCard: Card, actions: AvailableActionEntry[]) {
    return this.gameSession.chooseBotAction({
      hand: this.playerHands.get(seatId) ?? [],
      pendingCard,
      actions,
      visibleCards: this.buildBotVisibleCards(),
      strength: this.state.players.get(seatId)?.botStrength ?? 50,
    });
  }

  /**
   * 作用：立即执行一次机器人动作。
   * 关键输入/输出：无入参；输出无返回值。
   * 副作用：可能写入动作选择、推进轮询或触发本地动作。
   */
  private runBotStepNow(): void {
    const pending = this.pendingResponse;
    if (!pending) {
      this.traceStep("run_bot_step_skip:no_pending");
      this.broadcastAvailableActions();
      return;
    }
    this.traceStep("run_bot_step", `owner=${pending.ownerId} responder=${this.collectiveResponderId ?? "-"}`);
    this.gameSession.runBot({
      phase: this.state.phase,
      responsePhase: this.state.responsePhase,
      pendingOwnerId: pending.ownerId,
      pendingCard: pending.card,
      collectiveResponderId: this.collectiveResponderId,
      isBot: (seatId) => this.botIds.has(seatId),
      awaitingDiscardOwnerId: this.awaitingDiscardOwnerId,
      getAvailableActions: (seatId) => this.getAvailableActions(seatId),
      chooseAction: (seatId, actions) => this.chooseBotResponse(seatId, pending.card, actions),
      chooseDiscardCardId: (seatId) =>
        this.gameSession.chooseBotDiscard({
          hand: this.playerHands.get(seatId) ?? [],
          visibleCards: this.buildBotVisibleCards(),
          declaredKongs: this.state.players.get(seatId)?.declaredKongs ?? 0,
          enforceDeclaredKans: this.gameSession.rules.enforceDeclaredKans,
          strength: this.state.players.get(seatId)?.botStrength ?? 50,
        })?.id ?? null,
      setCollectiveChoice: (seatId, choice) => this.acceptBotCollectiveChoice(seatId, choice),
      advanceCollectivePolling: () => this.advanceCollectivePolling(),
      broadcastAvailableActions: () => this.broadcastAvailableActions(),
      discardFromAndCollective: (ownerId, cardId) => this.discardFromAndCollective(ownerId, cardId),
      executeEat: (ownerId, candidateId) => this.executeEat(ownerId, candidateId),
      retainPendingSpecial: (ownerId) => this.retainPendingSpecial(ownerId),
      executeGrab: (ownerId) => this.executeGrab(ownerId),
      executePassToNext: (ownerId) => this.executePassToNext(ownerId),
    });
  }

  /**
   * 作用：记录机器人在全局响应中的选择，并复用真人的即时优先级裁决。
   * 返回 true 表示裁决器已经接管后续推进，调用方不得再推进旧游标。
   */
  private acceptBotCollectiveChoice(
    seatId: string,
    choice: { action: ActionType; candidateId?: string },
  ): boolean {
    this.pendingResponse?.collectives.set(seatId, choice);
    this.collectiveCursor += 1;
    return this.isCollectiveInterruptAction(choice.action) && this.tryResolveCollectiveInterrupt();
  }

  private buildBotVisibleCards(): Card[] {
    const visibleById = new Map<string, Card>();
    const addVisible = (card: Card) => {
      if (card.id) {
        visibleById.set(card.id, { ...card });
      }
    };
    for (const card of this.publicGeneralPool) {
      addVisible(card);
    }
    for (const card of this.state.publicDiscardPile) {
      addVisible(this.ops.toPlainCard(card));
    }
    for (const player of this.state.players.values()) {
      for (const area of [player.discardPile, player.exposedArea, player.generalArea, player.fishArea]) {
        for (const card of area) {
          addVisible(this.ops.toPlainCard(card));
        }
      }
    }
    return [...visibleById.values()];
  }

  // ===== 调试场景 =====

  /**
   * 作用：应用预置调试场景以复现特定流程分支。
   * 关键输入/输出：输入 seatId 与场景名；输出是否成功。
   * 副作用：覆盖局部状态并触发轮询/机器人推进。
   */
  private applyDebugScenario(seatId: string, scenario: string): boolean {
    this.clearPresentation();
    // A scenario replaces the live decision window. Cancel callbacks queued by
    // the randomly chosen opening player first, otherwise a bot step can race
    // the injected state and make browser regressions nondeterministic.
    this.clearBotTimer();
    this.clearDeclareTimer();
    this.clearDeclareIntroTimer();
    this.clearCollectiveTimer();
    return applyDebugScenarioFlow(
      {
        state: this.state,
        playerHands: this.playerHands,
        playerOrder: this.playerOrder,
        publicGeneralPool: this.publicGeneralPool,
        nextDebugSeq: () => ++this.debugSeq,
        enterDiscardStage: (seatId, tag) => this.enterDiscardStage(seatId, tag),
        getNextPlayerId: (playerId) => this.getNextPlayerId(playerId),
        setPendingResponse: (value) => {
          this.pendingResponse = value;
        },
        getPendingResponse: () => this.pendingResponse,
        toSchemaCard: (card, isResponseCard, source) => this.ops.toSchemaCard(card, isResponseCard, source),
        setDealerCard: (card) => {
          this.dealerCard = { ...card };
          // Mutate the existing nested Schema so connected clients receive a
          // field patch even when a debug scenario replaces an already
          // published dealer card. Replacing the Schema object can leave an
          // older card visible until another full state sync.
          this.state.dealerCard.id = card.id;
          this.state.dealerCard.color = card.color;
          this.state.dealerCard.type = card.type;
          this.state.dealerCard.source = card.source ?? "upper";
          this.state.dealerCard.isResponseCard = false;
        },
        setResponseCard: (card, source) => this.ops.setResponseCard(card, source),
        clearAwaitingDiscardOwner: () => {
          this.awaitingDiscardOwnerId = null;
        },
        updatePublicHandCounts: () => this.updatePublicHandCounts(),
        syncAllPrivateHands: () => this.syncAllPrivateHands(),
        resetCollectivePolling: () => this.resetCollectivePolling(),
        broadcastAvailableActions: () => this.broadcastAvailableActions(),
        startCollectivePolling: () => this.startCollectivePolling(),
        tickBots: () => this.tickBots(),
        setCollectiveResponseWindowMs: (delayMs) => {
          this.collectiveResponseWindowMs = Math.min(10_000, Math.max(0, Math.trunc(delayMs)));
        },
        endRound: (lastAction, winnerId, groups) => this.endRound(lastAction, winnerId, groups),
      },
      seatId,
      scenario,
    );
  }

}
