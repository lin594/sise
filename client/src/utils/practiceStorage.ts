import { computed, shallowRef } from "vue";
import { OfflinePracticeSession, type OfflinePracticeSnapshot, type PracticeStrength } from "@game-core/offline-practice-session";
import { readStoredValue, writeStoredValue } from "./safeStorage";

const storageKey = "sise_offline_practice_v1";

interface SavedPractice {
  id: string;
  resumeOnLoad: boolean;
  snapshot: OfflinePracticeSnapshot;
}

interface PracticeRecord {
  saved: SavedPractice | null;
  strength: PracticeStrength;
  rounds: number;
  wins: number;
  best: number | null;
  recentRounds: string[];
}

function readPractice(): PracticeRecord {
  const fallback: PracticeRecord = { saved: null, strength: 50, rounds: 0, wins: 0, best: null, recentRounds: [] };
  try {
    const raw = JSON.parse(readStoredValue(storageKey));
    const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
    const rounds = count(raw.rounds);
    const saved = typeof raw.saved?.id === "string" && raw.saved.snapshot?.version === 1 ? raw.saved : null;
    return {
      saved,
      strength: raw.strength === 20 || raw.strength === 85 ? raw.strength : 50,
      rounds,
      wins: Math.min(rounds, count(raw.wins)),
      best: rounds > 0 && Number.isSafeInteger(raw.best) ? raw.best : null,
      recentRounds: Array.isArray(raw.recentRounds) ? raw.recentRounds.filter((value: unknown) => typeof value === "string").slice(-64) : [],
    };
  } catch {
    return fallback;
  }
}

export function usePracticeStorage() {
  const record = shallowRef(readPractice());
  let memoryOnly = false;
  const hasSavedPractice = computed(() => Boolean(record.value.saved));
  const practiceStrength = computed(() => record.value.strength);
  const localPracticeStats = computed(() => ({ rounds: record.value.rounds, wins: record.value.wins, best: record.value.best }));

  function store(next: PracticeRecord): boolean {
    record.value = next;
    const persisted = writeStoredValue(storageKey, JSON.stringify(next));
    memoryOnly = !persisted;
    return persisted;
  }

  function currentRecord(): PracticeRecord {
    return memoryOnly ? record.value : readPractice();
  }

  function setPracticeStrength(strength: PracticeStrength): void {
    store({ ...currentRecord(), strength });
  }

  function restorePractice(onlyRecent: boolean, restart = false) {
    const current = currentRecord();
    const saved = current.saved;
    // The choice on screen belongs to one deal. A different tab may have
    // finished or replaced it while the tutorial or confirmation was open.
    if (!onlyRecent && saved?.id !== record.value.saved?.id) {
      record.value = current;
      throw new Error("本机练习进度已变化，请重新选择。");
    }
    if (restart) return null;
    if (!saved || (onlyRecent && !saved.resumeOnLoad)) return null;
    const session = OfflinePracticeSession.restore(saved.snapshot);
    if (!session) {
      store({ ...current, saved: null });
      if (!onlyRecent) throw new Error("上次练习无法恢复。请点「直接练一局」重新发牌。");
      return null;
    }
    return { id: saved.id, session };
  }

  function savePractice(id: string, session: OfflinePracticeSession, resumeOnLoad: boolean, replace = false): boolean {
    const current = currentRecord();
    if (!replace && current.saved?.id !== id) return false;
    const result = session.roundResult;
    if (!result) return store({ ...current, saved: { id, resumeOnLoad, snapshot: session.snapshot() } });
    if (current.recentRounds.includes(id)) return true;
    const score = result.players.find(player => player.clientId === session.humanSeatId)?.totalScore;
    if (score === undefined) return false;
    return store({
      ...current,
      saved: null,
      rounds: current.rounds + 1,
      wins: current.wins + Number(result.winnerId === session.humanSeatId),
      best: current.best === null ? score : Math.max(current.best, score),
      recentRounds: [...current.recentRounds, id].slice(-64),
    });
  }

  return { hasSavedPractice, practiceStrength, localPracticeStats, setPracticeStrength, restorePractice, savePractice };
}
