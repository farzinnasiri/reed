import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { localDayBounds, localDayNumber, normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { perceivedLoad, type ActivityDraft } from './memoryModelValues';

// Evidence: what happened, outside the structured workout logger. Today that is activities the
// person told Reed about in chat (a wakeboarding afternoon, a salsa night), recorded with the
// reply and shown as a card they can correct. Corrections keep the row; removal hides it.

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS_BACK = 400;
const MAX_MINUTES = 24 * 60;
const MAX_BODY_REGIONS = 8;
const MAX_LIST = 50;

const clean = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max);
/** "Wake-boarding" and "wakeboarding " count as the same practice. */
export const normalizeActivityType = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
const normalizeRegions = (regions: string[]) => [...new Set(regions.map(normalizeActivityType).filter(Boolean))].slice(0, MAX_BODY_REGIONS);
const cleanMinutes = (minutes: number | undefined) => minutes !== undefined && Number.isFinite(minutes) && minutes > 0 ? Math.min(MAX_MINUTES, Math.round(minutes)) : undefined;

/**
 * A local day as a moment: noon that day in their time zone, or now if noon hasn't come yet.
 * Null for a day in the future (a plan, not evidence) or too long ago to matter.
 */
export async function observedAtForDay(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, day: string, now: number) {
  if (!DAY_PATTERN.test(day)) return null;
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  const dayNumber = Date.parse(`${day}T00:00:00Z`) / 86_400_000;
  const today = localDayNumber(now, zone);
  if (!Number.isInteger(dayNumber) || dayNumber > today || dayNumber < today - MAX_DAYS_BACK) return null;
  return Math.min(now, localDayBounds(dayNumber, zone).startAt + 12 * 60 * 60 * 1000);
}

/** Records an activity from conversation. Returns null when the draft can't stand as evidence. */
export async function insertActivityEvidence(ctx: MutationCtx, profileId: Id<'profiles'>, draft: ActivityDraft, refs: { sourceMessageId?: Id<'reedMessages'>; now: number }) {
  const title = clean(draft.title, 60);
  const observedAt = await observedAtForDay(ctx, profileId, draft.observedDate, refs.now);
  if (!title || observedAt === null) return null;
  const activityType = normalizeActivityType(draft.activityType);
  return await ctx.db.insert('evidence', {
    profileId,
    kind: 'activity',
    title,
    summary: clean(draft.summary, 300) || title,
    ...(activityType ? { activityType } : {}),
    observedAt,
    ...(cleanMinutes(draft.durationMinutes) ? { durationMinutes: cleanMinutes(draft.durationMinutes) } : {}),
    perceivedLoad: draft.perceivedLoad,
    bodyRegions: normalizeRegions(draft.bodyRegions),
    source: 'chat',
    confidence: 'stated',
    ...(refs.sourceMessageId ? { sourceMessageId: refs.sourceMessageId } : {}),
    status: 'active',
    createdAt: refs.now,
    updatedAt: refs.now,
  });
}

/** What the person answered to a probe Reed asked (a hold time, a choice). Not load: no regions, no effort. */
export async function insertProbeEvidence(ctx: MutationCtx, profileId: Id<'profiles'>, answer: { title: string; summary: string; sourceMessageId?: Id<'reedMessages'>; now: number }) {
  const title = clean(answer.title, 60) || 'Probe';
  return await ctx.db.insert('evidence', {
    profileId,
    kind: 'probe',
    title,
    summary: clean(answer.summary, 300) || title,
    observedAt: answer.now,
    bodyRegions: [],
    source: 'chat',
    confidence: 'stated',
    ...(answer.sourceMessageId ? { sourceMessageId: answer.sourceMessageId } : {}),
    status: 'active',
    createdAt: answer.now,
    updatedAt: answer.now,
  });
}

/** Activities that count (recorded or corrected, not removed) in a window, oldest first. */
export async function loadActivityEvidence(ctx: QueryCtx, profileId: Id<'profiles'>, startAt: number, endAt: number, limit = 200) {
  const read = (status: 'active' | 'corrected') => ctx.db
    .query('evidence')
    .withIndex('by_profile_id_and_status_and_observed_at', q => q.eq('profileId', profileId).eq('status', status).gte('observedAt', startAt).lte('observedAt', endAt))
    .order('desc')
    .take(limit);
  const [active, corrected] = await Promise.all([read('active'), read('corrected')]);
  return [...active, ...corrected].filter(row => row.kind === 'activity').sort((a, b) => a.observedAt - b.observedAt).slice(-limit);
}

function showEvidence(row: Doc<'evidence'>) {
  return {
    evidenceId: row._id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    activityType: row.activityType ?? null,
    observedAt: row.observedAt,
    durationMinutes: row.durationMinutes ?? null,
    // Only activities reach the cards, and they always carry a load.
    perceivedLoad: row.perceivedLoad ?? 'moderate',
    bodyRegions: row.bodyRegions,
    source: row.source,
    status: row.status,
    correctedNote: row.correctedNote ?? null,
  };
}

async function ownEvidence(ctx: MutationCtx, evidenceId: Id<'evidence'>) {
  const profile = await requireViewerProfile(ctx);
  const row = await ctx.db.get(evidenceId);
  if (!row || row.profileId !== profile._id) throw new ConvexError('That record is gone.');
  return { profile, row };
}

export const listRecent = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const limit = Math.max(1, Math.min(MAX_LIST, Math.floor(args.limit ?? 20)));
    const rows = await loadActivityEvidence(ctx, profile._id, 0, Number.MAX_SAFE_INTEGER, limit);
    return rows.reverse().map(showEvidence);
  },
});

const MAX_BY_IDS = 10;

/** Live read for an `activity_evidence` card in chat, scoped to the viewer. */
export const getByIds = query({
  args: { evidenceIds: v.array(v.id('evidence')) },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const unique = [...new Set(args.evidenceIds)].slice(0, MAX_BY_IDS);
    const rows = await Promise.all(unique.map(id => ctx.db.get(id)));
    return rows
      .filter((row): row is Doc<'evidence'> => row !== null && row.profileId === profile._id && row.kind === 'activity')
      .map(showEvidence);
  },
});

export const updateEvidence = mutation({
  args: {
    evidenceId: v.id('evidence'),
    title: v.optional(v.string()),
    // null clears a duration Reed guessed.
    durationMinutes: v.optional(v.union(v.number(), v.null())),
    perceivedLoad: v.optional(perceivedLoad),
    bodyRegions: v.optional(v.array(v.string())),
    observedDate: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { profile, row } = await ownEvidence(ctx, args.evidenceId);
    if (row.status === 'removed') throw new ConvexError('That record was removed.');
    const now = Date.now();
    const title = args.title === undefined ? undefined : clean(args.title, 60);
    if (title === '') throw new ConvexError('A record needs a name.');
    const observedAt = args.observedDate === undefined ? undefined : await observedAtForDay(ctx, profile._id, args.observedDate, now);
    if (observedAt === null) throw new ConvexError('Pick a day that has already happened.');
    await ctx.db.patch(row._id, {
      ...(title ? { title } : {}),
      ...(args.durationMinutes === null ? { durationMinutes: undefined } : cleanMinutes(args.durationMinutes ?? undefined) ? { durationMinutes: cleanMinutes(args.durationMinutes ?? undefined) } : {}),
      ...(args.perceivedLoad ? { perceivedLoad: args.perceivedLoad } : {}),
      ...(args.bodyRegions ? { bodyRegions: normalizeRegions(args.bodyRegions) } : {}),
      ...(observedAt !== undefined ? { observedAt } : {}),
      ...(args.note !== undefined ? { correctedNote: clean(args.note, 300) || undefined } : {}),
      status: 'corrected',
      updatedAt: now,
    });
    return null;
  },
});

export const removeEvidence = mutation({
  args: { evidenceId: v.id('evidence') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { row } = await ownEvidence(ctx, args.evidenceId);
    if (row.status !== 'removed') await ctx.db.patch(row._id, { status: 'removed', updatedAt: Date.now() });
    return null;
  },
});
