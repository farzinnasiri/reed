import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { enqueueOutbound } from './outboundMessages';
import { loadProfileTimeZone } from './profileTimeZone';
import {
  gateReasonValidator,
  speakingCandidateStatusValidator,
  speakingTriggerValidator,
} from './speakingGateValues';
import {
  evaluateGate,
  isInsideQuietHours,
  newSpeakingBudget,
  recordProactiveOutcome,
  recordProactiveSent,
  recordUserInitiatedReturn,
  SPEAKING_GATE_RULES,
  sweepTrigger,
  type GateInput,
  type ProactiveOutcome,
  type SpeakingBudget,
  type SpeakingTrigger,
  type SpeakingVolume,
} from '../reed-engine/speaking-gate';

// Reed speaking first. Events (a workout ending) and a sweep (quiet week, the first of the month)
// raise triggers; the deterministic gate runs before any model call, and again on the thinker's
// candidate before it is enqueued. Replies, actions and silence feed the attention budget.
// The action that calls the thinker is convex/speakingGateAgent.ts. State machine: docs/state-machines.md §7.

const HOUR = 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 3 * HOUR;
const CHECK_INTERVAL_MS = 24 * HOUR;
const QUIET_HOURS_RETRY_MS = HOUR;
const SWEEP_BATCH = 25;
const EXPIRE_BATCH = 100;
const CANDIDATES_KEPT = 50;
/** Enough rows to see a quiet-week decision from the last seven days past the daily blocked ones. */
const RECENT_CANDIDATES = 30;
const MAX_SEND_DELAY_HOURS = 24;
const OUTBOUND_EXPIRES_AFTER_MS = 7 * 24 * HOUR;
export const SPEAKING_GATE_SOURCE = 'speaking_gate';

/** The Check-ins setting ("Only when it matters", "Normal", "Keep me accountable"). */
const VOLUME_BY_CHECK_INS: readonly SpeakingVolume[] = ['quiet', 'normal', 'proactive'];

const outreachKindValidator = v.union(
  v.literal('post_workout'),
  v.literal('absence_check_in'),
  v.literal('commitment_follow_up'),
  v.literal('goal_drift'),
  v.literal('reward'),
  v.literal('weekly_reflection'),
);

const decisionValidator = v.union(
  v.object({ type: v.literal('silent') }),
  v.object({ type: v.literal('failed') }),
  v.object({
    type: v.literal('send'),
    kind: outreachKindValidator,
    chatMessage: v.string(),
    pushTitle: v.string(),
    pushBody: v.string(),
    sendInHours: v.number(),
  }),
);

/** Profile save, onboarding and device registration make sure the sweep knows about them. */
export const ensureBudget = internalMutation({
  args: { profileId: v.id('profiles'), now: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await getOrCreateBudget(ctx, args.profileId, args.now ?? Date.now());
    return null;
  },
});

/** The cheap check before the thinker runs. A block is logged and costs no model call. */
export const admit = internalMutation({
  args: { profileId: v.id('profiles'), trigger: speakingTriggerValidator, now: v.number() },
  returns: v.object({ allow: v.boolean(), reason: gateReasonValidator }),
  handler: async (ctx, args) => {
    const row = await getOrCreateBudget(ctx, args.profileId, args.now);
    const signals = await loadSignals(ctx, args.profileId, args.now);
    const decision = evaluateGate(gateInput(signals, toBudget(row), args.trigger, args.now));
    if (!decision.allow) {
      await insertCandidate(ctx, { profileId: args.profileId, trigger: args.trigger, status: 'suppressed_by_gate', gateReason: decision.reason, createdAt: args.now });
    }
    return { allow: decision.allow, reason: decision.reason };
  },
});

/** The thinker's answer. The gate runs again on it, in this transaction, so two triggers cannot both send. */
export const recordDecision = internalMutation({
  args: {
    profileId: v.id('profiles'),
    trigger: speakingTriggerValidator,
    sessionId: v.optional(v.id('liveSessions')),
    now: v.number(),
    decision: decisionValidator,
  },
  returns: v.object({ status: speakingCandidateStatusValidator, reason: gateReasonValidator }),
  handler: async (ctx, args) => {
    const base = { profileId: args.profileId, trigger: args.trigger, createdAt: args.now };
    const { decision } = args;
    if (decision.type === 'failed') {
      await insertCandidate(ctx, { ...base, status: 'failed', gateReason: 'allowed' });
      return { status: 'failed' as const, reason: 'allowed' as const };
    }
    if (decision.type === 'silent') {
      await insertCandidate(ctx, { ...base, status: 'evaluated_silent', gateReason: 'low_value' });
      return { status: 'evaluated_silent' as const, reason: 'low_value' as const };
    }

    const row = await getOrCreateBudget(ctx, args.profileId, args.now);
    const signals = await loadSignals(ctx, args.profileId, args.now);
    const gate = evaluateGate(gateInput(signals, toBudget(row), args.trigger, args.now, { kind: decision.kind }));
    if (!gate.allow) {
      await insertCandidate(ctx, { ...base, status: 'suppressed_by_gate', gateReason: gate.reason, messageText: decision.chatMessage });
      return { status: 'suppressed_by_gate' as const, reason: gate.reason };
    }

    // The thinker may delay the message to a better hour. One that would land in quiet hours goes now instead (the gate cleared now).
    const delayed = args.now + Math.min(Math.max(decision.sendInHours, 0), MAX_SEND_DELAY_HOURS) * HOUR;
    const scheduledFor = args.trigger !== 'session_ended' && isInsideQuietHours(delayed, signals.timeZone, signals.quietHours) ? args.now : delayed;
    const sessionEnded = args.trigger === 'session_ended' && args.sessionId;
    const outboundMessageId = await enqueueOutbound(ctx, {
      body: decision.pushBody,
      channels: { push: true, reedChat: true },
      chatMessageText: decision.chatMessage,
      data: sessionEnded ? { screen: 'reed', sessionId: args.sessionId! } : { screen: 'reed' },
      // Same key as the old post-workout path, so a session is never reviewed twice across the switch.
      dedupeKey: sessionEnded ? `session-feedback:${args.sessionId}` : `speaking-gate:${args.profileId}:${args.trigger}:${Math.floor(args.now / CHECK_INTERVAL_MS)}`,
      expiresAt: scheduledFor + OUTBOUND_EXPIRES_AFTER_MS,
      kind: sessionEnded ? 'post_workout_feedback' : decision.kind,
      notificationKind: decision.kind === 'reward' ? 'reward' : 'coach_catchup',
      priority: 'normal',
      profileId: args.profileId,
      scheduledFor,
      source: SPEAKING_GATE_SOURCE,
      title: decision.pushTitle,
    });
    await insertCandidate(ctx, { ...base, status: 'sent', gateReason: 'allowed', messageText: decision.chatMessage, outboundMessageId, outcome: 'pending' });
    await saveBudget(ctx, row, recordProactiveSent(toBudget(row), scheduledFor), args.now);
    return { status: 'sent' as const, reason: 'allowed' as const };
  },
});

/**
 * Hourly. Each budget row is looked at once a day: the first of the month raises a landmark, a
 * week with no activity raises a quiet week. Blocked triggers never reach the thinker; one held
 * back by quiet hours is looked at again in an hour so the landmark is not missed overnight.
 */
export const sweep = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const due = await ctx.db.query('speakingBudgets').withIndex('by_next_check_at', q => q.lte('nextCheckAt', now)).take(SWEEP_BATCH);
    for (const row of due) {
      const signals = await loadSignals(ctx, row.profileId, now);
      if (!signals.profileExists) {
        await ctx.db.delete(row._id);
        continue;
      }
      const recent = await recentCandidates(ctx, row.profileId);
      const lastQuietWeek = recent.find(candidate => candidate.trigger === 'quiet_week' && (candidate.status === 'sent' || candidate.status === 'evaluated_silent'));
      const trigger = sweepTrigger({
        now,
        timeZone: signals.timeZone,
        lastActivityAt: signals.lastActivityAt,
        lastQuietWeekCandidateAt: lastQuietWeek?.createdAt ?? null,
      });
      let nextCheckAt = now + CHECK_INTERVAL_MS;
      if (trigger) {
        const decision = evaluateGate(gateInput(signals, toBudget(row), trigger, now));
        if (decision.allow) {
          await ctx.scheduler.runAfter(0, internal.speakingGateAgent.onTrigger, { profileId: row.profileId, trigger });
        } else if (decision.reason === 'quiet_hours') {
          nextCheckAt = now + QUIET_HOURS_RETRY_MS;
        } else {
          await insertCandidate(ctx, { profileId: row.profileId, trigger, status: 'suppressed_by_gate', gateReason: decision.reason, createdAt: now });
        }
      }
      await ctx.db.patch(row._id, { nextCheckAt, updatedAt: now });
    }
    if (due.length === SWEEP_BATCH) await ctx.scheduler.runAfter(0, internal.speakingGate.sweep, {});
    return null;
  },
});

/**
 * Hourly. A sent message with no reply or action within the answer window counts as ignored and
 * backs the budget off (two in a row: Silent Standby). One that never reached them is marked failed.
 */
export const expireUnansweredCandidates = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const window = SPEAKING_GATE_RULES.answerWindowMs;
    const rows = await ctx.db
      .query('speakingCandidates')
      .withIndex('by_outcome_and_created_at', q => q.eq('outcome', 'pending').lte('createdAt', now - window))
      .take(EXPIRE_BATCH);
    for (const candidate of rows) {
      const outbound = candidate.outboundMessageId ? await ctx.db.get(candidate.outboundMessageId) : null;
      if (!outbound || outbound.status === 'skipped' || outbound.status === 'cancelled' || outbound.status === 'failed') {
        await ctx.db.patch(candidate._id, { status: 'failed', outcome: undefined, resolvedAt: now });
        continue;
      }
      // Still waiting to go out (a delayed send); its window has not started.
      if (outbound.status !== 'sent' || now - deliveredAt(outbound) < window) continue;
      await ctx.db.patch(candidate._id, { outcome: 'ignored', resolvedAt: now });
      const budgetRow = await loadBudgetRow(ctx, candidate.profileId);
      if (budgetRow) await saveBudget(ctx, budgetRow, recordProactiveOutcome(toBudget(budgetRow), 'ignored', now), now);
    }
    return null;
  },
});

const EXPERIMENT_TRIGGER_STEP_MS = 30 * 60 * 1000;

/**
 * An experiment (a commitment testing one of Reed's explanations) ended on its own. Raises
 * `experiment_ended` at the first half hour outside their quiet hours; the gate decides then, with
 * the budget and standby as for any trigger. Blocked or not, the result waits on the question in
 * Reed's context until he updates the explanation, so it reaches the next conversation either way.
 */
export async function raiseExperimentEnded(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  const signals = await loadSignals(ctx, profileId, now);
  if (!signals.profileExists) return;
  let at = now;
  for (let step = 0; step < 48 && isInsideQuietHours(at, signals.timeZone, signals.quietHours); step += 1) at += EXPERIMENT_TRIGGER_STEP_MS;
  await ctx.scheduler.runAt(at, internal.speakingGateAgent.onTrigger, { profileId, trigger: 'experiment_ended' });
}

/** They wrote to Reed: answers any message still in its window and ends Silent Standby. */
export async function recordUserReply(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  await recordUserActivity(ctx, profileId, now, 'replied');
}

/** They trained or logged something: counts as acting on a recent message, and as coming back. */
export async function recordUserAction(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  await recordUserActivity(ctx, profileId, now, 'acted');
}

async function recordUserActivity(ctx: MutationCtx, profileId: Id<'profiles'>, now: number, outcome: Extract<ProactiveOutcome, 'replied' | 'acted'>) {
  const row = await loadBudgetRow(ctx, profileId);
  if (!row) return;
  let budget = toBudget(row);
  for (const candidate of await recentCandidates(ctx, profileId)) {
    if (candidate.outcome !== 'pending' || !candidate.outboundMessageId) continue;
    const outbound = await ctx.db.get(candidate.outboundMessageId);
    if (outbound?.status !== 'sent') continue;
    const at = deliveredAt(outbound);
    if (now < at || now - at > SPEAKING_GATE_RULES.answerWindowMs) continue;
    await ctx.db.patch(candidate._id, { outcome, resolvedAt: now });
    budget = recordProactiveOutcome(budget, outcome, now);
  }
  budget = recordUserInitiatedReturn(budget, now);
  if (JSON.stringify(budgetFields(budget)) !== JSON.stringify(budgetFields(toBudget(row)))) await saveBudget(ctx, row, budget, now);
}

type Signals = Awaited<ReturnType<typeof loadSignals>>;

async function loadSignals(ctx: QueryCtx, profileId: Id<'profiles'>, now: number) {
  const [profile, timeZone, agreement, preferences, activeSession, lastSession, lastQuickLog, recentMessages] = await Promise.all([
    ctx.db.get(profileId),
    loadProfileTimeZone(ctx, profileId),
    ctx.db.query('coachingAgreements').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique(),
    ctx.db.query('notificationPreferences').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique(),
    ctx.db.query('liveSessions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).first(),
    ctx.db.query('liveSessions').withIndex('by_profile_id_and_ended_at', q => q.eq('profileId', profileId)).order('desc').first(),
    ctx.db.query('activityLogs').withIndex('by_profile_id_and_source_and_logged_at', q => q.eq('profileId', profileId).eq('source', 'quick_log')).order('desc').first(),
    // Reed's replies interleave with theirs; twenty rows reach their last message in any real thread.
    ctx.db.query('reedMessages').withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId)).order('desc').take(20),
  ]);
  const lastUserMessageAt = recentMessages.find(message => message.role === 'user')?.createdAt ?? null;
  const activity = [lastUserMessageAt, lastSession?.endedAt, lastQuickLog?.loggedAt, profile?.onboardingCompletedAt]
    .filter((at): at is number => typeof at === 'number' && at <= now);
  const checkIns = agreement ? Math.max(0, Math.min(2, Math.round(agreement.checkIns))) : 1;
  return {
    profileExists: profile !== null,
    timeZone,
    quietHours: { start: preferences?.quietHoursStart, end: preferences?.quietHoursEnd },
    volume: VOLUME_BY_CHECK_INS[checkIns],
    activeWorkout: activeSession !== null,
    lastUserMessageAt,
    lastActivityAt: activity.length ? Math.max(...activity) : null,
  };
}

function gateInput(signals: Signals, budget: SpeakingBudget, trigger: SpeakingTrigger, now: number, candidate?: GateInput['candidate']): GateInput {
  return {
    now,
    trigger,
    budget,
    volume: signals.volume,
    timeZone: signals.timeZone,
    quietHours: signals.quietHours,
    activeWorkout: signals.activeWorkout,
    lastUserMessageAt: signals.lastUserMessageAt,
    ...(candidate === undefined ? {} : { candidate }),
  };
}

async function loadBudgetRow(ctx: QueryCtx, profileId: Id<'profiles'>) {
  return await ctx.db.query('speakingBudgets').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
}

async function getOrCreateBudget(ctx: MutationCtx, profileId: Id<'profiles'>, now: number): Promise<Doc<'speakingBudgets'>> {
  const existing = await loadBudgetRow(ctx, profileId);
  if (existing) return existing;
  const id = await ctx.db.insert('speakingBudgets', { ...newSpeakingBudget(), profileId, nextCheckAt: now + FIRST_CHECK_DELAY_MS, updatedAt: now });
  return (await ctx.db.get(id))!;
}

function toBudget(row: Doc<'speakingBudgets'>): SpeakingBudget {
  return {
    weeklyAllowance: row.weeklyAllowance,
    consecutiveIgnored: row.consecutiveIgnored,
    sentTimestamps: row.sentTimestamps,
    standby: row.standby,
    ...(row.standbyEnteredAt === undefined ? {} : { standbyEnteredAt: row.standbyEnteredAt }),
    ...(row.standbyPingSentAt === undefined ? {} : { standbyPingSentAt: row.standbyPingSentAt }),
    cooldownUntil: row.cooldownUntil,
  };
}

function budgetFields(budget: SpeakingBudget) {
  return {
    weeklyAllowance: budget.weeklyAllowance,
    consecutiveIgnored: budget.consecutiveIgnored,
    sentTimestamps: budget.sentTimestamps,
    standby: budget.standby,
    standbyEnteredAt: budget.standbyEnteredAt,
    standbyPingSentAt: budget.standbyPingSentAt,
    cooldownUntil: budget.cooldownUntil,
  };
}

async function saveBudget(ctx: MutationCtx, row: Doc<'speakingBudgets'>, budget: SpeakingBudget, now: number) {
  // Patching an optional field to undefined removes it, which is how standby fields clear.
  await ctx.db.patch(row._id, { ...budgetFields(budget), updatedAt: now });
}

async function recentCandidates(ctx: QueryCtx, profileId: Id<'profiles'>) {
  return await ctx.db
    .query('speakingCandidates')
    .withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId))
    .order('desc')
    .take(RECENT_CANDIDATES);
}

async function insertCandidate(ctx: MutationCtx, fields: Omit<Doc<'speakingCandidates'>, '_id' | '_creationTime'>) {
  await ctx.db.insert('speakingCandidates', fields);
  // The log is bounded: the newest rows per profile stay, and a message still waiting for its answer is never dropped.
  const rows = await ctx.db
    .query('speakingCandidates')
    .withIndex('by_profile_id_and_created_at', q => q.eq('profileId', fields.profileId))
    .order('desc')
    .take(CANDIDATES_KEPT + 10);
  for (const row of rows.slice(CANDIDATES_KEPT)) {
    if (row.outcome !== 'pending') await ctx.db.delete(row._id);
  }
}

function deliveredAt(outbound: Doc<'outboundMessages'>) {
  return outbound.completedAt ?? outbound.scheduledFor;
}
