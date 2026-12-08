import { v } from 'convex/values';

export const targetMetricKindValidator = v.union(
  v.literal('exerciseMaxLoadKg'),
  v.literal('exerciseRepsAtLoad'),
  v.literal('exerciseTotalReps'),
  v.literal('exerciseBestHoldSeconds'),
  v.literal('exerciseTotalDurationSeconds'),
  v.literal('cardioDistanceMeters'),
  v.literal('cardioDurationSeconds'),
  v.literal('cardioDistanceWithinDuration'),
  v.literal('sessionCount'),
  v.literal('trainingDays'),
);

export const targetCadenceValidator = v.union(
  v.literal('once'),
  v.literal('daily'),
  v.literal('weekly'),
  v.literal('total'),
);

/**
 * What counts toward a goal, checked against logged training (domains/goals/target-evaluation.ts):
 * a journey's tracked number (cadence `once`) or a commitment that counts itself (daily, weekly,
 * total).
 */
export const countRuleValidator = v.object({
  cadence: targetCadenceValidator,
  exerciseCatalogId: v.union(v.id('exerciseCatalog'), v.null()),
  metricKind: targetMetricKindValidator,
  minDurationSeconds: v.optional(v.number()),
  minLoadKg: v.optional(v.number()),
  minReps: v.optional(v.number()),
  threshold: v.number(),
  thresholdUnit: v.string(),
});

/** The number a journey tracks: a once-off outcome ("bench 100 kg"), from a local day, optionally by one. */
export const journeyTargetValidator = v.object({
  title: v.string(),
  rule: countRuleValidator,
  startsOn: v.string(),
  endsOn: v.optional(v.string()),
});
