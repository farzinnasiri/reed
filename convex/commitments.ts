import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { commitmentDraftValidator, commitmentStatus, type CommitmentDraft } from './commitmentValues';
import { findBelief } from './beliefs';
import { raiseExperimentEnded } from './speakingGate';
import { explanationBeliefKey } from '../reed-engine/questions';
import { countRuleValidator } from './targetValidators';
import { countCommitment, type CountRule } from './countedProgress';
import { isTrainingDayMetric } from '../domains/goals/target-evaluation';
import {
  buildProofSummary,
  canUseReserveSkip,
  checkCommitmentDraft,
  COMMITMENT_TEXT_LIMITS,
  DEFAULT_RESERVE_SKIPS,
  evaluateCommitmentResolution,
  evaluateProposalExpiry,
  isResolved,
  MAX_ACTIVE_COMMITMENTS,
  MAX_TARGET_COUNT,
  summarizeResolution,
  targetMet,
  type CommitmentExperiment,
} from '../reed-engine/commitments';

// Bounded commitments (docs/plan.md M3, docs/state-machines.md §19): a finish line, a dose, an end
// date and a few reserve skips. At most two active. The daily resolver closes every one whose end
// date has passed in the person's own time zone, so none is ever silently abandoned.

const MAX_LOG_ENTRIES = 120;
const MAX_PROGRESS_DELTA = 20;
const RESOLVE_BATCH = 100;
const RECENT_RESOLVED_SHOWN = 10;
/** No time zone is further ahead of UTC than this, so no local "today" is later than UTC at now + 14 h. */
const MAX_ZONE_LEAD_MS = 14 * 60 * 60 * 1000;

const clean = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max);
const cleanNote = (note?: string) => (note ? clean(note, COMMITMENT_TEXT_LIMITS.note) : '') || undefined;

function localDay(now: number, zone: string) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date(now));
}

async function localTodayFor(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, now: number) {
  return localDay(now, normalizeTimeZone(await loadProfileTimeZone(ctx, profileId)));
}

function requireWholeNumber(value: number, min: number, max: number, what: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new ConvexError(`${what} must be a whole number from ${min} to ${max}.`);
  return value;
}

/** Bounds a draft (reed-engine/commitments.ts `checkCommitmentDraft`); throws why it is not a commitment. */
export function validateCommitmentDraft(draft: CommitmentDraft, today: string) {
  const checked = checkCommitmentDraft(draft, today);
  if (typeof checked === 'string') throw new ConvexError(checked);
  return checked;
}

const MAX_OPEN_PROPOSALS = 3;

/** An experiment can test only a live explanation of an open question. */
async function experimentHolds(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, experiment: CommitmentExperiment) {
  const question = await ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', experiment.question)).first();
  if (question?.status !== 'open') return false;
  const belief = await findBelief(ctx, profileId, explanationBeliefKey(experiment.question, experiment.explanation));
  return belief?.status === 'hypothesis' && belief.questionKey === experiment.question;
}

/** The checked draft, without an experiment link that no longer holds (the question moved on meanwhile). */
async function withHoldingExperiment<T extends { experiment?: CommitmentExperiment }>(ctx: MutationCtx, profileId: Id<'profiles'>, checked: T): Promise<T> {
  if (!checked.experiment || await experimentHolds(ctx, profileId, checked.experiment)) return checked;
  const { experiment: _dropped, ...rest } = checked;
  return rest as T;
}

/**
 * The commitment Reed proposed in a reply (`propose_commitment`), saved with it as `proposed` so
 * the card can point at it. Nothing runs until they tap Start. `null` when the draft no longer
 * holds on their calendar, or when several proposals are already waiting on them.
 */
export async function insertProposedCommitmentForReply(ctx: MutationCtx, profileId: Id<'profiles'>, draft: CommitmentDraft, refs: { now: number }) {
  const checked = checkCommitmentDraft(draft, await localTodayFor(ctx, profileId, refs.now));
  if (typeof checked === 'string') return null;
  const waiting = await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'proposed')).take(MAX_OPEN_PROPOSALS);
  if (waiting.length >= MAX_OPEN_PROPOSALS) return null;
  // Question changes from the same reply are saved first, so an explanation opened this turn holds.
  const fields = await withHoldingExperiment(ctx, profileId, checked);
  return await ctx.db.insert('commitments', { profileId, ...fields, status: 'proposed', completedCount: 0, usedSkips: 0, log: [], createdAt: refs.now, updatedAt: refs.now });
}

async function activeRows(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(MAX_ACTIVE_COMMITMENTS + 1);
}

async function requireRoomForActive(ctx: MutationCtx, profileId: Id<'profiles'>) {
  if ((await activeRows(ctx, profileId)).length >= MAX_ACTIVE_COMMITMENTS) {
    throw new ConvexError(`Two commitments are already running. Finish or let one go before starting another.`);
  }
}

async function ownCommitment(ctx: QueryCtx | MutationCtx, commitmentId: Id<'commitments'>) {
  const profile = await requireViewerProfile(ctx);
  const commitment = await ctx.db.get(commitmentId);
  if (!commitment || commitment.profileId !== profile._id) throw new ConvexError('That commitment is gone.');
  return { profile, commitment };
}

type CountedRow = Doc<'commitments'> & { progressLabel?: string };

/**
 * A commitment as of `now`: one that counts itself and is still open gets its count from what
 * they logged (convex/countedProgress.ts); everything else is as stored. Resolved rows keep the
 * count they closed with.
 */
export async function withCount(ctx: QueryCtx | MutationCtx, row: Doc<'commitments'>, now: number, timeZone?: string): Promise<CountedRow> {
  if (!row.rule || isResolved(row.status)) return row;
  const zone = timeZone ?? await loadProfileTimeZone(ctx, row.profileId);
  const counted = await countCommitment(ctx, { ...row, rule: row.rule }, zone, now);
  return { ...row, completedCount: counted.completedCount, targetCount: counted.targetCount, progressLabel: counted.progressLabel };
}

/** The count a self-counting commitment closes with, written alongside its resolution. */
const frozenCount = (row: CountedRow) => (row.rule ? { completedCount: row.completedCount, targetCount: row.targetCount } : {});

/**
 * Closes this person's commitments whose end date has passed on their local calendar: active ones
 * resolve to completed, partly or released; proposals nobody accepted are released (an experiment
 * that never ran loses its link: there is no result). When an experiment that ran closes, Reed may
 * bring its result up first (the speaking gate decides). Returns how many it closed.
 */
export async function resolveExpiredForProfile(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  const today = await localTodayFor(ctx, profileId, now);
  const [active, proposed] = await Promise.all([
    ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(50),
    ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'proposed')).take(50),
  ]);
  let resolved = 0;
  let experimentEnded = false;
  for (const stored of [...active, ...proposed]) {
    if (!(evaluateCommitmentResolution(stored, today) ?? evaluateProposalExpiry(stored, today))) continue;
    // Counted again at the close, so the last days' training is in it.
    const row = await withCount(ctx, stored, now);
    const outcome = evaluateCommitmentResolution(row, today) ?? evaluateProposalExpiry(row, today);
    if (!outcome) continue;
    const ran = row.status === 'active';
    await ctx.db.patch(row._id, { status: outcome.status, resolutionSummary: outcome.summary, resolvedAt: now, resolvedBy: 'auto', ...frozenCount(row), ...(ran ? {} : { experiment: undefined }), updatedAt: now });
    if (ran && row.experiment) experimentEnded = true;
    resolved += 1;
  }
  if (experimentEnded) await raiseExperimentEnded(ctx, profileId, now);
  return resolved;
}

/** What an experiment tests, in Reed's words, for the card. */
async function experimentShown(ctx: QueryCtx, row: Doc<'commitments'>) {
  if (!row.experiment) return null;
  const belief = await findBelief(ctx, row.profileId, explanationBeliefKey(row.experiment.question, row.experiment.explanation));
  return { explanation: belief?.questionKey === row.experiment.question ? belief.statement : null, check: row.experiment.check };
}

function showCommitment(row: CountedRow, experiment: Awaited<ReturnType<typeof experimentShown>> = null) {
  return {
    _id: row._id,
    /** Counted from what they log; no +1 taps. */
    countsItself: Boolean(row.rule),
    /** How a self-counting one counts: hits per day or week, or a running total. */
    cadence: row.rule?.cadence ?? null,
    progressLabel: row.progressLabel ?? null,
    title: row.title,
    finishLine: row.finishLine,
    dose: row.dose,
    targetCount: row.targetCount ?? null,
    completedCount: row.completedCount,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    reserveSkips: row.reserveSkips,
    usedSkips: row.usedSkips,
    woop: row.woop ?? null,
    status: row.status,
    leverUsed: row.leverUsed ?? null,
    lastCheckInOn: row.log.at(-1)?.on ?? null,
    resolutionSummary: row.resolutionSummary ?? null,
    resolvedAt: row.resolvedAt ?? null,
    resolvedBy: row.resolvedBy ?? null,
    proof: buildProofSummary(row),
    /** It tests one of Reed's explanations: what it tests and what to check at the end. */
    experiment,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Their commitments: what is running or proposed, and the newest resolved ones (with the proof
 * card for finished work). With `status`, only that status, newest first.
 */
export const listMine = query({
  // `now`: the client's clock rounded to five minutes (AGENTS.md invariant 10); it decides which
  // week of a self-counting commitment is the current one.
  args: { status: v.optional(commitmentStatus), now: v.optional(v.number()) },
  handler: async (ctx, { status, now }) => {
    const profile = await requireViewerProfile(ctx);
    const at = now ?? Date.now();
    const zone = await loadProfileTimeZone(ctx, profile._id);
    const show = async (rows: Array<Doc<'commitments'>>) => await Promise.all(rows.map(async row => showCommitment(await withCount(ctx, row, at, zone), await experimentShown(ctx, row))));
    if (status) {
      const rows = await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', status)).order('desc').take(50);
      return await show(rows);
    }
    const [active, proposed, recent] = await Promise.all([
      activeRows(ctx, profile._id),
      ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'proposed')).order('desc').take(20),
      ctx.db.query('commitments').withIndex('by_profile_id_and_ends_on', q => q.eq('profileId', profile._id)).order('desc').take(40),
    ]);
    const resolved = recent.filter(row => isResolved(row.status)).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)).slice(0, RECENT_RESOLVED_SHOWN);
    return await show([...active, ...proposed, ...resolved]);
  },
});

export const getById = query({
  args: { commitmentId: v.id('commitments'), now: v.optional(v.number()) },
  handler: async (ctx, { commitmentId, now }) => {
    const profile = await requireViewerProfile(ctx);
    const row = await ctx.db.get(commitmentId);
    return row && row.profileId === profile._id ? showCommitment(await withCount(ctx, row, now ?? Date.now()), await experimentShown(ctx, row)) : null;
  },
});

/**
 * A commitment that counts itself from what they log: a daily or weekly dose ("4 training days a
 * week") or a total ("40 km of swimming"), from today to `endsOn` (at most 90 days). Starts active
 * when a slot is free, so it counts from the first set.
 */
export const createCountedCommitment = mutation({
  args: { title: v.string(), dose: v.string(), rule: countRuleValidator, endsOn: v.string() },
  returns: v.id('commitments'),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const now = Date.now();
    const rule = checkCountRule(args.rule);
    const today = await localTodayFor(ctx, profile._id, now);
    const fields = validateCommitmentDraft({
      title: args.title,
      finishLine: args.dose,
      dose: args.dose,
      startsOn: today,
      endsOn: args.endsOn,
      // A skip stands in for a missed day or week; a running total has nothing to skip.
      reserveSkips: rule.cadence === 'total' ? 0 : DEFAULT_RESERVE_SKIPS,
    }, today);
    await resolveExpiredForProfile(ctx, profile._id, now);
    await requireRoomForActive(ctx, profile._id);
    const counted = await countCommitment(ctx, { profileId: profile._id, startsOn: fields.startsOn, endsOn: fields.endsOn, rule }, await loadProfileTimeZone(ctx, profile._id), now);
    return await ctx.db.insert('commitments', {
      profileId: profile._id, ...fields, rule, status: 'active', completedCount: counted.completedCount, targetCount: counted.targetCount, usedSkips: 0, log: [], createdAt: now, updatedAt: now,
    });
  },
});

/** A rule a commitment can count by: a dose per day or week, or a total; the commitment's days are its window. */
export function checkCountRule(rule: CountRule): CountRule {
  if (rule.cadence === 'once') throw new ConvexError('A one-off number belongs on a journey, not a commitment.');
  if (!Number.isFinite(rule.threshold) || rule.threshold <= 0) throw new ConvexError('The target must be more than zero.');
  if (isTrainingDayMetric(rule.metricKind) === Boolean(rule.exerciseCatalogId)) throw new ConvexError('Exercise targets need an exercise; training days cannot have one.');
  return rule;
}

/** A new commitment, proposed (the default) or active. Active ones respect the two-at-once cap. */
export const createCommitment = mutation({
  args: { draft: commitmentDraftValidator },
  returns: v.id('commitments'),
  handler: async (ctx, { draft }) => {
    const profile = await requireViewerProfile(ctx);
    const now = Date.now();
    const fields = await withHoldingExperiment(ctx, profile._id, validateCommitmentDraft(draft, await localTodayFor(ctx, profile._id, now)));
    const status = draft.status ?? 'proposed';
    if (status === 'active') {
      // An ended commitment the resolver has not reached yet does not hold a slot.
      await resolveExpiredForProfile(ctx, profile._id, now);
      await requireRoomForActive(ctx, profile._id);
    }
    return await ctx.db.insert('commitments', { profileId: profile._id, ...fields, status, completedCount: 0, usedSkips: 0, log: [], createdAt: now, updatedAt: now });
  },
});

/** They say yes to a proposal: `proposed` → `active`, if a slot is free and it has not ended. */
export const acceptCommitment = mutation({
  args: { commitmentId: v.id('commitments') },
  returns: v.null(),
  handler: async (ctx, { commitmentId }) => {
    const { profile, commitment } = await ownCommitment(ctx, commitmentId);
    if (commitment.status === 'active') return null;
    if (commitment.status !== 'proposed') throw new ConvexError('That commitment is already closed.');
    const now = Date.now();
    if (commitment.endsOn < await localTodayFor(ctx, profile._id, now)) throw new ConvexError('That end date has already passed. Set a new one.');
    await resolveExpiredForProfile(ctx, profile._id, now);
    await requireRoomForActive(ctx, profile._id);
    await ctx.db.patch(commitmentId, { status: 'active', updatedAt: now });
    return null;
  },
});

function appendLog(log: Doc<'commitments'>['log'], entry: Doc<'commitments'>['log'][number]) {
  return [...log, entry].slice(-MAX_LOG_ENTRIES);
}

async function requireActive(ctx: MutationCtx, commitmentId: Id<'commitments'>) {
  const owned = await ownCommitment(ctx, commitmentId);
  if (owned.commitment.status !== 'active') throw new ConvexError('That commitment is not running.');
  return owned;
}

/**
 * They did the dose (`delta` times, default once). Allowed until the resolver closes it, so the
 * last day can be logged late. With `completeIfTargetMet`, reaching the target closes it as completed.
 */
export const recordProgress = mutation({
  args: { commitmentId: v.id('commitments'), delta: v.optional(v.number()), note: v.optional(v.string()), completeIfTargetMet: v.optional(v.boolean()) },
  returns: v.object({ completedCount: v.number(), status: commitmentStatus }),
  handler: async (ctx, { commitmentId, delta, note, completeIfTargetMet }) => {
    const { profile, commitment } = await requireActive(ctx, commitmentId);
    if (commitment.rule) throw new ConvexError('This one counts itself from what you log.');
    const count = requireWholeNumber(delta ?? 1, 1, MAX_PROGRESS_DELTA, 'Progress');
    const now = Date.now();
    const completedCount = Math.min(commitment.completedCount + count, MAX_TARGET_COUNT);
    const log = appendLog(commitment.log, { on: await localTodayFor(ctx, profile._id, now), kind: 'progress', count, note: cleanNote(note) });
    const next = { ...commitment, completedCount };
    if (completeIfTargetMet && targetMet(next)) {
      await ctx.db.patch(commitmentId, { completedCount, log, status: 'completed', resolutionSummary: summarizeResolution(next, 'completed', 'person'), resolvedAt: now, resolvedBy: 'person', updatedAt: now });
      return { completedCount, status: 'completed' as const };
    }
    await ctx.db.patch(commitmentId, { completedCount, log, updatedAt: now });
    return { completedCount, status: 'active' as const };
  },
});

/** A planned day off that keeps the commitment whole. Spends one of the reserve skips. */
export const useReserveSkip = mutation({
  args: { commitmentId: v.id('commitments'), note: v.optional(v.string()) },
  returns: v.object({ usedSkips: v.number(), skipsLeft: v.number() }),
  handler: async (ctx, { commitmentId, note }) => {
    const { profile, commitment } = await requireActive(ctx, commitmentId);
    if (!canUseReserveSkip(commitment)) throw new ConvexError('No reserve skips left on this one.');
    const now = Date.now();
    const usedSkips = commitment.usedSkips + 1;
    const log = appendLog(commitment.log, { on: await localTodayFor(ctx, profile._id, now), kind: 'skip', count: 1, note: cleanNote(note) });
    await ctx.db.patch(commitmentId, { usedSkips, log, updatedAt: now });
    return { usedSkips, skipsLeft: commitment.reserveSkips - usedSkips };
  },
});

/** They let it go. Never a failure: `proposed` or `active` → `released`, with one calm line. */
export const releaseCommitment = mutation({
  args: { commitmentId: v.id('commitments'), note: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { commitmentId, note }) => {
    const { commitment } = await ownCommitment(ctx, commitmentId);
    if (commitment.status === 'released') return null;
    if (commitment.status !== 'proposed' && commitment.status !== 'active') throw new ConvexError('That commitment is already closed.');
    const now = Date.now();
    const counted = await withCount(ctx, commitment, now);
    // "Not now" on a proposed experiment: it never ran, so there is no result to reckon with.
    const unlink = commitment.status === 'proposed' ? { experiment: undefined } : {};
    await ctx.db.patch(commitmentId, { status: 'released', resolutionSummary: cleanNote(note) ?? summarizeResolution(counted, 'released', 'person'), resolvedAt: now, resolvedBy: 'person', ...frozenCount(counted), ...unlink, updatedAt: now });
    return null;
  },
});

/** They call it done (or done enough) before the end date: `active` → `completed` or `partly`. */
export const completeCommitment = mutation({
  args: { commitmentId: v.id('commitments'), outcome: v.union(v.literal('completed'), v.literal('partly')), note: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { commitmentId, outcome, note }) => {
    const { commitment } = await requireActive(ctx, commitmentId);
    const now = Date.now();
    const counted = await withCount(ctx, commitment, now);
    await ctx.db.patch(commitmentId, { status: outcome, resolutionSummary: cleanNote(note) ?? summarizeResolution(counted, outcome, 'person'), resolvedAt: now, resolvedBy: 'person', ...frozenCount(counted), updatedAt: now });
    return null;
  },
});

/**
 * Daily. Finds active and proposed commitments whose end date may have passed somewhere on Earth
 * and resolves each owner's on their own calendar. A row whose local day has not turned yet stays
 * for the next run. Continues itself while a full batch made progress.
 */
export const resolveExpiredCommitments = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.object({ resolved: v.number() }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const latestToday = localDay(now + MAX_ZONE_LEAD_MS, 'UTC');
    const [active, proposed] = await Promise.all([
      ctx.db.query('commitments').withIndex('by_status_and_ends_on', q => q.eq('status', 'active').lt('endsOn', latestToday)).take(RESOLVE_BATCH),
      ctx.db.query('commitments').withIndex('by_status_and_ends_on', q => q.eq('status', 'proposed').lt('endsOn', latestToday)).take(RESOLVE_BATCH),
    ]);
    const profileIds = new Set([...active, ...proposed].map(row => row.profileId));
    let resolved = 0;
    for (const profileId of profileIds) resolved += await resolveExpiredForProfile(ctx, profileId, now);
    const full = active.length === RESOLVE_BATCH || proposed.length === RESOLVE_BATCH;
    if (full && resolved > 0) await ctx.scheduler.runAfter(0, internal.commitments.resolveExpiredCommitments, { now });
    return { resolved };
  },
});
