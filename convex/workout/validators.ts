import { v } from 'convex/values';
import { ownExerciseKinds, ownExerciseMuscles } from '../../domains/workout/own-exercises';

export const recipeKeyValidator = v.union(
  v.literal('standard_load'),
  v.literal('bodyweight_reps'),
  v.literal('assist_bodyweight'),
  v.literal('added_bodyweight'),
  v.literal('hold'),
  v.literal('weighted_hold'),
  v.literal('mobility_duration_intensity'),
  v.literal('unilateral_load_pair'),
  v.literal('unilateral_reps_pair'),
  v.literal('unilateral_duration_rpe_pair'),
  v.literal('unilateral_duration_distance_load_pair'),
  v.literal('cardio_manual_duration_rpe'),
  v.literal('cardio_manual_distance_time_rpe'),
  v.literal('cardio_live_duration_distance'),
  v.literal('cardio_live_duration_distance_pace'),
  v.literal('cardio_live_duration_distance_load'),
  v.literal('cardio_live_duration_floors'),
  v.literal('count'),
  v.literal('count_time'),
);

export const recipeKeyOrNullValidator = v.union(recipeKeyValidator, v.null());

export const setupModifierKeyValidator = v.union(v.literal('inclineAngle'), v.literal('assistanceSupport'));

export const setOutcomeDetailKeyValidator = v.union(v.literal('failure'), v.literal('rangeOfMotion'));

export const exerciseModifierCapabilitiesValidator = v.object({
  setup: v.array(setupModifierKeyValidator),
  setOutcome: v.array(setOutcomeDetailKeyValidator),
});

export const rangeOfMotionValidator = v.union(
  v.literal('full'),
  v.literal('top_partial'),
  v.literal('bottom_partial'),
  v.literal('mid_partial'),
);

export const setOutcomeDetailsValidator = v.object({
  failedReps: v.optional(v.number()),
  inclineAngleDegrees: v.optional(v.number()),
  rangeOfMotion: v.optional(rangeOfMotionValidator),
});

export const exerciseSetupModifiersValidator = v.object({
  assistanceSupportKg: v.optional(v.number()),
  inclineAngleDegrees: v.optional(v.number()),
});

export const liveCardioRecipeKeyValidator = v.union(
  v.literal('cardio_live_duration_distance'),
  v.literal('cardio_live_duration_distance_pace'),
  v.literal('cardio_live_duration_distance_load'),
  v.literal('cardio_live_duration_floors'),
);

/**
 * Stores a set's raw metric values as a string→number map.
 * Field-level validation (which keys are valid, min/max clamping) is
 * intentionally delegated to `validateRecipeMetrics` in the mutations
 * rather than being encoded at the schema level, because the valid keys
 * depend on the recipe key and Convex validators cannot express that
 * dependent constraint.
 */
export const setMetricsValidator = v.record(v.string(), v.number());

export const restProcessValidator = v.object({
  durationSeconds: v.number(),
  isRunning: v.boolean(),
  kind: v.literal('rest'),
  nextSetNumber: v.number(),
  remainingSeconds: v.number(),
  sessionExerciseId: v.id('liveSessionExercises'),
  startedAt: v.union(v.number(), v.null()),
});

export const liveCardioProcessValidator = v.object({
  elapsedSeconds: v.number(),
  isRunning: v.boolean(),
  kind: v.literal('live_cardio'),
  lastResumedAt: v.union(v.number(), v.null()),
  recipeKey: liveCardioRecipeKeyValidator,
  sessionExerciseId: v.id('liveSessionExercises'),
  startedAt: v.number(),
  trackedMetrics: v.record(v.string(), v.number()),
});

export const activeProcessValidator = v.union(v.null(), restProcessValidator, liveCardioProcessValidator);

/** An exercise someone made: themselves, or Reed for them. */
export const ownExerciseValidator = v.object({
  exerciseId: v.string(),
  how: v.optional(v.string()),
  kind: v.union(...ownExerciseKinds.map(({ value }) => v.literal(value))),
  muscle: v.union(v.null(), ...ownExerciseMuscles.map(({ value }) => v.literal(value))),
  name: v.string(),
  unit: v.optional(v.string()),
});
