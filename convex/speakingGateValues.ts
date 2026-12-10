import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

// Shared by the schema and convex/speakingGate.ts. Kept apart so the schema does not import a
// module that registers functions. The rules live in reed-engine/speaking-gate.ts.

export const speakingTriggerValidator = v.union(
  v.literal('session_ended'),
  v.literal('evidence_recorded'),
  v.literal('quiet_week'),
  v.literal('fresh_start'),
  v.literal('season_boundary'),
  v.literal('experiment_ended'),
);

export const gateReasonValidator = v.union(
  v.literal('allowed'),
  v.literal('active_workout'),
  v.literal('quiet_hours'),
  v.literal('silent_standby'),
  v.literal('cooldown_active'),
  v.literal('budget_exhausted'),
  v.literal('recent_conversation'),
  v.literal('low_value'),
);

export const speakingCandidateStatusValidator = v.union(
  v.literal('evaluated_silent'),
  v.literal('sent'),
  v.literal('suppressed_by_gate'),
  v.literal('failed'),
);

export const proactiveOutcomeValidator = v.union(
  v.literal('pending'),
  v.literal('replied'),
  v.literal('acted'),
  v.literal('ignored'),
  v.literal('dismissed'),
);
export type ProactiveOutcomeValue = Infer<typeof proactiveOutcomeValidator>;

/** One row per profile: the attention budget, and when the daily sweep next looks at them. */
export const speakingBudgetsTable = defineTable({
  profileId: v.id('profiles'),
  weeklyAllowance: v.number(),
  consecutiveIgnored: v.number(),
  /** Bounded: last 14 days, at most 16 entries (reed-engine/speaking-gate.ts). */
  sentTimestamps: v.array(v.number()),
  standby: v.boolean(),
  standbyEnteredAt: v.optional(v.number()),
  standbyPingSentAt: v.optional(v.number()),
  cooldownUntil: v.number(),
  nextCheckAt: v.number(),
  updatedAt: v.number(),
})
  .index('by_profile_id', ['profileId'])
  .index('by_next_check_at', ['nextCheckAt']);

/**
 * What each trigger led to. Kept to the newest rows per profile. `outcome` exists only on sent
 * rows: it starts `pending` and resolves to a reply, an action, or ignored after the answer window.
 */
export const speakingCandidatesTable = defineTable({
  profileId: v.id('profiles'),
  trigger: speakingTriggerValidator,
  status: speakingCandidateStatusValidator,
  gateReason: gateReasonValidator,
  messageText: v.optional(v.string()),
  outboundMessageId: v.optional(v.id('outboundMessages')),
  outcome: v.optional(proactiveOutcomeValidator),
  createdAt: v.number(),
  resolvedAt: v.optional(v.number()),
})
  .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
  .index('by_outcome_and_created_at', ['outcome', 'createdAt']);
