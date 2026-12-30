import { nextTick, type Ref } from "vue";
import type { useRoom } from "./useRoom";
import type { LobbyModeId } from "./useLobbyPresentation";
import type { TutorialTrack } from "@/types/game";
import { BACKEND_HTTP_URL } from "@/config/backend";
import { apiErrorMessage } from "@/utils/http";
import { beginProductMode, failProductMode, trackProductEvent } from "@/utils/productAnalytics";

export type StartingRoomMode = "practice" | "offline_practice" | "friends" | "quick_match" | null;
const HTTP_URL = BACKEND_HTTP_URL;
const TUTORIAL_ROOM_REQUEST_TIMEOUT_MS = 15_000;
type Room = ReturnType<typeof useRoom>;
type LifecycleOptions = Pick<Room, "state" | "tutorial" | "connected" | "connect" | "startOfflinePractice" | "leaveRoom" | "joinError" | "activeRoomId"> & {
  entryName: Ref<string>;
  entryInviteRoomId: Ref<string>;
  globalError: Ref<string>;
  enteredFrontLobby: Ref<boolean>;
  enteringLobby: Ref<boolean>;
  restoringStoredSession: Ref<boolean>;
  joiningFriendInvite: Ref<boolean>;
  startingRoomMode: Ref<StartingRoomMode>;
  pendingPracticeAutoStart: Ref<boolean>;
  selectedLobbyMode: Ref<LobbyModeId>;
  hasLobbySession: Readonly<Ref<boolean>>;
  generateRandomNickname: () => string;
  clearRoundStartPending: () => void;
  clearSeatClaimPending: () => void;
  clearLobbyReadyPending: () => void;
  clearSettlementTransitionPending: () => void;
  requestRoundStart: () => boolean;
  maybeAutoStartPractice: () => void;
};

async function createPracticeRoom(tutorialTrack?: TutorialTrack) {
  const tutorial = tutorialTrack !== undefined;
  const controller = tutorial ? new AbortController() : undefined;
  const timer = controller && window.setTimeout(() => controller.abort(), TUTORIAL_ROOM_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${HTTP_URL}/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "practice", tutorial, tutorialTrack }),
      signal: controller?.signal,
    });
    if (!response.ok) {
      throw new Error(await apiErrorMessage(response, "创建单人练习房间失败，请稍后重试。"));
    }
    const payload = await response.json() as { ok?: boolean; roomId?: string; hostKey?: string; message?: string };
    if (!payload?.ok || !payload.roomId) {
      throw new Error(payload?.message || "创建单人练习房间失败");
    }
    return { roomId: payload.roomId, hostKey: payload.hostKey };
  } catch (error) {
    if (controller?.signal.aborted) {
      throw new Error("创建教学房超时。你的答案已保留，可以再点一次「上桌演练」。");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Mode creation/entry and exit orchestration over the existing room client. */
export function useRoomLifecycle({ state, tutorial, connected, connect, startOfflinePractice, leaveRoom, joinError, activeRoomId, entryName, entryInviteRoomId, globalError, enteredFrontLobby, enteringLobby, restoringStoredSession, joiningFriendInvite, startingRoomMode, pendingPracticeAutoStart, selectedLobbyMode, hasLobbySession, generateRandomNickname, clearRoundStartPending, clearSeatClaimPending, clearLobbyReadyPending, clearSettlementTransitionPending, requestRoundStart, maybeAutoStartPractice }: LifecycleOptions) {
  async function returnToModeSelectionFromRoom(): Promise<void> {
    const departingRoomId = entryInviteRoomId.value || activeRoomId.value;
    restoringStoredSession.value = false;
    joiningFriendInvite.value = false;
    startingRoomMode.value = null;
    entryInviteRoomId.value = "";
    enteringLobby.value = false;
    globalError.value = "";
    await leaveRoom(departingRoomId);
    enteredFrontLobby.value = true;
    await nextTick();
    document.querySelector<HTMLButtonElement>("[data-testid='mode-practice_bots']")?.focus();
  }

  async function handleLeaveRoom(): Promise<void> {
    trackProductEvent("room_exit", { mode: tutorial.value ? "tutorial" : state.value?.roomMode });
    globalError.value = "";
    pendingPracticeAutoStart.value = false;
    clearRoundStartPending();
    clearSeatClaimPending();
    clearLobbyReadyPending();
    clearSettlementTransitionPending();
    await leaveRoom();
    entryInviteRoomId.value = "";
  }

  function startLobbyMode(mode: string) {
    if (enteringLobby.value || hasLobbySession.value) return;
    selectedLobbyMode.value = mode as LobbyModeId;
    startSelectedMode();
  }

  function startSelectedMode() {
    globalError.value = "";
    if (!hasLobbySession.value) {
      if (selectedLobbyMode.value === "friends") {
        void startFriendLobby();
      } else if (selectedLobbyMode.value === "quick_match") {
        void startQuickMatchLobby();
      } else {
        startOfflinePracticeLobby();
      }
      return;
    }
    if (state.value?.roomMode === "friends" || state.value?.roomMode === "match") {
      requestRoundStart();
    } else {
      requestPracticeAutoStart();
    }
  }

  function startOfflinePracticeLobby(restart = false) {
    if (enteringLobby.value || hasLobbySession.value) return;
    const nickname = entryName.value.trim().slice(0, 16) || generateRandomNickname();
    entryName.value = nickname;
    startingRoomMode.value = "offline_practice";
    enteringLobby.value = true;
    globalError.value = "";
    try {
      if (!startOfflinePractice(nickname, { restart })) throw new Error("单人练习启动失败，请重试。");
    } catch (error) {
      globalError.value = error instanceof Error ? error.message : "单人练习启动失败，请重试。";
      void nextTick(() => document.querySelector<HTMLButtonElement>("[data-testid='mode-practice_bots']")?.focus());
      startingRoomMode.value = null;
    } finally {
      enteringLobby.value = false;
    }
  }

  async function startQuickMatchLobby() {
    if (enteringLobby.value) {
      return;
    }
    const nickname = entryName.value.trim().slice(0, 16) || generateRandomNickname();
    entryName.value = nickname;
    startingRoomMode.value = "quick_match";
    enteringLobby.value = true;
    beginProductMode("match");
    try {
      const ok = await connect({
        nameOverride: nickname,
        forceNew: true,
        matchmaking: true,
      });
      if (!ok) {
        throw new Error(joinError.value || "暂时无法快速配桌，请稍后重试。");
      }
    } catch (error) {
      failProductMode();
      globalError.value = error instanceof Error ? error.message : "暂时无法快速配桌，请稍后重试。";
    } finally {
      enteringLobby.value = false;
      if (!connected.value) {
        startingRoomMode.value = null;
      }
    }
  }

  function requestPracticeAutoStart() {
    pendingPracticeAutoStart.value = true;
    maybeAutoStartPractice();
  }

  async function finishTutorial(action: "practice" | "restart" | "invite" | "return"): Promise<void> {
    if (enteringLobby.value || !tutorial.value || state.value?.phase !== "ended") return;
    enteringLobby.value = true;
    try {
      await handleLeaveRoom();
      enteredFrontLobby.value = true;
    } finally {
      enteringLobby.value = false;
    }
    if (action === "return") {
      await nextTick();
      document.querySelector<HTMLButtonElement>("[data-testid='tutorial-entry']")?.focus();
      return;
    }
    if (action === "invite") await startFriendLobby();
    if (action === "practice" || action === "restart") startOfflinePracticeLobby(action === "restart");
  }

  async function startPracticeLobby(tutorialTrack?: TutorialTrack) {
    if (enteringLobby.value) {
      return;
    }
    const nickname = entryName.value.trim().slice(0, 16) || generateRandomNickname();
    entryName.value = nickname;
    startingRoomMode.value = "practice";
    enteringLobby.value = true;
    globalError.value = "";
    beginProductMode(tutorialTrack ? "tutorial" : "practice");
    try {
      const { roomId, hostKey } = await createPracticeRoom(tutorialTrack);
      const ok = await connect({
        nameOverride: nickname,
        roomId,
        hostKey,
        forceNew: true,
      });
      if (!ok) {
        throw new Error(joinError.value || "进入大厅失败");
      }
      requestPracticeAutoStart();
    } catch (error) {
      failProductMode();
      globalError.value = error instanceof Error ? error.message : "进入大厅失败";
    } finally {
      enteringLobby.value = false;
      if (!connected.value) {
        startingRoomMode.value = null;
      }
    }
  }

  async function startFriendLobby() {
    if (enteringLobby.value) {
      return;
    }
    const nickname = entryName.value.trim().slice(0, 16) || generateRandomNickname();
    startingRoomMode.value = "friends";
    enteringLobby.value = true;
    beginProductMode("friends");
    try {
      const response = await fetch(`${HTTP_URL}/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "friends" }),
      });
      if (!response.ok) {
        throw new Error(await apiErrorMessage(response, "创建好友房失败，请稍后重试。"));
      }
      const payload = (await response.json()) as { ok?: boolean; roomId?: string; hostKey?: string; message?: string };
      if (!payload.ok || !payload.roomId || !payload.hostKey) {
        throw new Error(payload.message || "创建好友房失败");
      }
      const ok = await connect({
        nameOverride: nickname,
        roomId: payload.roomId,
        hostKey: payload.hostKey,
        forceNew: true,
        exposeRoomIdInUrl: true,
      });
      if (!ok) {
        throw new Error(joinError.value || "进入好友房失败");
      }
    } catch (error) {
      failProductMode();
      globalError.value = error instanceof Error ? error.message : "创建好友房失败";
    } finally {
      enteringLobby.value = false;
      if (!connected.value) {
        startingRoomMode.value = null;
      }
    }
  }

  return { returnToModeSelectionFromRoom, handleLeaveRoom, startLobbyMode, startSelectedMode, finishTutorial, startPracticeLobby, startOfflinePracticeLobby };
}
