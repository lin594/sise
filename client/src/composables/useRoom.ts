import { productVisitId, setOfflinePracticeAnalyticsDisabled } from "@/utils/productAnalytics";
import { usePracticeStorage } from "@/utils/practiceStorage";
import type { FriendSeatCommand, FriendSeatInbox } from "@game-core/friend-seats";
import { OfflinePracticeSession } from "@game-core/offline-practice-session";
import { isTutorialStep, isTutorialTrack, type TutorialView } from "@game-core/tutorial";
import { sessionAudioMuted } from "@/composables/sessionAudio";
import "@/config/browser-transport";
import type { ListeningHints } from "@/types/game";
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import { Client, ErrorCode, MatchMakeError, Protocol, Room } from "@colyseus/sdk";
import type {
  ActionFeedback,
  ActionCandidate,
  ActionRequest,
  ActionSendResult,
  ActionType,
  AvailableAction,
  Card,
  DecisionTimerState,
  ParsedActionLog,
  PlayerState,
  RoomStateSnapshot,
  RoomConnectionState,
  RoundResultPayload,
  SessionTokenPayload,
} from "@/types/game";
import { sortHandCards } from "@/utils/cardSort";
import { getCardAccessibleText } from "@/utils/cardText";
import { actionHistoryText, parseActionDescriptor } from "@/utils/actionHistory";
import { BACKEND_HTTP_URL, BACKEND_WS_URL } from "@/config/backend";
import { apiErrorMessage, retryAfterMilliseconds } from "@/utils/http";
import { isPrivateHandSynchronized } from "@/utils/privateHandReadiness";
import { ensureGuestProfileToken } from "@/composables/useGuestProfile";
import { quickPhraseWindowMs, quickPhrases } from "@/generated/quickPhrases";
import {
  readStoredValue,
  removeStoredValue,
  withSafeBrowserStorage,
  writeStoredValue,
} from "@/utils/safeStorage";

const WS_URL = BACKEND_WS_URL;
const HTTP_URL = BACKEND_HTTP_URL;
const MAX_RECONNECT_DELAY_MS = 15000;
const RESTORED_NOTICE_MS = 6000;
const ACTION_RECEIPT_WAIT_MS = 2500;
const ACTION_SLOW_MS = 1200;
const ACTION_PROBE_TIMEOUT_MS = 2000;
const ACTION_STATE_WAIT_MS = 4000;
const ACTION_REJECTED_VISIBLE_MS = 3600;
const CONNECTION_PROBE_INTERVAL_MS = 4000;
const CONNECTION_PROBE_TIMEOUT_MS = 7000;
const QUICK_PHRASE_MUTE_KEY = "sise_quick_phrase_muted";
// iOS 和部分内嵌浏览器需要在用户手势中先解锁媒体播放。这里必须使用真正的静音素材，
// 不能拿第一条互动语音静音试播，否则个别内核会在切换 muted 状态时把它短暂播出来。
const QUICK_PHRASE_PRIMER_URL =
  "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";
const QUICK_PHRASES_BY_ID = new Map(quickPhrases.map((phrase) => [phrase.id, phrase]));
const MATCH_REPLAY_CLOSED = 4111;

const TERMINAL_ROOM_CLOSE_MESSAGES: Readonly<Record<number, string>> = {
  4100: "原座位已经失效，或牌局已不再接受加入。系统已停止自动恢复。",
  4101: "房间已经坐满，无法恢复原座位。系统已停止自动恢复。",
  4102: "这个座位已在其他窗口恢复。本页面已停止重连，避免重复抢占座位。",
  4103: "原座位已经不存在，无法继续恢复。系统已停止自动恢复。",
  4104: "你已被移出房间。系统已停止自动恢复。",
  4105: "牌局已经开始，未入座的访问已结束。系统已停止自动恢复。",
  4106: "这是单人练习房，已有玩家在练习。请返回玩法选择重新开始。",
  4110: "房主已解散本桌，大家已返回模式选择。",
};

function terminalJoinFailureMessage(error: unknown): string | null {
  const code =
    error instanceof MatchMakeError
      ? error.code
      : Number((error as { code?: unknown } | null)?.code);
  if (TERMINAL_ROOM_CLOSE_MESSAGES[code]) {
    return TERMINAL_ROOM_CLOSE_MESSAGES[code];
  }
  if (code === ErrorCode.MATCHMAKE_INVALID_ROOM_ID || code === ErrorCode.MATCHMAKE_EXPIRED) {
    return "原牌局已经结束或被回收。系统已停止自动恢复，请返回玩法选择重新开始。";
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/room[^\n]*(?:not found|expired|disposed)|invalid room/i.test(message)) {
    return "原牌局已经结束或被回收。系统已停止自动恢复，请返回玩法选择重新开始。";
  }
  return null;
}

type ConnectOptions = {
  nameOverride?: string;
  roomId?: string;
  playerToken?: string;
  hostKey?: string;
  forceNew?: boolean;
  reconnecting?: boolean;
  preserveState?: boolean;
  matchmaking?: boolean;
  freshMatch?: true;
  exposeRoomIdInUrl?: boolean;
};

function generateLocalPlayerToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  const encoded = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `pt_${encoded}`;
}

function asCardArray(input: unknown): Card[] {
  const isCard = (x: any): x is Card =>
    x &&
    typeof x === "object" &&
    typeof x.id === "string" &&
    typeof x.color === "string" &&
    typeof x.type === "string" &&
    x.id.length > 0 &&
    x.type.length > 0;

  const collectIterable = (iter: Iterable<unknown>) => Array.from(iter).filter(isCard);

  if (Array.isArray(input)) {
    return (input as unknown[]).filter(isCard);
  }
  if (input && typeof input === "object" && Array.isArray((input as { cards?: unknown[] }).cards)) {
    return ((input as { cards: unknown[] }).cards ?? []).filter(isCard);
  }
  if (input && typeof input === "object" && Array.isArray((input as { items?: unknown[] }).items)) {
    return ((input as { items: unknown[] }).items ?? []).filter(isCard);
  }
  if (input && typeof (input as any).toArray === "function") {
    const out = ((input as any).toArray() as unknown[]).filter(isCard);
    if (out.length > 0) {
      return out;
    }
  }
  if (input && typeof (input as any).length === "number") {
    const raw = input as any;
    const out: Card[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      if (isCard(raw[i])) {
        out.push(raw[i]);
      }
    }
    if (out.length > 0 || raw.length === 0) {
      return out;
    }
  }
  if (input && typeof (input as any).forEach === "function") {
    const out: Card[] = [];
    (input as any).forEach((value: unknown) => {
      if (isCard(value)) {
        out.push(value);
      }
    });
    if (out.length > 0) {
      return out;
    }
  }
  if (input && typeof (input as any)[Symbol.iterator] === "function") {
    const out = collectIterable(input as Iterable<unknown>);
    if (out.length > 0) {
      return out;
    }
  }
  if (input && typeof input === "object" && (input as any).$items) {
    const items = Object.values((input as any).$items as Record<string, unknown>).filter(isCard);
    if (items.length > 0) {
      return items;
    }
  }
  if (input && typeof input === "object") {
    return Object.values(input as Record<string, unknown>).filter(isCard);
  }
  return [];
}

function asCard(input: unknown): Card | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const raw = input as any;
  if (typeof raw.id !== "string" || typeof raw.color !== "string" || typeof raw.type !== "string") {
    return null;
  }
  if (!raw.id || !raw.type) {
    return null;
  }
  const source = raw.source === "draw" || raw.source === "upper" ? raw.source : undefined;
  return {
    id: raw.id,
    color: raw.color,
    type: raw.type,
    source,
    isResponseCard: Boolean(raw.isResponseCard),
  };
}

function asNumberArray(input: unknown): number[] {
  if (Array.isArray(input)) {
    return input.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
  }
  if (input && typeof (input as any).toArray === "function") {
    return ((input as any).toArray() as unknown[])
      .map((x) => Number(x))
      .filter((x) => Number.isFinite(x) && x > 0);
  }
  if (input && typeof (input as any).forEach === "function") {
    const out: number[] = [];
    (input as any).forEach((value: unknown) => {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) {
        out.push(n);
      }
    });
    return out;
  }
  if (input && typeof input === "object") {
    return Object.values(input as Record<string, unknown>)
      .map((x) => Number(x))
      .filter((x) => Number.isFinite(x) && x > 0);
  }
  return [];
}

function asStringArray(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input.map((x) => String(x ?? "")).filter(Boolean);
  }
  if (input && typeof (input as any).toArray === "function") {
    return ((input as any).toArray() as unknown[]).map((x) => String(x ?? "")).filter(Boolean);
  }
  if (input && typeof (input as any).forEach === "function") {
    const out: string[] = [];
    (input as any).forEach((value: unknown) => {
      const next = String(value ?? "");
      if (next) {
        out.push(next);
      }
    });
    return out;
  }
  if (input && typeof input === "object") {
    return Object.values(input as Record<string, unknown>).map((x) => String(x ?? "")).filter(Boolean);
  }
  return [];
}

function normalizePlayer(raw: any): PlayerState {
  return {
    clientId: String(raw?.clientId ?? ""),
    seatIndex: Number(raw?.seatIndex ?? -1),
    name: String(raw?.name ?? ""),
    handCount: Number(raw?.handCount ?? 0),
    visibleGroupScore: Math.max(0, Number(raw?.visibleGroupScore ?? 0)),
    declaredKongs: Number(raw?.declaredKongs ?? 0),
    declarationStep: raw?.declarationStep === "kong" || raw?.declarationStep === "done"
      ? raw.declarationStep
      : "fish",
    pendingFishGroupSizes: asNumberArray(raw?.pendingFishGroupSizes),
    declaredReady: Boolean(raw?.declaredReady),
    lobbyReady: Boolean(raw?.lobbyReady),
    occupancyId: typeof raw?.occupancyId === "string" ? raw.occupancyId : undefined,
    settlementAccepted: Boolean(raw?.settlementAccepted),
    isBot: Boolean(raw?.isBot),
    isAutoPlay: Boolean(raw?.isAutoPlay),
    isConfiguredBot: Boolean(raw?.isConfiguredBot),
    botStrength: Math.max(0, Math.min(100, Number(raw?.botStrength ?? 50))),
    cumulativeScore: Number(raw?.cumulativeScore ?? 0),
    connected: Boolean(raw?.connected),
    discardPile: asCardArray(raw?.discardPile),
    exposedArea: asCardArray(raw?.exposedArea),
    exposedGroupSizes: asNumberArray(raw?.exposedGroupSizes),
    exposedGroupKinds: asStringArray(raw?.exposedGroupKinds),
    generalArea: asCardArray(raw?.generalArea),
    wildcardPool: asCardArray(raw?.wildcardPool),
    fishArea: asCardArray(raw?.fishArea),
  };
}

function normalizeSnapshot(next: unknown): RoomStateSnapshot {
  // Access Proxy properties directly without calling toJSON() to avoid circular reference
  const rawState = next as any;

  const rawPlayers = rawState?.players;
  const normalizedPlayers: PlayerState[] = [];
  if (Array.isArray(rawPlayers)) {
    normalizedPlayers.push(...rawPlayers.map((value) => normalizePlayer(value)));
  } else if (rawPlayers && typeof rawPlayers.forEach === "function") {
    rawPlayers.forEach((value: unknown) => {
      normalizedPlayers.push(normalizePlayer(value));
    });
  } else if (rawPlayers && typeof rawPlayers === "object") {
    normalizedPlayers.push(
      ...Object.values(rawPlayers as Record<string, unknown>).map((value) => normalizePlayer(value)),
    );
  }
  normalizedPlayers.sort((left, right) => {
    const leftSeat = Number.isInteger(left.seatIndex) && left.seatIndex >= 0
      ? left.seatIndex
      : Number.MAX_SAFE_INTEGER;
    const rightSeat = Number.isInteger(right.seatIndex) && right.seatIndex >= 0
      ? right.seatIndex
      : Number.MAX_SAFE_INTEGER;
    return leftSeat - rightSeat || left.clientId.localeCompare(right.clientId);
  });

  return {
    roomId: typeof rawState?.roomId === "string" ? rawState.roomId : undefined,
    stateRevision: Math.max(0, Number(rawState?.stateRevision ?? 0) || 0),
    tablePresentationVersion: rawState?.tablePresentationVersion || (typeof rawState?.tableTransitionsJson === "string" ? 1 : undefined),
    tableTransitions: Array.isArray(rawState?.tableTransitions) ? rawState.tableTransitions : JSON.parse(rawState?.tableTransitionsJson || "[]"),
    presentationUntil: Number(rawState?.presentationUntil ?? 0),
    presentationClockOffsetMs: rawState?.serverNow ? Number(rawState.serverNow) - Date.now() : 0,
    roomMode: rawState?.roomMode === "friends" || rawState?.roomMode === "match"
      ? rawState.roomMode
      : "practice",
    scoringMode: rawState?.scoringMode === "cumulative" ? "cumulative" : "single",
    completedRounds: Math.max(0, Number(rawState?.completedRounds ?? 0)),
    phase: String(rawState?.phase ?? ""),
    matchStartsAt: Math.max(0, Number(rawState?.matchStartsAt ?? 0)),
    matchReplayEndsAt: Math.max(0, Number(rawState?.matchReplayEndsAt ?? 0)),
    hostPlayerId: String(rawState?.hostPlayerId ?? ""),
    dealerId: String(rawState?.dealerId ?? ""),
    dealerPickerId: String(rawState?.dealerPickerId ?? ""),
    previousWinnerId: String(rawState?.previousWinnerId ?? ""),
    previousWinnerName: String(rawState?.previousWinnerName ?? ""),
    previousHuType: String(rawState?.previousHuType ?? ""),
    currentPlayerId: String(rawState?.currentPlayerId ?? ""),
    currentTurnPlayerId: String(rawState?.currentTurnPlayerId ?? ""),
    previousPlayerId: String(rawState?.previousPlayerId ?? ""),
    pollOriginPlayerId: String(rawState?.pollOriginPlayerId ?? ""),
    activeResponderId: String(rawState?.activeResponderId ?? ""),
    pendingReceiverId: String(rawState?.pendingReceiverId ?? ""),
    responsePhase: normalizeResponsePhase(String(rawState?.responsePhase ?? "")),
    responseEndsAt: Number(rawState?.responseEndsAt ?? 0),
    lastAction: String(rawState?.lastAction ?? ""),
    deckCount: Number(rawState?.deckCount ?? 0),
    isMoCard: Boolean(rawState?.isMoCard),
    targetCard: asCard(rawState?.targetCard),
    responseCard: asCard(rawState?.responseCard),
    dealerCard: asCard(rawState?.dealerCard),
    publicDiscardPile: asCardArray(rawState?.publicDiscardPile),
    publicGeneralPool: asCardArray(rawState?.publicGeneralPool),
    declareEndsAt: Number(rawState?.declareEndsAt ?? 0),
    players: normalizedPlayers,
  };
}

function normalizeAction(action: string): ActionType | null {
  if (action === "open") {
    return "kai";
  }
  if (action === "eat") {
    return "chi";
  }
  if (action === "grab" || action === "zhua") {
    return "pass";
  }
  if (action === "hu" || action === "kai" || action === "peng" || action === "chi" || action === "pass") {
    return action;
  }
  return null;
}

function normalizeCandidate(raw: any): ActionCandidate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const action = normalizeAction(String(raw.action ?? ""));
  if (action !== "kai" && action !== "peng" && action !== "chi") {
    return null;
  }
  const id = String(raw.id ?? "").trim();
  if (!id) {
    return null;
  }
  const sourceRaw = String(raw.source ?? "");
  const source: ActionCandidate["source"] =
    sourceRaw === "hand+pool" ? sourceRaw : "hand";
  const cardIds = Array.isArray(raw.cardIds) ? raw.cardIds.map((x: unknown) => String(x)).filter(Boolean) : [];
  const kind = typeof raw.kind === "string" ? raw.kind : undefined;
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : action.toUpperCase();
  return {
    id,
    action,
    kind,
    cardIds,
    source,
    title,
  };
}

function normalizeAvailableActions(input: unknown): AvailableAction[] {
  const rawInput =
    input && typeof input === "object" && Array.isArray((input as { items?: unknown[] }).items)
      ? (input as { items: unknown[] }).items
      : input;
  if (!Array.isArray(rawInput)) {
    return [];
  }
  return rawInput.map((item: unknown) => {
    const rawItem = item as Record<string, unknown>;
    return {
      action: normalizeAction(String(rawItem?.action ?? "")) ?? "pass",
      enabled: Boolean(rawItem?.enabled),
      deferred: Boolean(rawItem?.deferred),
      candidates: Array.isArray(rawItem?.candidates)
        ? rawItem.candidates
            .map((raw) => normalizeCandidate(raw))
            .filter((candidate): candidate is ActionCandidate => Boolean(candidate))
        : undefined,
    };
  });
}

function normalizeRoundResultPayload(payload: RoundResultPayload): RoundResultPayload {
  return {
    ...payload,
    players: (payload.players ?? []).map((p) => ({
      ...p,
      isConfiguredBot: Boolean(p.isConfiguredBot),
      hand: sortHandCards(p.hand ?? []),
      declaredKongs: Number(p.declaredKongs ?? 0),
      huType: p.huType === "big" || p.huType === "small" ? p.huType : null,
      winningGroups: (p.winningGroups ?? []).map((group) => ({
        key: String(group?.key ?? ""),
        // The settlement places the incoming card first in this group.
        cards: asCardArray(group?.cards),
      })),
      resolvedHandGroups: (p.resolvedHandGroups ?? []).map((group) => ({
        key: String(group?.key ?? ""),
        cards: sortHandCards(group?.cards ?? []),
      })),
      exposedArea: p.exposedArea ?? [],
      exposedGroupSizes: asNumberArray(p.exposedGroupSizes),
      exposedGroupKinds: asStringArray((p as { exposedGroupKinds?: unknown }).exposedGroupKinds),
      generalArea: sortHandCards(p.generalArea ?? []),
      fishArea: sortHandCards(p.fishArea ?? []),
      discardCount: Number(p.discardCount ?? 0),
      scoreBreakdown: p.scoreBreakdown ?? [],
      totalScore: Number(p.totalScore ?? 0),
      cumulativeScore: Number(p.cumulativeScore ?? 0),
    })),
    remainingDeck: asCardArray((payload as { remainingDeck?: unknown }).remainingDeck),
    scoringMode: payload.scoringMode === "cumulative" ? "cumulative" : "single",
    roundNumber: Math.max(1, Number(payload.roundNumber ?? 1)),
  };
}

function normalizeResponsePhase(input: string): string {
  if (input === "self_eat") {
    return "local_upper";
  }
  if (input === "self_grab") {
    return "local_draw";
  }
  return input;
}

function actionCardLabel(action: string, snapshot?: RoomStateSnapshot): string {
  if (!snapshot) {
    return "";
  }
  const { actionKey } = parseActionDescriptor(action);
  // A completed meld has already cleared both response targets. Only the
  // incoming public card of this exact event belongs in the history entry.
  const latest = snapshot.tableTransitions?.at(-1);
  if (latest?.kind === "meld" && latest.action === action) {
    const incoming = latest.moves.find(move => move.from.zone === "center" || move.from.zone === "flow");
    if (incoming) return getCardAccessibleText(incoming.card);
  }
  const card = ["DEALER", "DEALER_PICK", "DEALER_CARD"].includes(actionKey)
    ? snapshot.dealerCard
    : [
        "DISCARD",
        "PENG",
        "CHI",
        "KAI",
        "HU",
        "ZHUA",
        "PASS",
        "TIMEOUT_PASS",
        "TIMEOUT_DISCARD",
        "FORCE_TAKE",
        "DRAW_GENERAL",
      ].includes(actionKey)
      ? snapshot.responseCard ?? snapshot.targetCard
      : null;
  return card ? getCardAccessibleText(card) : "";
}

export function useRoom(playerName = "Player") {
  const ROOM_KEY = "four_room_id";
  const LEGACY_TOKEN_KEY = "four_player_token";
  const NAME_KEY = "four_player_name";
  const MAX_LOGS = 120;

  const connected = ref(false);
  const connectionState = ref<RoomConnectionState>(navigator.onLine ? "idle" : "offline");
  const reconnectAttempt = ref(0);
  // SDK room instances carry identity-sensitive listeners and transport state.
  // A normal Vue ref proxies class instances, breaking `room.value === joined`
  // guards and silently discarding current-connection messages.
  const room = shallowRef<Room | null>(null);
  const friendSeatInbox = shallowRef<FriendSeatInbox | null>(null);
  watch(room, () => { friendSeatInbox.value = null; }, { flush: "sync" });
  const state = ref<RoomStateSnapshot | null>(null);
  const myId = ref("");
  const mySeatId = ref("");
  const playerToken = ref("");
  const activeRoomId = ref("");
  const localPlayerName = ref(playerName);
  const privateHand = ref<Card[]>([]);
  const acceptedStateRevision = ref(-1);
  const publicSnapshotReady = ref(false);
  const tutorial = ref<TutorialView | null>(null);
  const applyTutorial = (value: unknown) => {
    const { step, track } = (value ?? {}) as Partial<TutorialView>;
    tutorial.value = isTutorialStep(step) ? { step, track: isTutorialTrack(track) ? track : "beginner" } : null;
  };
  const listeningHints = ref<ListeningHints | null>(null);
  const quickPhrase = ref<{ seatId: string; phraseId: string; text: string; gloss?: string; sequence: number } | null>(null);
  const quickPhraseMuted = ref(readStoredValue(QUICK_PHRASE_MUTE_KEY) === "1");
  let quickPhraseTimer: number | null = null;
  let pendingLocalQuickPhrase: { seatId: string; phraseId: string; sentAt: number } | null = null;
  let quickPhraseAudio: HTMLAudioElement | null = null;
  let quickPhraseAudioPrimed = false;
  let quickPhraseAudioGeneration = 0;

  function getQuickPhraseAudio(): HTMLAudioElement {
    if (!quickPhraseAudio) {
      quickPhraseAudio = new Audio();
      quickPhraseAudio.preload = "auto";
    }
    return quickPhraseAudio;
  }

  function primeQuickPhraseAudio(): void {
    if (quickPhraseAudioPrimed || quickPhraseMuted.value || quickPhrases.length === 0) return;
    const audio = getQuickPhraseAudio();
    const generation = ++quickPhraseAudioGeneration;
    try {
      audio.muted = false;
      audio.volume = 1;
      audio.src = QUICK_PHRASE_PRIMER_URL;
      const playResult = audio.play();
      quickPhraseAudioPrimed = true;
      void playResult.then(() => {
        if (generation !== quickPhraseAudioGeneration) return;
        audio.pause();
        audio.currentTime = 0;
      }).catch(() => {
        quickPhraseAudioPrimed = false;
      });
    } catch {
      quickPhraseAudioPrimed = false;
    }
  }

  function playQuickPhrase(phraseId: string): void {
    if (quickPhraseMuted.value || sessionAudioMuted.value) return;
    const phrase = QUICK_PHRASES_BY_ID.get(phraseId);
    if (!phrase) return;
    const audio = getQuickPhraseAudio();
    quickPhraseAudioGeneration += 1;
    audio.pause();
    audio.src = phrase.url;
    audio.currentTime = 0;
    audio.muted = false;
    audio.volume = 1;
    try {
      void audio.play().catch(() => {
        // 玩家尚未触碰页面时，部分内嵌浏览器仍会拦截自动播放；桌面文字提示照常保留。
      });
    } catch {
      // 媒体播放不可用时仍保留桌面文字提示。
    }
  }

  watch(sessionAudioMuted, muted => { if (muted) stopQuickPhraseAudio(); });

  function stopQuickPhraseAudio(): void {
    if (!quickPhraseAudio) return;
    quickPhraseAudioGeneration += 1;
    quickPhraseAudio.pause();
    quickPhraseAudio.currentTime = 0;
  }

  function presentQuickPhrase(
    seatId: string,
    phraseId: string,
    sequence: number,
    options: { play?: boolean } = {},
  ): void {
    const phrase = QUICK_PHRASES_BY_ID.get(phraseId);
    if (!phrase) return;
    quickPhrase.value = { seatId, phraseId, text: phrase.label, gloss: phrase.gloss, sequence };
    if (quickPhraseTimer !== null) window.clearTimeout(quickPhraseTimer);
    quickPhraseTimer = window.setTimeout(() => {
      quickPhraseTimer = null;
      quickPhrase.value = null;
    }, quickPhraseWindowMs);
    if (options.play !== false) playQuickPhrase(phraseId);
  }

  function clearQuickPhrase(): void {
    if (quickPhraseTimer !== null) window.clearTimeout(quickPhraseTimer);
    quickPhraseTimer = null;
    quickPhrase.value = null;
    pendingLocalQuickPhrase = null;
  }
  const availableActions = ref<AvailableAction[]>([]);
  const huResult = ref<{ winnerId: string; groups: string[] } | null>(null);
  const roundResult = ref<RoundResultPayload | null>(null);
  const debugApplied = ref<{
    scenario: string;
    ok: boolean;
    ts: number;
    actions?: AvailableAction[];
  } | null>(null);
  const joinError = ref("");
  const declareError = ref("");
  const actionLogs = ref<ParsedActionLog[]>([]);
  const actionFeedback = ref<ActionFeedback | null>(null);
  const matchClockSync = ref({ deadline: 0, offsetMs: 0 });
  const decisionTimer = ref<DecisionTimerState>({
    untimed: false,
    totalMs: 0,
    endsAt: 0,
    decisionKey: "",
  });

  let logSeq = 0;
  let lastFingerprint = "";
  let lastPhase = "";
  let missingHandSyncTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let connectionProbeInterval: number | null = null;
  let connectionProbeTimeout: number | null = null;
  let pendingConnectionProbeNonce = 0;
  let nextConnectionProbeNonce = 0;
  let restoredNoticeTimer: number | null = null;
  let stateSyncFingerprint = "";
  let lastAppliedStateRevision = -1;
  let revisionProtocolActive = false;
  let privateHandFingerprint = "";
  let availableActionsFingerprint = "";
  let connectInFlight = false;
  let pendingConnectionRoomId = "";
  let activeConnectionSeq = 0;
  let lastManualSyncAt = 0;
  let privateStateRetryAfterAt = 0;
  let privateStateAuthoritySeq = 0;
  let privateStateRequestSeq = 0;
  let lastAppliedPrivateStateRequestSeq = 0;
  let reconnectAttempts = 0;
  let suppressReconnect = false;
  let actionFeedbackTimer: number | null = null;
  let slowActionTimer: number | null = null;
  const { hasSavedPractice, practiceStrength, localPracticeStats, setPracticeStrength, restorePractice, savePractice } = usePracticeStorage();
  const offlineProgressPersistent = ref(false);
  let offlinePractice: OfflinePracticeSession | null = null;
  let offlineRoundId = "";
  let savedOfflineRevision = -1;
  let offlineAutomationGeneration = 0;
  let offlineAutomationTimer: number | null = null;
  let offlineAutomationFrame: number | null = null;
  let offlineHiddenAt: number | null = null;
  let offlineViewRevision = 0;
  let offlineOpeningPresentation: { lastAction: string; responseEndsAt: number } | null = null;
  let offlineOpeningGeneration = 0;
  let offlineOpeningPresentationTimers: Array<{ id: number | null; at: number; run: () => void }> = [];

  const OFFLINE_DEALER_PICK_INTRO_MS = 2_200;
  const OFFLINE_DEALER_REVEAL_INTRO_MS = 3_400;
  const OFFLINE_OPENING_DEAL_MS = 3_200;

  function clearOfflineOpeningPresentation(): void {
    offlineOpeningGeneration += 1;
    offlineOpeningPresentationTimers.forEach(timer => { if (timer.id !== null) window.clearTimeout(timer.id); });
    offlineOpeningPresentationTimers = [];
    offlineOpeningPresentation = null;
  }

  function persistOfflinePractice(resumeOnLoad: boolean, replace = false): void {
    if (!offlinePractice) return;
    if (resumeOnLoad && !replace && savedOfflineRevision === offlinePractice.state.stateRevision) return;
    offlineProgressPersistent.value = savePractice(offlineRoundId, offlinePractice, resumeOnLoad, replace);
    savedOfflineRevision = offlinePractice.state.stateRevision;
  }

  function beginLocalPracticeRound(): void {
    if (!offlinePractice) return;
    offlineRoundId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    offlinePractice.setStrength(practiceStrength.value);
    offlinePractice.startRound();
    persistOfflinePractice(true, true);
    beginOfflineOpeningPresentation();
  }

  function applyOfflinePracticeView(): void {
    if (!offlinePractice) return;
    persistOfflinePractice(true);
    const view = offlinePractice.view();
    const stateRevision = ++offlineViewRevision;
    applySnapshot(offlineOpeningPresentation
      ? {
          ...view,
          stateRevision,
          listeningHints: null,
          phase: "declaring",
          lastAction: offlineOpeningPresentation.lastAction,
          responseEndsAt: offlineOpeningPresentation.responseEndsAt,
          availableActions: [],
          decisionTimer: {
            ...view.decisionTimer,
            legalDiscardCardIds: [],
            decisionKey: "",
          },
        }
      : { ...view, stateRevision, listeningHints: { ...view.listeningHints, stateRevision } }, "explicit");
  }

  function scheduleOfflineOpeningStage(delayMs: number, run: () => void): void {
    const stage = { id: null as number | null, at: Date.now() + delayMs, run };
    offlineOpeningPresentationTimers.push(stage);
    armOfflineOpeningStage(stage);
  }

  function armOfflineOpeningStage(stage: { id: number | null; at: number; run: () => void }): void {
    const session = offlinePractice;
    const generation = offlineOpeningGeneration;
    if (document.visibilityState !== "visible") return;
    stage.id = window.setTimeout(() => {
      stage.id = null;
      if (session !== offlinePractice || generation !== offlineOpeningGeneration || document.visibilityState !== "visible") return;
      offlineOpeningPresentationTimers = offlineOpeningPresentationTimers.filter(item => item !== stage);
      stage.run();
    }, Math.max(0, stage.at - Date.now()));
  }

  function beginOfflineOpeningPresentation(): void {
    clearOfflineOpeningPresentation();
    if (!offlinePractice) return;
    const view = offlinePractice.view();
    const dealerId = String(view.dealerId ?? "");
    const pickerId = String(view.dealerPickerId ?? "");
    if (!dealerId) {
      applyOfflinePracticeView();
      return;
    }
    const pickMs = pickerId ? OFFLINE_DEALER_PICK_INTRO_MS : 0;
    const revealAt = pickMs;
    const dealAt = pickMs + OFFLINE_DEALER_REVEAL_INTRO_MS;
    const finishAt = dealAt + OFFLINE_OPENING_DEAL_MS;
    const responseEndsAt = Date.now() + finishAt;
    offlineOpeningPresentation = {
      lastAction: pickerId ? `DEALER_PICK ${pickerId}` : `DEALER_CARD ${dealerId}`,
      responseEndsAt,
    };
    applyOfflinePracticeView();
    if (pickerId) {
      scheduleOfflineOpeningStage(revealAt, () => {
        if (offlineOpeningPresentation) offlineOpeningPresentation.lastAction = `DEALER_CARD ${dealerId}`;
        applyOfflinePracticeView();
      });
    }
    scheduleOfflineOpeningStage(dealAt, () => {
      if (offlineOpeningPresentation) offlineOpeningPresentation.lastAction = `DEALER ${dealerId}`;
      applyOfflinePracticeView();
    });
    scheduleOfflineOpeningStage(finishAt, () => {
      offlineOpeningPresentation = null;
      offlineOpeningPresentationTimers = [];
      applyOfflinePracticeView();
      scheduleOfflineAutomation();
    });
  }

  function cancelOfflineAutomation(): void {
    offlineAutomationGeneration += 1;
    if (offlineAutomationTimer !== null) window.clearTimeout(offlineAutomationTimer);
    if (offlineAutomationFrame !== null) cancelAnimationFrame(offlineAutomationFrame);
    offlineAutomationTimer = null;
    offlineAutomationFrame = null;
  }

  function scheduleOfflineAutomation(): void {
    cancelOfflineAutomation();
    const session = offlinePractice;
    const generation = offlineAutomationGeneration;
    if (!session || offlineOpeningPresentation || document.visibilityState !== "visible") return;
    let steps = 0;
    const active = () => offlinePractice === session && generation === offlineAutomationGeneration && !offlineOpeningPresentation && document.visibilityState === "visible";
    const queue = () => {
      if (!active()) return;
      const remaining = session.state.presentationUntil - Date.now();
      if (remaining > 0) {
        offlineAutomationTimer = window.setTimeout(() => {
          offlineAutomationTimer = null;
          queue();
        }, remaining);
        return;
      }
      // Vue must commit, then the browser must paint each published state.
      // This also yields internal no-choice transitions without inventing a delay.
      offlineAutomationFrame = requestAnimationFrame(() => {
        if (!active()) return;
        offlineAutomationFrame = requestAnimationFrame(() => {
          offlineAutomationFrame = null;
          if (!active() || session.isHumanDecisionPending() || session.state.phase === "ended") return;
          if (++steps > 50_000) {
            joinError.value = "离线牌局没有正常推进，请返回玩法选择后重试。";
            return;
          }
          if (!session.advanceAutomation()) return;
          applyOfflinePracticeView();
          queue();
        });
      });
    };
    queue();
  }

  function offlineInputLocked(): boolean {
    return Boolean(offlineOpeningPresentation || document.visibilityState !== "visible" ||
      offlinePractice && offlinePractice.state.presentationUntil > Date.now());
  }

  function startOfflinePractice(nameOverride?: string, options: { onlyRecent?: boolean; restart?: boolean } = {}): boolean {
    const saved = restorePractice(Boolean(options.onlyRecent), options.restart);
    if (options.onlyRecent && !saved) return false;
    cancelOfflineAutomation();
    offlineHiddenAt = null;
    clearOfflineOpeningPresentation();
    suppressReconnect = true;
    activeConnectionSeq += 1;
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    resetClientRoomState();
    offlineViewRevision = 0;
    setOfflinePracticeAnalyticsDisabled(true);
    localPlayerName.value = String(nameOverride ?? playerName).trim().slice(0, 16) || "玩家";
    offlinePractice = saved?.session ?? new OfflinePracticeSession(localPlayerName.value);
    savedOfflineRevision = -1;
    if (saved) offlineRoundId = saved.id;
    room.value = null;
    connected.value = true;
    connectionState.value = "connected";
    myId.value = "offline-local";
    mySeatId.value = offlinePractice.humanSeatId;
    activeRoomId.value = "offline-practice";
    joinError.value = "";
    if (saved) applyOfflinePracticeView();
    else beginLocalPracticeRound();
    scheduleOfflineAutomation();
    return true;
  }

  function clearActionFeedbackTimer(): void {
    if (slowActionTimer !== null) {
      window.clearTimeout(slowActionTimer);
      slowActionTimer = null;
    }
    if (actionFeedbackTimer !== null) {
      window.clearTimeout(actionFeedbackTimer);
      actionFeedbackTimer = null;
    }
  }

  function clearActionFeedback(): void {
    clearActionFeedbackTimer();
    actionFeedback.value = null;
  }

  function showActionFeedback(feedback: ActionFeedback, visibleMs = 0): void {
    clearActionFeedbackTimer();
    actionFeedback.value = feedback;
    if (feedback.status === "received") {
      // A receipt alone must not lock the same decision indefinitely if the
      // subsequent private snapshot was lost. Never resend the action here.
      actionFeedbackTimer = window.setTimeout(() => {
        actionFeedbackTimer = null;
        if (actionFeedback.value?.status !== "received" ||
            actionFeedback.value.decisionKey !== feedback.decisionKey) return;
        actionFeedback.value = null;
        if (decisionTimer.value.decisionKey === feedback.decisionKey) {
          requestSyncState("action_received_timeout");
          void fetchPrivateState("action_received_timeout");
        }
      }, ACTION_STATE_WAIT_MS);
      return;
    }
    if (visibleMs <= 0) {
      return;
    }
    actionFeedbackTimer = window.setTimeout(() => {
      actionFeedbackTimer = null;
      if (
        actionFeedback.value?.status === feedback.status &&
        actionFeedback.value.decisionKey === feedback.decisionKey
      ) {
        actionFeedback.value = null;
      }
    }, visibleMs);
  }

  function beginActionSubmission(decisionKey: string): void {
    showActionFeedback({
      status: "pending",
      message: "",
      decisionKey,
      visible: false,
    });
    const targetRoom = room.value;
    slowActionTimer = window.setTimeout(() => {
      slowActionTimer = null;
      const pending = actionFeedback.value;
      if (!targetRoom || room.value !== targetRoom || !connected.value ||
          pending?.status !== "pending" || pending.decisionKey !== decisionKey ||
          decisionTimer.value.decisionKey !== decisionKey || document.visibilityState !== "visible") return;
      // Keep both the original receipt deadline and the submission lock.
      actionFeedback.value = { ...pending, message: "网络较慢，正在确认操作…", visible: true };
      sendConnectionProbe(targetRoom, ACTION_PROBE_TIMEOUT_MS);
    }, ACTION_SLOW_MS);
    actionFeedbackTimer = window.setTimeout(() => {
      actionFeedbackTimer = null;
      if (actionFeedback.value?.status !== "pending" || actionFeedback.value.decisionKey !== decisionKey) {
        return;
      }
      if (decisionTimer.value.decisionKey && decisionTimer.value.decisionKey !== decisionKey) {
        showActionFeedback({ status: "received", message: "", decisionKey, visible: false });
        return;
      }
      showActionFeedback(
        {
          status: "rejected",
          message: "暂未收到服务器确认，请按当前提示重试。",
          decisionKey,
        },
        ACTION_REJECTED_VISIBLE_MS,
      );
    }, ACTION_RECEIPT_WAIT_MS);
  }

  function actionSubmissionLocked(decisionKey: string): boolean {
    return Boolean(
      decisionKey &&
      actionFeedback.value?.decisionKey === decisionKey &&
      (actionFeedback.value.status === "pending" || actionFeedback.value.status === "received"),
    );
  }

  function reportUnsentAction(decisionKey: string): void {
    showActionFeedback(
      {
        status: "rejected",
        message: "网络未连接，这次操作没有发送，请稍候重试。",
        decisionKey,
      },
      ACTION_REJECTED_VISIBLE_MS,
    );
  }

  function inferSeatId(snapshot: RoomStateSnapshot | null): string {
    if (!snapshot) {
      return "";
    }
    // Friend rooms can contain equal display names and unseated guests. Their
    // identity must come from the room-scoped token, never from a name match.
    if (snapshot.roomMode === "friends") {
      return "";
    }
    const connectedHumans = snapshot.players.filter((player) => !player.isBot && player.connected);
    const exactNameMatches = connectedHumans.filter(
      (player) => localPlayerName.value && player.name === localPlayerName.value,
    );
    if (exactNameMatches.length === 1) {
      return exactNameMatches[0]?.clientId ?? "";
    }
    if (connectedHumans.length === 1) {
      return connectedHumans[0]?.clientId ?? "";
    }
    return "";
  }

  function clearMissingHandSyncTimer() {
    if (missingHandSyncTimer !== null) {
      window.clearInterval(missingHandSyncTimer);
      missingHandSyncTimer = null;
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearPendingConnectionProbe() {
    if (connectionProbeTimeout !== null) {
      window.clearTimeout(connectionProbeTimeout);
      connectionProbeTimeout = null;
    }
    pendingConnectionProbeNonce = 0;
  }

  function clearConnectionProbeTimers() {
    if (connectionProbeInterval !== null) {
      window.clearInterval(connectionProbeInterval);
      connectionProbeInterval = null;
    }
    clearPendingConnectionProbe();
  }

  function failStaleConnection(targetRoom: Room, reason: string) {
    if (room.value !== targetRoom || !connected.value || document.visibilityState !== "visible") {
      return;
    }
    clearConnectionProbeTimers();
    connected.value = false;
    joinError.value = "网络不稳定，正在恢复牌局。";
    scheduleReconnect(reason, true);
  }

  function sendConnectionProbe(targetRoom: Room, timeoutMs = CONNECTION_PROBE_TIMEOUT_MS) {
    if (
      room.value !== targetRoom ||
      !connected.value ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    if (connectionProbeTimeout !== null) {
      if (timeoutMs === CONNECTION_PROBE_TIMEOUT_MS) return;
      // Replace a periodic probe with a fresh nonce and the shorter action deadline.
      clearPendingConnectionProbe();
    }
    const nonce = ++nextConnectionProbeNonce;
    pendingConnectionProbeNonce = nonce;
    if (!safeRoomSend("connection_probe", { nonce })) {
      clearPendingConnectionProbe();
      failStaleConnection(targetRoom, "connection_probe_send_failed");
      return;
    }
    connectionProbeTimeout = window.setTimeout(() => {
      connectionProbeTimeout = null;
      if (pendingConnectionProbeNonce !== nonce) {
        return;
      }
      pendingConnectionProbeNonce = 0;
      failStaleConnection(targetRoom, "connection_probe_timeout");
    }, timeoutMs);
  }

  function startConnectionProbes(targetRoom: Room) {
    clearConnectionProbeTimers();
    sendConnectionProbe(targetRoom);
    if (room.value !== targetRoom || !connected.value) {
      return;
    }
    connectionProbeInterval = window.setInterval(
      () => sendConnectionProbe(targetRoom),
      CONNECTION_PROBE_INTERVAL_MS,
    );
  }

  function clearRestoredNoticeTimer() {
    if (restoredNoticeTimer !== null) {
      window.clearTimeout(restoredNoticeTimer);
      restoredNoticeTimer = null;
    }
  }

  function stopTerminalRecovery(message: string) {
    suppressReconnect = true;
    clearMissingHandSyncTimer();
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    clearActionFeedback();
    connected.value = false;
    room.value = null;
    reconnectAttempt.value = 0;
    reconnectAttempts = 0;
    connectionState.value = "closed";
    joinError.value = message;
  }

  function getRoomSocketReadyState(targetRoom: unknown): number | null {
    const connection = (targetRoom as { connection?: { isOpen?: boolean; transport?: { ws?: { readyState?: number } } } } | null)
      ?.connection;
    if (typeof connection?.transport?.ws?.readyState === "number") {
      return Number(connection.transport.ws.readyState);
    }
    if (typeof connection?.isOpen === "boolean") {
      return connection.isOpen ? 1 : 0;
    }
    return null;
  }

  function canSendRoomMessage(targetRoom: unknown): boolean {
    if (!targetRoom) {
      return false;
    }
    const readyState = getRoomSocketReadyState(targetRoom);
    if (readyState === null) {
      return Boolean(connected.value);
    }
    return readyState === 1;
  }

  function safeRoomSend(type: string, payload?: unknown): boolean {
    if (!room.value || !canSendRoomMessage(room.value)) {
      if (room.value && getRoomSocketReadyState(room.value) === 3) {
        scheduleReconnect(`send:${type}`);
      }
      return false;
    }
    try {
      if (payload === undefined) {
        room.value.send(type);
      } else {
        room.value.send(type, payload);
      }
      return true;
    } catch (error) {
      void error;
      scheduleReconnect(`send_failed:${type}`);
      return false;
    }
  }

  function scheduleReconnect(reason: string, immediate = false, tryWhileOffline = false) {
    if (suppressReconnect) {
      return;
    }
    if (connectInFlight || reconnectTimer !== null) {
      return;
    }
    const roomId = activeRoomId.value.trim();
    const token = playerToken.value.trim();
    const name = localPlayerName.value.trim();
    clearActionFeedback();
    if (!roomId || !token || !name) {
      clearConnectionProbeTimers();
      connected.value = false;
      connectionState.value = "failed";
      return;
    }
    clearConnectionProbeTimers();
    connected.value = false;
    clearRestoredNoticeTimer();
    if (!tryWhileOffline && !navigator.onLine) {
      connectionState.value = "offline";
      joinError.value = "网络已断开，联网后会自动恢复牌局。";
      return;
    }
    const nextAttempt = reconnectAttempts + 1;
    reconnectAttempt.value = nextAttempt;
    connectionState.value = immediate ? "reconnecting" : "retry_wait";
    joinError.value = `网络不稳定，正在恢复牌局（第 ${nextAttempt} 次）...`;
    const delay = immediate ? 0 : Math.min(MAX_RECONNECT_DELAY_MS, 500 * 2 ** Math.min(reconnectAttempts, 5));
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (suppressReconnect) {
        return;
      }
      if (!tryWhileOffline && !navigator.onLine) {
        connectionState.value = "offline";
        joinError.value = "网络已断开，联网后会自动恢复牌局。";
        return;
      }
      reconnectAttempts += 1;
      reconnectAttempt.value = reconnectAttempts;
      connectionState.value = "reconnecting";
      void connect({
        nameOverride: name,
        roomId,
        playerToken: token,
        reconnecting: true,
        preserveState: true,
      }).then((ok) => {
        if (ok) {
          return;
        }
        scheduleReconnect(`${reason}:retry`);
      });
    }, delay);
  }

  function retryConnection() {
    if (suppressReconnect || connectInFlight) {
      return;
    }
    clearReconnectTimer();
    // WebViews may lag behind the real network. Allow one manual attempt,
    // then return to ordinary offline handling if the request fails.
    scheduleReconnect("manual_retry", true, true);
  }

  function handleBrowserOffline() {
    if (offlinePractice) return;
    if (suppressReconnect || !activeRoomId.value || !playerToken.value) {
      return;
    }
    connected.value = false;
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    clearActionFeedback();
    connectionState.value = "offline";
    joinError.value = "网络已断开，联网后会自动恢复牌局。";
  }

  function handleBrowserOnline() {
    if (offlinePractice) return;
    if (suppressReconnect || connected.value || !navigator.onLine || !activeRoomId.value || !playerToken.value) {
      return;
    }
    retryConnection();
  }

  function handleVisibilityChange() {
    if (offlinePractice) {
      if (document.visibilityState !== "visible") {
        offlineHiddenAt ??= Date.now();
        cancelOfflineAutomation();
        offlineOpeningPresentationTimers.forEach(stage => { if (stage.id !== null) window.clearTimeout(stage.id); stage.id = null; });
      } else {
        if (offlineHiddenAt !== null) {
          const elapsed = Date.now() - offlineHiddenAt;
          offlinePractice.shiftPresentation(elapsed);
          if (offlineOpeningPresentation) offlineOpeningPresentation.responseEndsAt += elapsed;
          offlineOpeningPresentationTimers.forEach(stage => { stage.at += elapsed; armOfflineOpeningStage(stage); });
          offlineHiddenAt = null;
          applyOfflinePracticeView();
        }
        scheduleOfflineAutomation();
      }
      return;
    }
    if (document.visibilityState !== "visible") {
      clearPendingConnectionProbe();
      return;
    }
    if (offlinePractice) return;
    if (!connected.value) {
      handleBrowserOnline();
      return;
    }
    if (room.value) {
      sendConnectionProbe(room.value);
    }
    requestSyncState("page_visible");
    void fetchPrivateState("page_visible");
  }

  function privateHandCountMatches(snapshot = state.value): boolean {
    if (!snapshot || !mySeatId.value) {
      return true;
    }
    return isPrivateHandSynchronized(snapshot, mySeatId.value, privateHand.value.length);
  }

  function maybeRequestMissingPrivateHand(reason: string) {
    const phase = state.value?.phase;
    if (!room.value || !mySeatId.value || (phase !== "declaring" && phase !== "playing")) {
      clearMissingHandSyncTimer();
      return;
    }
    if (privateHandCountMatches()) {
      clearMissingHandSyncTimer();
      return;
    }
    if (!connected.value || !canSendRoomMessage(room.value)) {
      clearMissingHandSyncTimer();
      scheduleReconnect(`missing_private_hand:${reason}`);
      return;
    }
    requestSyncState(reason);
    void fetchPrivateState(reason);
  }

  function startMissingHandSyncTimer() {
    clearMissingHandSyncTimer();
    missingHandSyncTimer = window.setInterval(() => {
      maybeRequestMissingPrivateHand("missing_private_hand_retry");
    }, 1000);
  }

  function requestSyncState(reason: string) {
    if (!room.value) {
      return;
    }
    if (!connected.value || !canSendRoomMessage(room.value)) {
      clearMissingHandSyncTimer();
      return;
    }
    const now = Date.now();
    if (now - lastManualSyncAt < 300) {
      return;
    }
    lastManualSyncAt = now;
    if (!safeRoomSend("sync_state")) {
      void reason;
    }
  }

  async function fetchPrivateState(reason: string): Promise<void> {
    if (Date.now() < privateStateRetryAfterAt) {
      return;
    }
    const roomId = activeRoomId.value.trim();
    const token = playerToken.value.trim();
    if (!roomId || !token || !mySeatId.value) {
      return;
    }
    const requestConnectionSeq = activeConnectionSeq;
    const requestAuthoritySeq = privateStateAuthoritySeq;
    const requestSeq = ++privateStateRequestSeq;
    const isCurrentRequest = () =>
      requestConnectionSeq === activeConnectionSeq &&
      activeRoomId.value.trim() === roomId &&
      playerToken.value.trim() === token &&
      requestAuthoritySeq === privateStateAuthoritySeq &&
      requestSeq > lastAppliedPrivateStateRequestSeq;
    try {
      const url = new URL(`${HTTP_URL}/private-state`);
      url.searchParams.set("roomId", roomId);
      const response = await fetch(url.toString(), {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!isCurrentRequest()) {
        return;
      }
      if (!response.ok) {
        if (response.status === 429) {
          privateStateRetryAfterAt = Date.now() + retryAfterMilliseconds(response);
        }
        return;
      }
      const payload = (await response.json()) as {
        ok?: boolean;
        seatId?: string;
        privateHand?: unknown;
        tutorial?: unknown;
        listeningHints?: ListeningHints;
        availableActions?: unknown;
        decisionTimer?: unknown;
        roundResult?: RoundResultPayload | null;
      };
      if (!isCurrentRequest() || !payload?.ok) {
        return;
      }
      lastAppliedPrivateStateRequestSeq = requestSeq;
      if (payload.seatId) {
        mySeatId.value = payload.seatId;
      }
      const nextHand = sortHandCards(asCardArray(payload.privateHand));
      const nextActions = normalizeAvailableActions(payload.availableActions);
      privateHand.value = nextHand;
      applyTutorial(payload.tutorial);
      listeningHints.value = payload.listeningHints ?? null;
      availableActions.value = nextActions;
      applyDecisionTimer(payload.decisionTimer);
      privateHandFingerprint = buildCardIdFingerprint(nextHand);
      availableActionsFingerprint = buildAvailableActionsFingerprint(nextActions);
      if (payload.roundResult && state.value?.phase === "ended") {
        roundResult.value = normalizeRoundResultPayload(payload.roundResult);
        if (roundResult.value.winnerId) {
          huResult.value = {
            winnerId: roundResult.value.winnerId,
            groups: roundResult.value.groups ?? [],
          };
        }
      }
      if (privateHandCountMatches()) {
        clearMissingHandSyncTimer();
        joinError.value = "";
      }
    } catch {
      void reason;
    }
  }

  function resetClientRoomState(options?: { keepLogs?: boolean; keepJoinError?: boolean }) {
    const keepLogs = Boolean(options?.keepLogs);
    const keepJoinError = Boolean(options?.keepJoinError);
    clearMissingHandSyncTimer();
    clearActionFeedback();
    state.value = null;
    acceptedStateRevision.value = -1;
    publicSnapshotReady.value = false;
    privateHand.value = [];
    tutorial.value = null;
    listeningHints.value = null;
    clearQuickPhrase();
    availableActions.value = [];
    huResult.value = null;
    roundResult.value = null;
    debugApplied.value = null;
    declareError.value = "";
    decisionTimer.value = {
      untimed: false,
      totalMs: 0,
      endsAt: 0,
      decisionKey: "",
    };
    myId.value = "";
    mySeatId.value = "";
    stateSyncFingerprint = "";
    lastAppliedStateRevision = -1;
    revisionProtocolActive = false;
    privateHandFingerprint = "";
    availableActionsFingerprint = "";
    privateStateRetryAfterAt = 0;
    lastFingerprint = "";
    lastPhase = "";
    if (!keepLogs) {
      clearActionLogs();
    }
    if (!keepJoinError) {
      joinError.value = "";
    }
  }

  function returnToModeLobbyFromRoom(reason: string) {
    const departingRoomId = activeRoomId.value.trim();
    suppressReconnect = true;
    activeConnectionSeq += 1;
    connectInFlight = false;
    clearMissingHandSyncTimer();
    clearReconnectTimer();
    clearRestoredNoticeTimer();
    connected.value = false;
    connectionState.value = "idle";
    reconnectAttempt.value = 0;
    reconnectAttempts = 0;
    room.value = null;
    if (departingRoomId) {
      clearStored(tokenKey(departingRoomId));
    }
    clearStored(ROOM_KEY);
    clearStored(LEGACY_TOKEN_KEY);
    playerToken.value = "";
    activeRoomId.value = "";
    resetClientRoomState({ keepJoinError: true });
    joinError.value = reason;
    const url = new URL(window.location.href);
    url.searchParams.delete("roomId");
    url.searchParams.delete("playerToken");
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", url.toString());
  }

  function detachMatchSettlement() {
    const current = state.value;
    if (current?.roomMode !== "match" || current.phase !== "ended") {
      returnToModeLobbyFromRoom("同桌续局已开始，可以重新配桌。");
      return;
    }
    stopTerminalRecovery("");
    connectionState.value = "idle";
    clearStored(ROOM_KEY);
    clearStored(LEGACY_TOKEN_KEY);
    clearStored(tokenKey(activeRoomId.value));
    playerToken.value = "";
    state.value = { ...current, matchReplayEndsAt: 0 };
  }

  function buildStateSyncFingerprint(snapshot: RoomStateSnapshot | null): string {
    if (!snapshot) {
      return "";
    }
    const cardMark = (card: Card | null | undefined) => card
      ? [card.id, card.color, card.type, card.source ?? "", card.isResponseCard ? "1" : "0"].join(":")
      : "";
    const cardListMark = (cards: Card[] | undefined) => (cards ?? []).map(cardMark).join(",");
    const playerMarks = snapshot.players
      .map(
        (player) =>
          [
            player.clientId,
            player.seatIndex,
            player.name,
            player.handCount ?? 0,
            player.declaredKongs ?? 0,
            player.declarationStep,
            player.pendingFishGroupSizes.join(","),
            player.connected ? 1 : 0,
            player.declaredReady ? 1 : 0,
            player.lobbyReady ? 1 : 0,
            player.occupancyId,
            player.settlementAccepted ? 1 : 0,
            player.isBot ? 1 : 0,
            player.isAutoPlay ? 1 : 0,
            player.isConfiguredBot ? 1 : 0,
            player.botStrength,
            player.cumulativeScore,
            cardListMark(player.discardPile),
            cardListMark(player.exposedArea),
            player.exposedGroupSizes.join(","),
            player.exposedGroupKinds.join(","),
            cardListMark(player.generalArea),
            cardListMark(player.wildcardPool),
            cardListMark(player.fishArea),
          ].join(":"),
      )
      .join("|");
    return [
      snapshot.roomId ?? activeRoomId.value,
      snapshot.roomMode,
      snapshot.scoringMode,
      String(snapshot.completedRounds),
      snapshot.phase,
      String(snapshot.matchStartsAt),
      String(snapshot.matchReplayEndsAt ?? 0),
      snapshot.responsePhase,
      snapshot.hostPlayerId,
      snapshot.dealerId,
      snapshot.dealerPickerId ?? "",
      snapshot.previousWinnerId ?? "",
      snapshot.previousWinnerName ?? "",
      snapshot.previousHuType ?? "",
      snapshot.currentPlayerId,
      snapshot.currentTurnPlayerId,
      snapshot.previousPlayerId,
      snapshot.pollOriginPlayerId,
      snapshot.activeResponderId,
      String(snapshot.responseEndsAt),
      String(snapshot.declareEndsAt),
      snapshot.lastAction,
      String(snapshot.presentationUntil ?? 0),
      JSON.stringify(snapshot.tableTransitions ?? []),
      String(snapshot.deckCount),
      snapshot.isMoCard ? "1" : "0",
      cardMark(snapshot.targetCard),
      cardMark(snapshot.responseCard),
      cardMark(snapshot.dealerCard),
      cardListMark(snapshot.publicDiscardPile),
      cardListMark(snapshot.publicGeneralPool),
      playerMarks,
    ].join("::");
  }

  function buildCardIdFingerprint(cards: Card[]): string {
    return cards
      .map((card) => [card.id, card.color, card.type, card.source ?? "", card.isResponseCard ? "1" : "0"].join(":"))
      .join("|");
  }

  function buildAvailableActionsFingerprint(actions: AvailableAction[]): string {
    return actions
      .map((action) =>
        [
          action.action,
          action.enabled ? "1" : "0",
          action.deferred ? "1" : "0",
          (action.candidates ?? [])
            .map((candidate) => `${candidate.id}:${candidate.cardIds.join(",")}:${candidate.source}:${candidate.kind ?? ""}`)
            .join("|"),
        ].join(":"),
      )
      .join(";");
  }

  function applyDecisionTimer(input: unknown): void {
    if (!input || typeof input !== "object") {
      return;
    }
    const raw = input as Partial<DecisionTimerState>;
    const nextTimer: DecisionTimerState = {
      legalDiscardCardIds: Array.isArray(raw.legalDiscardCardIds)
        ? raw.legalDiscardCardIds.filter((id): id is string => typeof id === "string") : undefined,
      untimed: Boolean(raw.untimed),
      totalMs: Math.max(0, Number(raw.totalMs) || 0),
      endsAt: Math.max(0, Number(raw.endsAt) || 0),
      decisionKey: typeof raw.decisionKey === "string" ? raw.decisionKey.trim() : "",
    };
    decisionTimer.value = nextTimer;
  }

  function applySnapshot(next: unknown, source: "schema" | "explicit" = "schema") {
    // Access Proxy properties directly without calling toJSON() to avoid circular reference
    const rawSnapshot = next as any;
    const normalized = normalizeSnapshot(next);
    // The SDK exposes an empty schema immediately after its join handshake,
    // before the server has sent the first state. Keep the syncing screen until
    // an authoritative phase arrives instead of rendering a permanent 0-card table.
    if (!["waiting", "declaring", "playing", "ended"].includes(normalized.phase)) {
      return;
    }
    if (!normalized.roomId && activeRoomId.value) {
      normalized.roomId = activeRoomId.value;
    }
    if (normalized.roomId && normalized.roomId !== activeRoomId.value) {
      activeRoomId.value = normalized.roomId;
      stateSyncFingerprint = "";
      lastAppliedStateRevision = -1;
      revisionProtocolActive = false;
      privateHandFingerprint = "";
      availableActionsFingerprint = "";
      lastFingerprint = "";
      lastPhase = "";
      privateHand.value = [];
      listeningHints.value = null;
      availableActions.value = [];
      huResult.value = null;
      roundResult.value = null;
      debugApplied.value = null;
    }

    const hasRevisionField = Boolean(
      rawSnapshot &&
      typeof rawSnapshot === "object" &&
      "stateRevision" in rawSnapshot,
    );
    if (hasRevisionField) {
      revisionProtocolActive = true;
    }
    const incomingRevision = normalized.stateRevision;
    if (revisionProtocolActive && incomingRevision < lastAppliedStateRevision) {
      return;
    }

    const previousSnapshot = state.value;
    if (
      !revisionProtocolActive &&
      source === "schema" &&
      previousSnapshot?.phase === "ended" &&
      roundResult.value &&
      normalized.phase !== "ended"
    ) {
      // Compatibility guard for a revisionless server. New servers use the
      // monotonic revision check above for every phase and action.
      return;
    }

    // A successful transport handshake can still be displaying the previous connection's table.
    publicSnapshotReady.value = true;
    acceptedStateRevision.value = incomingRevision;
    const hasPrivatePayload = Boolean(
      rawSnapshot &&
      typeof rawSnapshot === "object" &&
      ("privateHand" in rawSnapshot || "availableActions" in rawSnapshot || "roundResult" in rawSnapshot),
    );
    if (hasPrivatePayload) {
      privateStateAuthoritySeq += 1;
    }

    const snapshotServerNow = Number(rawSnapshot?.serverNow ?? 0);
    if (Number.isFinite(snapshotServerNow) && snapshotServerNow > 0) {
      matchClockSync.value = {
        deadline: normalized.matchStartsAt,
        offsetMs: snapshotServerNow - Date.now(),
      };
    }
    // Schema messages do not carry serverNow. Reuse the last measured offset,
    // including when an explicit message only enriches the same revision.
    normalized.presentationClockOffsetMs = matchClockSync.value.offsetMs;
    if (previousSnapshot) previousSnapshot.presentationClockOffsetMs = normalized.presentationClockOffsetMs;
    applyDecisionTimer(rawSnapshot?.decisionTimer);

    if (source !== "schema") {
      listeningHints.value = rawSnapshot?.listeningHints ?? null;
      applyTutorial(rawSnapshot?.tutorial);
    }
    const snapshotPrivateHand = sortHandCards(asCardArray(rawSnapshot?.privateHand));
    const snapshotAvailableActions = normalizeAvailableActions(rawSnapshot?.availableActions);
    const nextPrivateHandFingerprint = buildCardIdFingerprint(snapshotPrivateHand);
    const nextAvailableActionsFingerprint = buildAvailableActionsFingerprint(snapshotAvailableActions);

    if (
      (snapshotPrivateHand.length > 0 || rawSnapshot?.privateHand) &&
      nextPrivateHandFingerprint !== privateHandFingerprint
    ) {
      privateHand.value = snapshotPrivateHand;
      privateHandFingerprint = nextPrivateHandFingerprint;
      if (privateHandCountMatches(normalized)) {
        clearMissingHandSyncTimer();
      }
    }

    if (
      (Array.isArray(rawSnapshot?.availableActions) || rawSnapshot?.availableActions) &&
      nextAvailableActionsFingerprint !== availableActionsFingerprint
    ) {
      availableActions.value = snapshotAvailableActions;
      availableActionsFingerprint = nextAvailableActionsFingerprint;
    }

    if (rawSnapshot?.roundResult && normalized.phase === "ended") {
      roundResult.value = normalizeRoundResultPayload(rawSnapshot.roundResult as RoundResultPayload);
      if (roundResult.value.winnerId) {
        huResult.value = {
          winnerId: roundResult.value.winnerId,
          groups: roundResult.value.groups ?? [],
        };
      }
    }

    const sameRevision = Boolean(
      revisionProtocolActive &&
      previousSnapshot &&
      incomingRevision === lastAppliedStateRevision,
    );
    if (sameRevision) {
      // Schema and room_snapshot for one publication intentionally share a
      // revision. The latter may enrich private data and timers, but replacing
      // the public object again would remount flow/card nodes and replay
      // lastAction-derived animations.
      return;
    }

    if (
      !normalized.dealerCard &&
      normalized.dealerId &&
      previousSnapshot?.dealerCard &&
      previousSnapshot.dealerId === normalized.dealerId &&
      (previousSnapshot.phase === "declaring" || previousSnapshot.phase === "playing") &&
      (normalized.phase === "declaring" || normalized.phase === "playing" || normalized.phase === "ended")
    ) {
      // Keep a confirmed dealer card if a revisionless/partial Schema view
      // momentarily exposes its empty child reference.
      normalized.dealerCard = previousSnapshot.dealerCard;
    }

    const nextFingerprint = buildStateSyncFingerprint(normalized);
    if (revisionProtocolActive) {
      lastAppliedStateRevision = incomingRevision;
    }
    if (normalized.phase !== "playing") {
      clearActionFeedback();
    }

    if (nextFingerprint === stateSyncFingerprint) {
      return;
    }
    stateSyncFingerprint = nextFingerprint;
    state.value = normalized;
    if (normalized.phase !== "waiting") friendSeatInbox.value = null;
    if (!mySeatId.value) {
      const inferredSeatId = inferSeatId(normalized);
      if (inferredSeatId) {
        mySeatId.value = inferredSeatId;
      }
    }
    if (
      mySeatId.value &&
      (normalized.phase === "declaring" || normalized.phase === "playing") &&
      !privateHandCountMatches(normalized)
    ) {
      requestSyncState("stale_private_hand");
      startMissingHandSyncTimer();
    } else {
      clearMissingHandSyncTimer();
    }

    const currentPhase = String(state.value?.phase ?? "");
    const previousPhase = lastPhase;
    if (
      (previousPhase === "ended" || previousPhase === "waiting") &&
      (currentPhase === "declaring" || currentPhase === "playing")
    ) {
      clearActionLogs();
    }
    if (previousPhase === "ended" && currentPhase !== "ended") {
      huResult.value = null;
      roundResult.value = null;
    }
    if (currentPhase === "waiting" || currentPhase === "declaring" || currentPhase === "playing") {
      joinError.value = "";
    }
    lastPhase = currentPhase;

    const lastAction = String(state.value?.lastAction ?? "").trim();
    const fingerprint = `${lastAction}|${String(state.value?.phase ?? "")}|${String(state.value?.currentPlayerId ?? "")}|${String(state.value?.responseCard?.id ?? "")}|${String(state.value?.deckCount ?? "")}`;
    if (lastAction && fingerprint !== lastFingerprint) {
      pushLog(lastAction, normalized);
      lastFingerprint = fingerprint;
    }

  }

  function readStored(key: string): string {
    return readStoredValue(key).trim();
  }

  function writeStored(key: string, value: string) {
    writeStoredValue(key, value);
  }

  function clearStored(key: string) {
    removeStoredValue(key);
  }

  function tokenKey(roomId: string): string {
    return `four_player_token:${roomId}`;
  }

  function updateInviteUrl(roomId: string) {
    if (!roomId) {
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("roomId", roomId);
    url.searchParams.delete("playerToken");
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", url.toString());
  }

  async function createCompatibilityPracticeRoomId(): Promise<string> {
    const response = await fetch(`${HTTP_URL}/room-id`, { method: "GET" });
    if (!response.ok) {
      throw new Error(await apiErrorMessage(response, "获取房间失败，请稍后重试。"));
    }
    const payload = (await response.json()) as { ok?: boolean; roomId?: string };
    if (!payload?.roomId) {
      throw new Error("暂时无法进入牌桌，请重试。");
    }
    return payload.roomId;
  }

  function pushLog(text: string, snapshot?: RoomStateSnapshot) {
    const line = String(text ?? "").trim();
    if (!line) {
      return;
    }
    const { actorId, actionKey } = parseActionDescriptor(line);
    const displayText = actionHistoryText(actionKey);
    if (!displayText) {
      return;
    }
    actionLogs.value = [
      {
        id: ++logSeq,
        at: new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
        text: line,
        actorId,
        actionKey,
        displayText,
        isSystem: !actorId,
        cardLabel: actionCardLabel(line, snapshot),
      },
      ...actionLogs.value,
    ].slice(0, MAX_LOGS);
  }

  function clearActionLogs() {
    actionLogs.value = [];
    logSeq = 0;
    lastFingerprint = "";
  }

  async function connect(options?: string | ConnectOptions): Promise<boolean> {
    if (connectInFlight) {
      return false;
    }
    const query = new URLSearchParams(window.location.search);
    const resolvedOptions: ConnectOptions =
      typeof options === "string"
        ? { nameOverride: options }
        : {
            nameOverride: options?.nameOverride,
            roomId: options?.roomId,
            playerToken: options?.playerToken,
            hostKey: options?.hostKey,
            forceNew: Boolean(options?.forceNew),
            reconnecting: Boolean(options?.reconnecting),
            preserveState: Boolean(options?.preserveState),
            matchmaking: Boolean(options?.matchmaking),
            freshMatch: options?.freshMatch,
            exposeRoomIdInUrl: Boolean(options?.exposeRoomIdInUrl),
          };
    const forceNew = Boolean(resolvedOptions.forceNew || query.get("new") === "1");
    const reconnecting = Boolean(resolvedOptions.reconnecting);
    const preserveState = !forceNew && Boolean(resolvedOptions.preserveState || reconnecting);
    const matchmaking = Boolean(resolvedOptions.matchmaking);
    const exposeRoomIdInUrl = Boolean(
      resolvedOptions.exposeRoomIdInUrl || (!matchmaking && query.get("roomId")?.trim()),
    );

    suppressReconnect = false;
    connectInFlight = true;
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    connectionState.value = reconnecting ? "reconnecting" : "connecting";
    publicSnapshotReady.value = false;
    const connectionSeq = ++activeConnectionSeq;
    const isActiveConnection = () => activeConnectionSeq === connectionSeq;
    try {
      const client = withSafeBrowserStorage(() => new Client(WS_URL));
      clearMissingHandSyncTimer();
      const previousRoom = room.value;
      room.value = null;
      connected.value = false;
      if (!preserveState) {
        activeRoomId.value = "";
        resetClientRoomState({ keepJoinError: true });
      }
      if (previousRoom && !preserveState) {
        try {
          suppressReconnect = true;
          await previousRoom.leave();
        } catch {
          // ignore stale leave errors when switching rooms
        } finally {
          suppressReconnect = false;
        }
      }

      if (forceNew) {
        clearStored(LEGACY_TOKEN_KEY);
        clearStored(NAME_KEY);
        clearStored(ROOM_KEY);
      }

      const queryRoomId = resolvedOptions.roomId?.trim() || query.get("roomId")?.trim() || "";
      const queryToken = resolvedOptions.playerToken?.trim() || query.get("playerToken")?.trim() || "";
      const queryName = query.get("playerName")?.trim() ?? "";
      const cachedRoomId = readStored(ROOM_KEY);
      const cachedName = readStored(NAME_KEY);
      const desiredName = String(resolvedOptions.nameOverride ?? "").trim() || queryName || cachedName || playerName;
      localPlayerName.value = desiredName;
      const initialRoomId = matchmaking
        ? ""
        : queryRoomId || cachedRoomId || (await createCompatibilityPracticeRoomId());
      pendingConnectionRoomId = initialRoomId;
      const cachedToken = (initialRoomId && readStored(tokenKey(initialRoomId))) ||
        (cachedRoomId === initialRoomId ? readStored(LEGACY_TOKEN_KEY) : "");
      const desiredToken = queryToken || cachedToken || generateLocalPlayerToken();
      const profileToken = ensureGuestProfileToken();
      playerToken.value = desiredToken;
      if (preserveState && !activeRoomId.value) {
        activeRoomId.value = initialRoomId;
      }
      if (initialRoomId) {
        writeStored(tokenKey(initialRoomId), desiredToken);
      }
      writeStored(NAME_KEY, desiredName);

      let joined: Room;
      try {
        joined = matchmaking
          ? await client.joinOrCreate("four-color", {
              name: desiredName,
              playerToken: desiredToken,
              profileToken,
              analyticsVisitId: productVisitId(),
              roomMode: "match",
              matchOpen: true,
              // Omitting this filter lets ordinary arrivals fill replay seats.
              ...(resolvedOptions.freshMatch ? { freshMatch: true } : {}),
            })
          : await client.joinById(initialRoomId, {
              name: desiredName,
              playerToken: desiredToken,
              profileToken,
              analyticsVisitId: productVisitId(),
              hostKey: resolvedOptions.hostKey,
            });
      } catch (error) {
        const closeCode =
          error instanceof MatchMakeError
            ? error.code
            : Number((error as { code?: unknown } | null)?.code);
        if (terminalJoinFailureMessage(error)) {
          throw error;
        }
        if (reconnecting || matchmaking) {
          throw error;
        }
        if (queryRoomId) {
          throw new Error("房间不存在或已关闭，请让房主重新分享邀请链接。");
        }
        clearStored(ROOM_KEY);
        const fallbackRoomId = await createCompatibilityPracticeRoomId();
        pendingConnectionRoomId = fallbackRoomId;
        writeStored(tokenKey(fallbackRoomId), desiredToken);
        joined = await client.joinById(fallbackRoomId, {
          name: desiredName,
          playerToken: desiredToken,
          profileToken,
          analyticsVisitId: productVisitId(),
          hostKey: resolvedOptions.hostKey,
        });
      }
      // This app restores stable seats with its room-scoped playerToken. The
      // server intentionally does not use Colyseus allowReconnection(), so the
      // SDK's independent retry loop can only race our authoritative recovery.
      joined.reconnection.enabled = false;
      if (!isActiveConnection()) {
        suppressReconnect = true;
        await joined.leave().catch(() => undefined);
        return false;
      }
      room.value = joined;
      myId.value = joined.sessionId;
      connected.value = true;
      joinError.value = "";
      reconnectAttempts = 0;
      reconnectAttempt.value = 0;
      activeRoomId.value = joined.roomId || initialRoomId;
      pendingConnectionRoomId = "";
      if (reconnecting || preserveState) {
        connectionState.value = "restored";
        restoredNoticeTimer = window.setTimeout(() => {
          restoredNoticeTimer = null;
          if (connected.value && room.value === joined) {
            connectionState.value = "connected";
          }
        }, RESTORED_NOTICE_MS);
      } else {
        connectionState.value = "connected";
      }
      if (joined.roomId) {
        writeStored(ROOM_KEY, joined.roomId);
        if (exposeRoomIdInUrl) {
          updateInviteUrl(joined.roomId);
        }
      }

      const isCurrentJoinedRoom = () =>
        isActiveConnection() && room.value === joined && activeRoomId.value === (joined.roomId || initialRoomId);

      joined.onStateChange((next) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        applySnapshot(next);
      });
      joined.onMessage("room_snapshot", (payload: RoomStateSnapshot) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        applySnapshot(payload, "explicit");
      });
      joined.onMessage("connection_probe_ack", (payload: { nonce?: unknown }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        const nonce = Number(payload?.nonce);
        if (!Number.isSafeInteger(nonce) || nonce !== pendingConnectionProbeNonce) {
          return;
        }
        clearPendingConnectionProbe();
      });
      joined.onMessage("private_hand", (payload: Card[] | { cards?: Card[] }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        privateStateAuthoritySeq += 1;
        privateHand.value = sortHandCards(asCardArray(payload));
        privateHandFingerprint = buildCardIdFingerprint(privateHand.value);
        if (privateHandCountMatches()) {
          clearMissingHandSyncTimer();
        } else {
          requestSyncState("stale_private_hand_message");
          startMissingHandSyncTimer();
        }
      });
      joined.onMessage(
        "available_actions",
        (payload: AvailableAction[] | { items?: AvailableAction[]; decisionTimer?: unknown }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        privateStateAuthoritySeq += 1;
        availableActions.value = normalizeAvailableActions(payload);
        applyDecisionTimer(Array.isArray(payload) ? undefined : payload?.decisionTimer);
        availableActionsFingerprint = buildAvailableActionsFingerprint(availableActions.value);
        },
      );
      joined.onMessage("action_received", (payload: { decisionKey?: string; message?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        const decisionKey = String(payload?.decisionKey ?? "").trim();
        const currentDecisionKey = decisionTimer.value.decisionKey;
        if (decisionKey && currentDecisionKey && decisionKey !== currentDecisionKey) {
          return;
        }
        if (
          actionFeedback.value?.status === "pending" &&
          actionFeedback.value.decisionKey &&
          decisionKey &&
          actionFeedback.value.decisionKey !== decisionKey
        ) {
          return;
        }
        showActionFeedback({
          status: "received",
          message: "",
          decisionKey,
          visible: false,
        });
      });
      joined.onMessage("quick_phrase", (payload: { seatId?: unknown; phraseId?: unknown; sequence?: unknown }) => {
        if (!isCurrentJoinedRoom()) return;
        const seatId = String(payload?.seatId ?? "");
        const phraseId = String(payload?.phraseId ?? "");
        if (!seatId || !QUICK_PHRASES_BY_ID.has(phraseId)) return;
        const isLocalEcho = Boolean(
          pendingLocalQuickPhrase &&
          pendingLocalQuickPhrase.seatId === seatId &&
          pendingLocalQuickPhrase.phraseId === phraseId &&
          Date.now() - pendingLocalQuickPhrase.sentAt < 5_000,
        );
        if (isLocalEcho) pendingLocalQuickPhrase = null;
        presentQuickPhrase(seatId, phraseId, Number(payload?.sequence ?? Date.now()), {
          play: !isLocalEcho,
        });
      });
      joined.onMessage("action_rejected", (payload: { reason?: string; decisionKey?: string; message?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        const reason = String(payload?.reason ?? "unknown");
        const decisionKey = String(payload?.decisionKey ?? decisionTimer.value.decisionKey).trim();
        if (decisionKey && decisionTimer.value.decisionKey && decisionKey !== decisionTimer.value.decisionKey) {
          return;
        }
        pushLog(`ACTION_REJECTED ${reason}`);
        showActionFeedback(
          {
            status: "rejected",
            message: String(payload?.message ?? "").trim() || "这次操作没有生效，请按当前提示重新选择。",
            decisionKey,
          },
          ACTION_REJECTED_VISIBLE_MS,
        );
      });
      joined.onMessage("hu_result", (payload: { winnerId: string; groups: string[] }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        huResult.value = payload;
        pushLog(`HU_RESULT ${payload.winnerId}`);
      });
      joined.onMessage("round_result", (payload: RoundResultPayload) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        privateStateAuthoritySeq += 1;
        roundResult.value = normalizeRoundResultPayload(payload);
        pushLog(`ROUND_RESULT ${payload.winnerId ?? "-"}`);
      });
      joined.onMessage("debug_applied", (payload: {
        scenario: string;
        ok: boolean;
        ts: number;
        actions?: AvailableAction[];
      }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        debugApplied.value = payload;
      });
      joined.onMessage("session_token", (payload: SessionTokenPayload) => {
        if (!isActiveConnection() || room.value !== joined) {
          return;
        }
        playerToken.value = payload.playerToken;
        mySeatId.value = payload.seatId;
        writeStored(NAME_KEY, desiredName);
        if (payload.roomId) {
          if (payload.roomId !== activeRoomId.value) {
            activeRoomId.value = payload.roomId;
            stateSyncFingerprint = "";
            lastFingerprint = "";
          }
          writeStored(ROOM_KEY, payload.roomId);
          writeStored(tokenKey(payload.roomId), payload.playerToken);
          if (exposeRoomIdInUrl) {
            updateInviteUrl(payload.roomId);
          }
        }
        pushLog(`SEAT ${payload.seatId}${payload.reclaimed ? " RECLAIM" : " JOIN"}`);
        void fetchPrivateState("seat_confirmed");
      });
      joined.onMessage("friend_seats", (inbox: FriendSeatInbox) => {
        if (isCurrentJoinedRoom()) friendSeatInbox.value = inbox;
      });
      joined.onMessage("lobby_presence", (payload: { roomId?: string; seated?: boolean }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        if (payload?.seated === false) {
          mySeatId.value = "";
          privateHand.value = [];
          listeningHints.value = null;
          availableActions.value = [];
          privateHandFingerprint = "";
          availableActionsFingerprint = "";
        }
      });
      joined.onMessage("session_replaced", (payload: { message?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        stopTerminalRecovery(payload?.message || TERMINAL_ROOM_CLOSE_MESSAGES[4102]);
      });
      joined.onMessage("join_error", (payload: { message: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        joinError.value = payload?.message ?? "加入失败";
        pushLog(`ERROR ${joinError.value}`);
      });
      joined.onMessage("lobby_error", (payload: { code?: string; message?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        joinError.value = payload?.message || "大厅操作失败";
      });
      joined.onMessage("removed_from_room", (payload: { reason?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        const reason = payload?.reason || "你已离开房间";
        returnToModeLobbyFromRoom(reason);
      });
      joined.onMessage("room_dissolved", (payload: { reason?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        returnToModeLobbyFromRoom(payload?.reason || TERMINAL_ROOM_CLOSE_MESSAGES[4110]);
      });
      joined.onMessage("match_settlement_closed", () => {
        if (isCurrentJoinedRoom()) detachMatchSettlement();
      });
      joined.onMessage("declare_rejected", (payload: { reason?: string }) => {
        if (!isCurrentJoinedRoom()) {
          return;
        }
        declareError.value = payload?.reason ?? "开局确认失败";
        pushLog(`DECLARE_REJECTED ${declareError.value}`);
      });
      joined.onLeave((code) => {
        if (!isActiveConnection() || room.value !== joined) {
          return;
        }
        if (code === MATCH_REPLAY_CLOSED) {
          detachMatchSettlement();
          return;
        }
        if (code === 4110) {
          returnToModeLobbyFromRoom(TERMINAL_ROOM_CLOSE_MESSAGES[4110]);
          return;
        }
        const terminalMessage = TERMINAL_ROOM_CLOSE_MESSAGES[code];
        if (terminalMessage) {
          stopTerminalRecovery(terminalMessage);
          return;
        }
        clearMissingHandSyncTimer();
        connected.value = false;
        scheduleReconnect("room_leave");
      });
      joined.onError((code, message) => {
        if (!isActiveConnection() || room.value !== joined) {
          return;
        }
        const terminalMessage = TERMINAL_ROOM_CLOSE_MESSAGES[code];
        if (terminalMessage) {
          stopTerminalRecovery(terminalMessage);
          return;
        }
        clearMissingHandSyncTimer();
        joinError.value = message || "房间连接异常";
        connected.value = false;
        scheduleReconnect("room_error");
      });
      const rawSocket = (joined as { connection?: { transport?: { ws?: any } } }).connection?.transport?.ws;
      if (rawSocket && typeof rawSocket.addEventListener === "function") {
        rawSocket.addEventListener("close", (event: CloseEvent) => {
          if (!isCurrentJoinedRoom()) {
            return;
          }
          void event;
          connected.value = false;
          scheduleReconnect("socket_close");
        });
      }
      if (joined.state) {
        applySnapshot(joined.state);
      }
      // A successful SDK join only confirms receipt of the server handshake.
      // Repeat its idempotent acknowledgment using an owned ArrayBuffer, after
      // all listeners are installed. Until this reaches the server, snapshots
      // and probe replies remain queued and the empty schema cannot recover.
      if (rawSocket?.readyState === WebSocket.OPEN) {
        rawSocket.send(new Uint8Array([Protocol.JOIN_ROOM]).buffer);
      }
      requestSyncState("after_join");
      startConnectionProbes(joined);
      void fetchPrivateState("after_join");
      return true;
    } catch (error) {
      if (!isActiveConnection()) {
        return false;
      }
      const message = error instanceof Error ? error.message : "加入房间失败";
      pushLog(`ERROR ${message}`);
      connected.value = false;
      room.value = null;
      const terminalMessage = terminalJoinFailureMessage(error);
      if (terminalMessage) {
        stopTerminalRecovery(terminalMessage);
      } else if (preserveState) {
        connectionState.value = navigator.onLine ? "retry_wait" : "offline";
        joinError.value = navigator.onLine
          ? `暂时未能恢复牌局，系统会继续重试（第 ${Math.max(1, reconnectAttempt.value)} 次）。`
          : "网络已断开，联网后会自动恢复牌局。";
      } else {
        joinError.value = message;
        connectionState.value = "failed";
        activeRoomId.value = "";
        resetClientRoomState({ keepJoinError: true, keepLogs: true });
      }
    } finally {
      if (isActiveConnection()) {
        connectInFlight = false;
        pendingConnectionRoomId = "";
      }
    }
    return false;
  }

  function sendAction(input: ActionRequest): ActionSendResult {
    if (offlinePractice) {
      if (offlineInputLocked()) return "locked";
      const rawAction = typeof input === "string" ? input : input.action;
      const action = normalizeAction(rawAction);
      if (!action) return "invalid";
      const candidateId = typeof input === "string" ? undefined : input.candidateId;
      const deferred = typeof input === "string" ? undefined : input.deferred;
      const accepted = offlinePractice.submitAction({ action, candidateId, deferred });
      if (!accepted) return "invalid";
      clearActionFeedback();
      applyOfflinePracticeView();
      scheduleOfflineAutomation();
      return "sent";
    }
    if (!room.value) {
      return "disconnected";
    }
    if (typeof input === "string") {
      const action = normalizeAction(input);
      if (!action) {
        return "invalid";
      }
      const decisionKey = decisionTimer.value.decisionKey;
      if (actionSubmissionLocked(decisionKey)) {
        return "locked";
      }
      if (safeRoomSend("action", decisionKey ? { action, decisionKey } : { action })) {
        beginActionSubmission(decisionKey);
        return "sent";
      } else {
        reportUnsentAction(decisionKey);
        return "disconnected";
      }
    }
    const action = normalizeAction(input.action);
    if (!action) {
      return "invalid";
    }
    const candidateId = typeof input.candidateId === "string" ? input.candidateId.trim() : "";
    const decisionKey = decisionTimer.value.decisionKey;
    if (actionSubmissionLocked(decisionKey)) {
      return "locked";
    }
    if (candidateId) {
      if (safeRoomSend("action", { action, candidateId, ...(input.deferred ? { deferred: true } : {}), ...(decisionKey ? { decisionKey } : {}) })) {
        beginActionSubmission(decisionKey);
        return "sent";
      } else {
        reportUnsentAction(decisionKey);
        return "disconnected";
      }
    }
    if (safeRoomSend("action", { action, ...(input.deferred ? { deferred: true } : {}), ...(decisionKey ? { decisionKey } : {}) })) {
      beginActionSubmission(decisionKey);
      return "sent";
    } else {
      reportUnsentAction(decisionKey);
      return "disconnected";
    }
  }

  function sendDiscardCard(cardId: string): boolean {
    if (offlinePractice) {
      if (offlineInputLocked() || !cardId || !offlinePractice.discard(cardId)) return false;
      clearActionFeedback();
      applyOfflinePracticeView();
      scheduleOfflineAutomation();
      return true;
    }
    if (!room.value || !cardId) {
      return false;
    }
    const decisionKey = decisionTimer.value.decisionKey;
    if (actionSubmissionLocked(decisionKey)) {
      return false;
    }
    if (safeRoomSend("discard_card", { cardId, ...(decisionKey ? { decisionKey } : {}) })) {
      beginActionSubmission(decisionKey);
      return true;
    }
    reportUnsentAction(decisionKey);
    return false;
  }

  function declareFish(fishCardIds: string[]) {
    declareError.value = "";
    if (offlinePractice) {
      if (offlineInputLocked()) return false;
      const accepted = offlinePractice.declareFish(fishCardIds);
      if (!accepted) declareError.value = "亮鱼组合不合法或牌已变化，请重新选择。";
      applyOfflinePracticeView();
      scheduleOfflineAutomation();
      return accepted;
    }
    if (!connected.value || !safeRoomSend("declare_fish", { fishCardIds })) {
      declareError.value = "网络连接不稳定，亮鱼声明没有发出；恢复后请重新提交。";
      return false;
    }
    return true;
  }

  function declareKongs(count: number) {
    declareError.value = "";
    if (offlinePractice) {
      if (offlineInputLocked()) return false;
      const accepted = offlinePractice.declareKongs(count);
      if (!accepted) declareError.value = "坎数超过当前手牌可声明数量，请重新选择。";
      applyOfflinePracticeView();
      scheduleOfflineAutomation();
      return accepted;
    }
    if (!connected.value || !safeRoomSend("declare_kongs", count)) {
      declareError.value = "网络连接不稳定，坎声明没有发出；恢复后请重新提交。";
      return false;
    }
    return true;
  }

  function debugSetup(scenario: string) {
    safeRoomSend("debug_setup", scenario);
  }

  function debugAdvanceOfflinePracticeAsBot(): boolean {
    if (!offlinePractice || offlineInputLocked()) return false;
    const view = offlinePractice.view();
    const human = view.players[0];
    let accepted = false;
    if (view.phase === "declaring" && human?.declarationStep === "fish") {
      const payload = offlinePractice.gameSession.buildDefaultDeclarationPayload(view.privateHand);
      accepted = offlinePractice.declareFish(payload.fishCardIds);
    } else if (view.phase === "declaring" && human?.declarationStep === "kong") {
      const maximum = offlinePractice.gameSession.buildDeclarationSelection(
        view.privateHand,
        { declaredKongs: Number.MAX_SAFE_INTEGER },
      ).declaredKongs;
      accepted = offlinePractice.declareKongs(maximum);
    } else if (view.decisionTimer.legalDiscardCardIds.length > 0) {
      const discard = offlinePractice.gameSession.chooseBotDiscard({
        hand: view.privateHand,
        visibleCards: [],
        declaredKongs: Number(human?.declaredKongs ?? 0),
        strength: 50,
        random: Math.random,
      });
      accepted = offlinePractice.discard(discard?.id ?? view.decisionTimer.legalDiscardCardIds[0]!);
    } else if (view.availableActions.length > 0 && view.responseCard) {
      const entry = view.availableActions.find((item) => item.action === "hu" && item.enabled)
        ?? view.availableActions.find((item) => item.action === "chi" && item.deferred && item.candidates?.length)
        ?? view.availableActions.find((item) => item.enabled && item.action !== "pass")
        ?? view.availableActions.find((item) => item.enabled);
      accepted = entry ? offlinePractice.submitAction({
        action: entry.action,
        candidateId: entry.candidates?.[0]?.id,
        deferred: entry.deferred,
      }) : false;
    }
    if (!accepted) return false;
    applyOfflinePracticeView();
    scheduleOfflineAutomation();
    return true;
  }

  function sendFriendSeat(command: FriendSeatCommand): void {
    joinError.value = "";
    if (!safeRoomSend("friend_seat", command)) joinError.value = "网络未连接，未发送座位操作，请重试。";
  }

  function startGame(waitingRevision?: number): boolean {
    clearActionLogs();
    joinError.value = "";
    return offlinePractice ? true : safeRoomSend("start_game", waitingRevision === undefined ? undefined : { waitingRevision });
  }

  function nextRound(): boolean {
    clearActionLogs();
    if (offlinePractice) {
      if (offlineInputLocked() || offlinePractice.state.phase !== "ended") return false;
      cancelOfflineAutomation();
      beginLocalPracticeRound();
      scheduleOfflineAutomation();
      return true;
    }
    return safeRoomSend("next_round");
  }

  function returnLobby(): boolean {
    clearActionLogs();
    return safeRoomSend("return_lobby");
  }

  function acceptSettlement(roundNumber: number): boolean {
    return safeRoomSend("accept_settlement", { roundNumber });
  }

  function dissolveRoom() {
    joinError.value = "";
    safeRoomSend("dissolve_room");
  }

  function setScoringMode(mode: "single" | "cumulative") {
    joinError.value = "";
    safeRoomSend("set_scoring_mode", { mode });
  }

  function setLobbyReady(ready: boolean): boolean {
    joinError.value = "";
    return safeRoomSend("set_lobby_ready", { ready });
  }

  function setAutoPlay(enabled: boolean) {
    safeRoomSend("set_auto_play", { enabled });
  }

  function debugApplyRoomSnapshot(
    patch: Partial<RoomStateSnapshot> & Record<string, unknown>,
    source: "schema" | "explicit" = "explicit",
  ): void {
    if (!state.value) {
      return;
    }
    applySnapshot({
      ...state.value,
      ...patch,
      roomId: state.value.roomId ?? activeRoomId.value,
      players: patch.players ?? state.value.players,
    }, source);
  }

  async function leaveRoom(targetRoomId = ""): Promise<void> {
    if (offlinePractice) {
      if (!offlinePractice.roundResult) persistOfflinePractice(false);
      cancelOfflineAutomation();
      offlineHiddenAt = null;
      clearOfflineOpeningPresentation();
      offlinePractice = null;
      setOfflinePracticeAnalyticsDisabled(false);
      connected.value = false;
      connectionState.value = "idle";
      activeRoomId.value = "";
      resetClientRoomState();
      return;
    }
    const departingRoom = room.value;
    const finishedTutorial = Boolean(tutorial.value && state.value?.phase === "ended");
    const departingRoomId = targetRoomId.trim() || activeRoomId.value.trim() || pendingConnectionRoomId;
    suppressReconnect = true;
    activeConnectionSeq += 1;
    connectInFlight = false;
    pendingConnectionRoomId = "";
    clearMissingHandSyncTimer();
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    room.value = null;
    connected.value = false;
    connectionState.value = "idle";
    reconnectAttempt.value = 0;
    reconnectAttempts = 0;
    clearStored(ROOM_KEY);
    clearStored(LEGACY_TOKEN_KEY);
    if (departingRoomId) {
      clearStored(tokenKey(departingRoomId));
    }
    playerToken.value = "";
    activeRoomId.value = "";
    resetClientRoomState();
    const url = new URL(window.location.href);
    url.searchParams.delete("roomId");
    url.searchParams.delete("playerToken");
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", url.toString());
    if (departingRoom) {
      const leave = departingRoom.leave().catch(() => undefined);
      // The SDK waits for a server close frame. A finished tutorial must not
      // block entry into a local game if the socket has gone half-open.
      if (!finishedTutorial) await leave;
    }
  }

  function claimSeat(seatIndex: number): boolean {
    joinError.value = "";
    return safeRoomSend("claim_seat", { seatIndex });
  }

  function addBot(seatIndex: number, strength = 50) {
    joinError.value = "";
    safeRoomSend("add_bot", { seatIndex, strength });
  }

  function fillBots() {
    joinError.value = "";
    safeRoomSend("fill_bots");
  }

  function updateBot(seatIndex: number, strength: number) {
    safeRoomSend("update_bot", { seatIndex, strength });
  }

  function removeSeat(seatIndex: number, occupancyId?: string) {
    joinError.value = "";
    safeRoomSend("remove_seat", { seatIndex, occupancyId });
  }

  function sendQuickPhrase(phraseId: string): boolean {
    const phrase = QUICK_PHRASES_BY_ID.get(String(phraseId ?? ""));
    const seatId = mySeatId.value;
    const now = Date.now();
    if (!phrase || !seatId || quickPhrase.value) {
      return false;
    }
    if (!safeRoomSend("quick_phrase", { phraseId: phrase.id })) {
      return false;
    }
    pendingLocalQuickPhrase = { seatId, phraseId: phrase.id, sentAt: now };
    // 必须在按钮手势内播放，才能兼容 iOS 与部分内嵌浏览器；服务端回声只确认送达并刷新展示时间。
    presentQuickPhrase(seatId, phrase.id, -now);
    return true;
  }

  function setQuickPhraseMuted(muted: boolean): void {
    quickPhraseMuted.value = muted;
    writeStoredValue(QUICK_PHRASE_MUTE_KEY, muted ? "1" : "0");
    if (muted) stopQuickPhraseAudio();
  }

  window.addEventListener("offline", handleBrowserOffline);
  window.addEventListener("online", handleBrowserOnline);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  document.addEventListener("pointerdown", primeQuickPhraseAudio, { capture: true, passive: true });
  document.addEventListener("keydown", primeQuickPhraseAudio, { capture: true });

  onUnmounted(() => {
    clearMissingHandSyncTimer();
    clearReconnectTimer();
    clearConnectionProbeTimers();
    clearRestoredNoticeTimer();
    clearActionFeedback();
    clearQuickPhrase();
    stopQuickPhraseAudio();
    window.removeEventListener("offline", handleBrowserOffline);
    window.removeEventListener("online", handleBrowserOnline);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    document.removeEventListener("pointerdown", primeQuickPhraseAudio, { capture: true });
    document.removeEventListener("keydown", primeQuickPhraseAudio, { capture: true });
    suppressReconnect = true;
    cancelOfflineAutomation();
    clearOfflineOpeningPresentation();
    offlinePractice = null;
    setOfflinePracticeAnalyticsDisabled(false);
    room.value?.leave();
  });

  const players = computed<PlayerState[]>(() => {
    return state.value?.players ?? [];
  });

  return {
    connected,
    connectionState,
    reconnectAttempt,
    myId,
    mySeatId,
    playerToken,
    activeRoomId,
    state,
    players,
    privateHand,
    acceptedStateRevision,
    publicSnapshotReady,
    listeningHints,
    quickPhrase,
    quickPhraseMuted,
    availableActions,
    huResult,
    roundResult,
    debugApplied,
    joinError,
    declareError,
    actionLogs,
    actionFeedback,
    matchClockSync,
    decisionTimer,
    connect,
    startOfflinePractice,
    hasSavedPractice, practiceStrength, localPracticeStats, setPracticeStrength, offlineProgressPersistent,
    retryConnection,
    clearActionLogs,
    sendAction,
    sendDiscardCard,
    declareFish,
    declareKongs,
    debugSetup,
    debugAdvanceOfflinePracticeAsBot,
    startGame,
    nextRound,
    acceptSettlement,
    returnLobby,
    dissolveRoom,
    setScoringMode,
    setLobbyReady,
    setAutoPlay,
    debugApplyRoomSnapshot,
    leaveRoom,
    friendSeatInbox,
    sendFriendSeat,
    claimSeat,
    addBot,
    fillBots,
    updateBot,
    removeSeat,
    sendTutorialCommand: (command: "next" | "restart") => safeRoomSend(`tutorial_${command}`),
    tutorial,
    sendQuickPhrase,
    setQuickPhraseMuted,
  };
}
