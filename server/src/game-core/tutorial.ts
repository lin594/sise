export type TutorialTrack = "beginner" | "mahjong";

export function isTutorialTrack(value: unknown): value is TutorialTrack {
  return value === "beginner" || value === "mahjong";
}

export const tutorialPlayableSteps = ["intro", "grab", "eat", "discard_chi", "peng", "discard_peng", "hu"] as const;
const tutorialSteps = [...tutorialPlayableSteps, "complete", "retry"] as const;

export function tutorialStepNumber(step: TutorialStep): number {
  return tutorialPlayableSteps.findIndex(value => value === step) + 1;
}
export type TutorialStep = typeof tutorialSteps[number];

export function isTutorialStep(value: unknown): value is TutorialStep {
  return tutorialSteps.some(step => step === value);
}

export interface TutorialView {
  step: TutorialStep;
  track: TutorialTrack;
}
