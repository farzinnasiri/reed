import { v } from 'convex/values';
import { setMetricsValidator } from './workout/validators';

export const targetSetValidator = v.object({
  metrics: setMetricsValidator,
  restSeconds: v.number(),
});
export const plannedExerciseValidator = v.object({
  exerciseCatalogId: v.id('exerciseCatalog'),
  targets: v.array(targetSetValidator),
  // What Reed wants from it that day: "easy, both directions".
  note: v.optional(v.string()),
});
export const plannedStatusValidator = v.union(
  v.literal('ready'),
  v.literal('started'),
  v.literal('completed'),
  v.literal('dismissed'),
  // A ready plan nobody started: its scheduled local day passed, or, unscheduled, a week went by.
  v.literal('expired'),
);
