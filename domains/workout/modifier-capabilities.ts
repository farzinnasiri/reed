import { resolveCatalogModifierOverride } from './catalog-modifier-overrides';

const setupModifierKeys = ['inclineAngle', 'assistanceSupport'] as const;
const setOutcomeDetailKeys = ['failure', 'rangeOfMotion'] as const;

type SetupModifierKey = (typeof setupModifierKeys)[number];
type SetOutcomeDetailKey = (typeof setOutcomeDetailKeys)[number];

export type ExerciseModifierCapabilities = {
  setup: SetupModifierKey[];
  setOutcome: SetOutcomeDetailKey[];
};

type ExerciseCapabilityInput = {
  canonicalFamily?: string;
  equipment?: string[];
  exerciseId: string;
  name: string;
  recipeKey?: string | null;
};

export const emptyExerciseModifierCapabilities: ExerciseModifierCapabilities = {
  setup: [],
  setOutcome: [],
};

export function resolveExerciseModifierCapabilities(input: ExerciseCapabilityInput): ExerciseModifierCapabilities {
  const catalogOverride = resolveCatalogModifierOverride(input);

  return normalizeExerciseModifierCapabilities({
    setup: catalogOverride?.setup ?? [
      ...(supportsAssistanceSupport(input) ? ['assistanceSupport' as const] : []),
    ],
    setOutcome: supportsStrengthOutcomeDetails(input) ? ['failure', 'rangeOfMotion'] : [],
  });
}

export function normalizeExerciseModifierCapabilities(
  capabilities: Partial<ExerciseModifierCapabilities> | null | undefined,
): ExerciseModifierCapabilities {
  return {
    setup: dedupeKnownKeys(capabilities?.setup ?? [], setupModifierKeys),
    setOutcome: dedupeKnownKeys(capabilities?.setOutcome ?? [], setOutcomeDetailKeys),
  };
}

function supportsAssistanceSupport(input: ExerciseCapabilityInput) {
  return input.recipeKey === 'assist_bodyweight';
}

function supportsStrengthOutcomeDetails(input: ExerciseCapabilityInput) {
  return Boolean(
    input.recipeKey &&
      !input.recipeKey.startsWith('cardio_') &&
      !input.recipeKey.startsWith('count') &&
      input.recipeKey !== 'hold' &&
      input.recipeKey !== 'weighted_hold' &&
      input.recipeKey !== 'mobility_duration_intensity',
  );
}

function dedupeKnownKeys<T extends string>(values: readonly string[], knownKeys: readonly T[]): T[] {
  const known = new Set<string>(knownKeys);
  return Array.from(new Set(values.filter((value): value is T => known.has(value))));
}
