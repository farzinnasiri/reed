export type RangeOfMotion = 'full' | 'top_partial' | 'bottom_partial' | 'mid_partial';

export type ExerciseSetupModifiers = {
  assistanceSupportKg?: number;
  inclineAngleDegrees?: number;
};

export type SetOutcomeDetails = {
  failedReps?: number;
  inclineAngleDegrees?: number;
  rangeOfMotion?: RangeOfMotion;
};

export type ModifierAwareCalculationContext = {
  derivedEffectiveLoadKg?: number | null;
  exerciseSetup?: ExerciseSetupModifiers | null;
  setOutcome?: SetOutcomeDetails | null;
};

export function getCompletedRepCount(metrics: Record<string, number>) {
  return roundMetric((metrics.reps ?? 0) + (metrics.leftReps ?? 0) + (metrics.rightReps ?? 0));
}

export function getRangeOfMotionWorkMultiplier(setOutcome: SetOutcomeDetails | null | undefined) {
  switch (setOutcome?.rangeOfMotion) {
    case 'top_partial':
    case 'bottom_partial':
    case 'mid_partial':
      // Deliberately neutral for now. ROM is captured as a raw fact, but final
      // scoring needs a product decision per exercise before it changes volume,
      // PRs, or Training Knowledge.
      return 1;
    case 'full':
    default:
      return 1;
  }
}

function roundMetric(value: number) {
  return Number.isInteger(value) ? value : Number(value.toFixed(2));
}
