export type TutorialTrack = "beginner" | "mahjong";

export function isTutorialTrack(value: unknown): value is TutorialTrack {
  return value === "beginner" || value === "mahjong";
}

const tutorialSteps = ["intro", "grab", "eat", "discard_chi", "peng", "discard_peng", "hu", "complete", "retry"] as const;
export type TutorialStep = typeof tutorialSteps[number];

export function isTutorialStep(value: unknown): value is TutorialStep {
  return tutorialSteps.some(step => step === value);
}

export interface TutorialView {
  step: TutorialStep;
  track: TutorialTrack;
}
