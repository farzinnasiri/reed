import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { commitmentDraftValidator, commitmentStatus, type CommitmentDraft } from './commitmentValues';
import {
  addDays,
  buildProofSummary,
  canUseReserveSkip,
  COMMITMENT_TEXT_LIMITS,
  daysBetween,
  DEFAULT_RESERVE_SKIPS,
  evaluateCommitmentResolution,
  evaluateProposalExpiry,
  isIsoDay,
  isResolved,
  MAX_ACTIVE_COMMITMENTS,
  MAX_COMMITMENT_DAYS,
  MAX_RESERVE_SKIPS,
  MAX_TARGET_COUNT,
  summarizeResolution,
  targetMet,
  type CommitmentWoop,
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

function requireText(value: string, max: number, what: string) {
  const text = clean(value, max);
  if (!text) throw new ConvexError(`A commitment needs ${what}.`);
  return text;
}

function requireWholeNumber(value: number, min: number, max: number, what: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new ConvexError(`${what} must be a whole number from ${min} to ${max}.`);
  return value;
}

function cleanWoop(woop?: CommitmentWoop) {
  if (!woop) return undefined;
  const parts = {
    wish: woop.wish ? clean(woop.wish, COMMITMENT_TEXT_LIMITS.woop) || undefined : undefined,
    outcome: woop.outcome ? clean(woop.outcome, COMMITMENT_TEXT_LIMITS.woop) || undefined : undefined,
    obstacle: woop.obstacle ? clean(woop.obstacle, COMMITMENT_TEXT_LIMITS.woop) || undefined : undefined,
    ifThen: woop.ifThen ? clean(woop.ifThen, COMMITMENT_TEXT_LIMITS.woop) || undefined : undefined,
  };
  return Object.values(parts).some(Boolean) ? parts : undefined;
}

/** Bounds a draft: real days, start before end, at most 90 days, not already over, skips 0–5. */
export function validateCommitmentDraft(draft: CommitmentDraft, today: string) {
  if (!isIsoDay(draft.startsOn) || !isIsoDay(draft.endsOn)) throw new ConvexError('Commitment days must be real dates (YYYY-MM-DD).');
  if (draft.startsOn > draft.endsOn) throw new ConvexError('A commitment has to start before it ends.');
  if (daysBetween(draft.startsOn, draft.endsOn) + 1 > MAX_COMMITMENT_DAYS) throw new ConvexError(`Keep a commitment to ${MAX_COMMITMENT_DAYS} days or fewer.`);
  if (draft.endsOn < today) throw new ConvexError('That end date has already passed.');
  if (draft.startsOn > addDays(today, MAX_COMMITMENT_DAYS)) throw new ConvexError(`Start a commitment within the next ${MAX_COMMITMENT_DAYS} days.`);
  return {
    title: requireText(draft.title, COMMITMENT_TEXT_LIMITS.title, 'a title'),
    finishLine: requireText(draft.finishLine, COMMITMENT_TEXT_LIMITS.finishLine, 'a finish line'),
    dose: requireText(draft.dose, COMMITMENT_TEXT_LIMITS.dose, 'a dose'),
    targetCount: draft.targetCount === undefined ? undefined : requireWholeNumber(draft.targetCount, 1, MAX_TARGET_COUNT, 'The target'),
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    reserveSkips: requireWholeNumber(draft.reserveSkips ?? DEFAULT_RESERVE_SKIPS, 0, MAX_RESERVE_SKIPS, 'Reserve skips'),
    woop: cleanWoop(draft.woop),
    leverUsed: draft.leverUsed,
  };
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

/**
 * Closes this person's commitments whose end date has passed on their local calendar: active ones
 * resolve to completed, partly or released; proposals nobody accepted are released. Returns how
 * many it closed.
 */
export async function resolveExpiredForProfile(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  const today = await localTodayFor(ctx, profileId, now);
  const [active, proposed] = await Promise.all([
    ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(50),
    ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'proposed')).take(50),
  ]);
  let resolved = 0;
  for (const row of [...active, ...proposed]) {
    const outcome = evaluateCommitmentResolution(row, today) ?? evaluateProposalExpiry(row, today);
    if (!outcome) continue;
    await ctx.db.patch(row._id, { status: outcome.status, resolutionSummary: outcome.summary, resolvedAt: now, resolvedBy: 'auto', updatedAt: now });
    resolved += 1;
  }
  return resolved;
}

function showCommitment(row: Doc<'commitments'>) {
  return {
    _id: row._id,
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
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Their commitments: what is running or proposed, and the newest resolved ones (with the proof
 * card for finished work). With `status`, only that status, newest first.
 */
export const listMine = query({
  args: { status: v.optional(commitmentStatus) },
  handler: async (ctx, { status }) => {
    const profile = await requireViewerProfile(ctx);
    if (status) {
      const rows = await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', status)).order('desc').take(50);
      return rows.map(showCommitment);
    }
    const [active, proposed, recent] = await Promise.all([
      activeRows(ctx, profile._id),
      ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'proposed')).order('desc').take(20),
      ctx.db.query('commitments').withIndex('by_profile_id_and_ends_on', q => q.eq('profileId', profile._id)).order('desc').take(40),
    ]);
    const resolved = recent.filter(row => isResolved(row.status)).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)).slice(0, RECENT_RESOLVED_SHOWN);
    return [...active, ...proposed, ...resolved].map(showCommitment);
  },
});

export const getById = query({
  args: { commitmentId: v.id('commitments') },
  handler: async (ctx, { commitmentId }) => {
    const profile = await requireViewerProfile(ctx);
    const row = await ctx.db.get(commitmentId);
    return row && row.profileId === profile._id ? showCommitment(row) : null;
  },
});

/** A new commitment, proposed (the default) or active. Active ones respect the two-at-once cap. */
export const createCommitment = mutation({
  args: { draft: commitmentDraftValidator },
  returns: v.id('commitments'),
  handler: async (ctx, { draft }) => {
    const profile = await requireViewerProfile(ctx);
    const now = Date.now();
    const fields = validateCommitmentDraft(draft, await localTodayFor(ctx, profile._id, now));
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
    await ctx.db.patch(commitmentId, { status: 'released', resolutionSummary: cleanNote(note) ?? summarizeResolution(commitment, 'released', 'person'), resolvedAt: now, resolvedBy: 'person', updatedAt: now });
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
    await ctx.db.patch(commitmentId, { status: outcome, resolutionSummary: cleanNote(note) ?? summarizeResolution(commitment, outcome, 'person'), resolvedAt: now, resolvedBy: 'person', updatedAt: now });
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
