import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';
import { countRuleValidator } from './targetValidators';

// Shared by the schema and convex/commitments.ts. Kept apart so the schema does not import a
// module that registers functions. The rules live in reed-engine/commitments.ts.

export const commitmentStatus = v.union(v.literal('proposed'), v.literal('active'), v.literal('completed'), v.literal('partly'), v.literal('released'));
export const commitmentLeverValidator = v.union(v.literal('deadline'), v.literal('challenge'), v.literal('fresh_start'), v.literal('accountability'), v.literal('quiet'));
export const commitmentWoopValidator = v.object({
  wish: v.optional(v.string()),
  outcome: v.optional(v.string()),
  obstacle: v.optional(v.string()),
  ifThen: v.optional(v.string()),
});
/** Who closed it: the daily resolver after the end date, or the person. */
export const commitmentResolvedBy = v.union(v.literal('auto'), v.literal('person'));
export const commitmentLogEntryValidator = v.object({
  on: v.string(),
  kind: v.union(v.literal('progress'), v.literal('skip')),
  count: v.number(),
  note: v.optional(v.string()),
});

/** An experiment: the open question and explanation it tests (keys), and what to check at the end. */
export const commitmentExperimentValidator = v.object({ question: v.string(), explanation: v.string(), check: v.string() });

/** What a new commitment needs. Bounds are checked in `convex/commitments.ts`. */
export const commitmentDraftValidator = v.object({
  title: v.string(),
  finishLine: v.string(),
  dose: v.string(),
  targetCount: v.optional(v.number()),
  startsOn: v.string(),
  endsOn: v.string(),
  reserveSkips: v.optional(v.number()),
  woop: v.optional(commitmentWoopValidator),
  leverUsed: v.optional(commitmentLeverValidator),
  experiment: v.optional(commitmentExperimentValidator),
  status: v.optional(v.union(v.literal('proposed'), v.literal('active'))),
});
export type CommitmentDraft = Infer<typeof commitmentDraftValidator>;

export const commitmentsTable = defineTable({
  profileId: v.id('profiles'),
  title: v.string(),
  finishLine: v.string(),
  dose: v.string(),
  targetCount: v.optional(v.number()),
  completedCount: v.number(),
  /**
   * A commitment that counts itself: completedCount and targetCount follow this rule over the
   * commitment's days (convex/countedProgress.ts) instead of +1 taps. Frozen when it resolves.
   */
  rule: v.optional(countRuleValidator),
  startsOn: v.string(),
  endsOn: v.string(),
  reserveSkips: v.number(),
  usedSkips: v.number(),
  woop: v.optional(commitmentWoopValidator),
  status: commitmentStatus,
  leverUsed: v.optional(commitmentLeverValidator),
  /** Check-ins (progress and skips) by local day, newest last, bounded. Shows when they last showed up. */
  log: v.array(commitmentLogEntryValidator),
  resolutionSummary: v.optional(v.string()),
  resolvedAt: v.optional(v.number()),
  resolvedBy: v.optional(commitmentResolvedBy),
  /**
   * It tests an explanation of an open question (reed-engine/commitments.ts). Cleared when a
   * proposal is turned down or expires: it never ran, so there is no result.
   */
  experiment: v.optional(commitmentExperimentValidator),
  createdAt: v.number(),
  updatedAt: v.number(),
})
  .index('by_profile_id_and_status', ['profileId', 'status'])
  .index('by_profile_id_and_ends_on', ['profileId', 'endsOn'])
  .index('by_status_and_ends_on', ['status', 'endsOn'])
  .index('by_profile_id_and_experiment_question', ['profileId', 'experiment.question']);
