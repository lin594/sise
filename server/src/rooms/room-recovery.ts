import { normalizeExposedGroupKinds } from "../game-core/exposed-kind.js";
import type { GameState } from "../schema/game-state.schema.js";
import { readTableTransitions } from "./flow/table-presentation.js";
import { isTutorialProgress, type TutorialProgress } from "./tutorial.js";
import type { ActionType, Card } from "../rules/types.js";
import { isRuleRef, type RuleRef } from "../game-core/ruleset.js";

export const ROOM_RECOVERY_VERSION = 2;
export const ACTIVE_ROOM_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1_000;
export const ENDED_ROOM_SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1_000;

export interface RecoveryPendingResponse {
  ownerId: string;
  card: Card;
  collectives: Array<[string, { action: ActionType; candidateId?: string }]>;
  collectiveResolved?: boolean;
  responsePhaseAfterNoResponse?: "local_upper" | "local_draw";
}

export interface RoomRecoveryPrivateState {
  tutorial?: TutorialProgress | null;
  ruleRef?: RuleRef;
  ruleVersion?: "legacy" | "1.0";
  roomIdleExpiresAt: number;
  deck: Card[];
  playerHands: Array<[string, Card[]]>;
  playerOrder: string[];
  botIds: string[];
  configuredBotIds: string[];
  seatByToken: Array<[string, string]>;
  baseNameBySeat: Array<[string, string]>;
  profileTokenBySeat: Array<[string, string]>;
  hostKey: string;
  hostKeyConsumed: boolean;
  pendingResponse: RecoveryPendingResponse | null;
  publicGeneralPool: Card[];
  dealerCard: Card | null;
  dealerPickerId: string | null;
  nextRoundSetup: { mode: "picker"; pickerId: string } | { mode: "fixed"; dealerId: string } | null;
  awaitingDiscardOwnerId: string | null;
  pendingFishDeclarations: Array<[string, Card[]]>;
  declareTimerTotalMs: number;
  responseTimerTotalMs: number;
  collectiveResponseEndsAt?: number;
  declareDecisionWindowId: number;
  responseDecisionWindowId: number;
  collectiveQueue: string[];
  collectiveCursor: number;
  collectiveResponderId: string | null;
  debugSeq: number;
  roundDealerId: string | null;
  pendingPresentationEnd?: { lastAction: string; winnerId: string | null; groups: string[] } | null;
  lastRoundResult: unknown | null;
}

export interface RoomRecoverySnapshot {
  version: typeof ROOM_RECOVERY_VERSION;
  roomId: string;
  savedAt: number;
  expiresAt: number;
  state: Record<string, unknown>;
  privateState: RoomRecoveryPrivateState;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteInteger(value: unknown): value is number {
  return Number.isFinite(value) && Number.isInteger(value);
}

function isEntryArray(value: unknown): value is Array<[string, unknown]> {
  return Array.isArray(value) && value.every(
    (entry) => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string",
  );
}

export function isRoomRecoverySnapshot(value: unknown): value is RoomRecoverySnapshot {
  if (!isObject(value) || value.version !== ROOM_RECOVERY_VERSION) {
    return false;
  }
  if (
    typeof value.roomId !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(value.roomId) ||
    !isFiniteInteger(value.savedAt) ||
    !isFiniteInteger(value.expiresAt) ||
    value.expiresAt <= value.savedAt ||
    !isObject(value.state) ||
    !isObject(value.privateState)
  ) {
    return false;
  }
  const state = value.state;
  const privateState = value.privateState;
  if (
    !["waiting", "declaring", "playing", "ended"].includes(String(state.phase ?? "")) ||
    !["practice", "friends", "match"].includes(String(state.roomMode ?? "")) ||
    !isObject(state.players)
  ) {
    return false;
  }
  return (
    (privateState.tutorial == null || (state.roomMode === "practice" && isTutorialProgress(privateState.tutorial))) &&
    (privateState.ruleRef === undefined || isRuleRef(privateState.ruleRef)) &&
    (privateState.ruleVersion === undefined || privateState.ruleVersion === "legacy" || privateState.ruleVersion === "1.0") &&
    isFiniteInteger(privateState.roomIdleExpiresAt) &&
    privateState.roomIdleExpiresAt >= 0 &&
    (privateState.roomIdleExpiresAt === 0 || privateState.roomIdleExpiresAt <= value.expiresAt) &&
    Array.isArray(privateState.deck) &&
    isEntryArray(privateState.playerHands) &&
    Array.isArray(privateState.playerOrder) &&
    Array.isArray(privateState.botIds) &&
    Array.isArray(privateState.configuredBotIds) &&
    isEntryArray(privateState.seatByToken) &&
    isEntryArray(privateState.baseNameBySeat) &&
    isEntryArray(privateState.profileTokenBySeat) &&
    typeof privateState.hostKey === "string" &&
    typeof privateState.hostKeyConsumed === "boolean" &&
    Array.isArray(privateState.publicGeneralPool) &&
    isEntryArray(privateState.pendingFishDeclarations) &&
    isFiniteInteger(privateState.declareTimerTotalMs) &&
    isFiniteInteger(privateState.responseTimerTotalMs) &&
    (privateState.collectiveResponseEndsAt === undefined || isFiniteInteger(privateState.collectiveResponseEndsAt)) &&
    isFiniteInteger(privateState.declareDecisionWindowId) &&
    isFiniteInteger(privateState.responseDecisionWindowId) &&
    Array.isArray(privateState.collectiveQueue) &&
    isFiniteInteger(privateState.collectiveCursor) &&
    isFiniteInteger(privateState.debugSeq)
  );
}

export function assertRoomRecoverySnapshot(value: unknown): asserts value is RoomRecoverySnapshot {
  if (!isRoomRecoverySnapshot(value)) {
    throw new Error("invalid or incompatible room recovery snapshot");
  }
}

export function cloneRoomRecoverySnapshot(snapshot: RoomRecoverySnapshot): RoomRecoverySnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as RoomRecoverySnapshot;
}

/** Repair committed melds only. A deferred Chi was recorded as Pass, never a Peng request. */
export function normalizeRecoveredMelds(state: GameState): void {
  const transitions = readTableTransitions(state.tableTransitionsJson);
  let relabeled = false;
  for (const [seatId, player] of state.players.entries()) {
    const sizes = Array.from(player.exposedGroupSizes);
    const cards = Array.from(player.exposedArea);
    const kinds = normalizeExposedGroupKinds(cards, sizes, Array.from(player.exposedGroupKinds));
    let offset = 0;
    for (const [index, size] of sizes.entries()) {
      if (!Number.isInteger(size) || size <= 0) continue;
      const start = offset;
      offset += size;
      if (kinds[index] !== "peng" || player.exposedGroupKinds[index] === "peng") continue;
      // Older snapshots may also omit the kind array entirely.
      while (player.exposedGroupKinds.length <= index) player.exposedGroupKinds.push("");
      player.exposedGroupKinds[index] = "peng";
      if (index === sizes.length - 1 && state.lastAction === `${seatId} CHI`) {
        state.lastAction = `${seatId} PENG`;
      }
      // Relabel just the matching presentation, preserving unrelated Chi and event timing.
      const group = cards.slice(start, offset);
      for (const event of transitions) {
        if (event.kind !== "meld" || event.action !== `${seatId} CHI` || event.moves.length !== size) continue;
        if (group.every(card => event.moves.some(move => move.card.id === card.id))) {
          event.action = `${seatId} PENG`;
          relabeled = true;
        }
      }
    }
  }
  if (relabeled) state.tableTransitionsJson = JSON.stringify(transitions);
}
