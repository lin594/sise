import { createDeck } from "../rules/deck.js";
import type { Card } from "../rules/types.js";
import { isTutorialStep, isTutorialTrack, type TutorialStep, type TutorialTrack } from "../game-core/tutorial.js";

export interface TutorialProgress { seatId: string; step: TutorialStep; track?: TutorialTrack }
export function isTutorialProgress(value: unknown): value is TutorialProgress {
  if (!value || typeof value !== "object") return false;
  const p = value as TutorialProgress;
  return typeof p.seatId === "string" && p.seatId.length <= 128 && isTutorialStep(p.step)
    && (p.track === undefined || isTutorialTrack(p.track));
}

/** Production teaching fixture. Physical cards are removed exactly once from a full deck. */
export function createTutorialDeal() {
  const remaining = createDeck();
  const take = (id: string): Card => {
    const index = remaining.findIndex(card => card.id === id);
    if (index < 0) throw new Error("invalid built-in tutorial card");
    return remaining.splice(index, 1)[0]!;
  };
  const hand = ["red_ju_01", "red_ma_01", "green_ma_01", "green_ma_02", "yellow_ju_01", "yellow_ma_01", "white_shi_01", "white_pao_01"].map(take);
  const opponents = ["yellow_jiang_01", "green_jiang_01", "white_jiang_01"].map(take);
  const upper = take("white_zu_01");
  const draws = ["red_pao_01", "green_ma_03", "yellow_pao_01"].map(take);
  return { hand, opponents, upper, deck: [...draws, ...remaining] };
}

export function advanceTutorial(step: TutorialStep, action: string, cardId?: string): TutorialStep {
  if (step === "complete" || step === "retry") return step;
  if ((step === "intro" || step === "grab") && action === "pass") return "eat";
  if (step === "eat" && action === "chi") return "discard_chi";
  const discardedSingle = action === "discard" && (cardId === "white_shi_01" || cardId === "white_pao_01");
  if (step === "discard_chi" && discardedSingle) return "peng";
  if (step === "peng" && action === "peng") return "discard_peng";
  if (step === "discard_peng" && discardedSingle) return "hu";
  if (step === "hu" && action === "hu") return "hu"; // Completion requires authoritative settlement.
  return "retry";
}
