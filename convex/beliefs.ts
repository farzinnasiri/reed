import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { ensureMigrated } from './memoryConsolidation';
import { beliefScope, confidenceFromScore, kindOfBelief, scopeForKind, scoreFromConfidence } from './memoryModelValues';
import type { NoteDraft } from './reedEngineValues';

// Beliefs: what Reed thinks about a person, one row per key, with how sure he is and what it
// rests on. Written by the engine's remember/forget tools, by background reflection, and by the
// person correcting Reed. Retired beliefs stay for history.

const MAX_ACTIVE = 150;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Who is writing decides what may change:
 * - person: their own edit in the app. Always wins.
 * - turn: Reed in conversation with them. May change anything, except that an inference never
 *   replaces something the person wrote, or brings back a belief they removed.
 * - reflection: Reed between conversations. Only adds or updates its own inferences.
 */
export type Writer = 'person' | 'turn' | 'reflection';

export const beliefKey = (key: string) => key.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export async function findBelief(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, key: string) {
  return await ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', key)).first();
}

function mayWrite(existing: Doc<'beliefs'>, source: NoteDraft['source'], writer: Writer) {
  if (writer === 'person') return true;
  const removedByPerson = existing.status === 'retired' && existing.retiredBy === 'person';
  if (writer === 'turn') return source === 'user' || !(existing.editedByPerson || removedByPerson);
  return existing.status === 'active' && existing.source === 'inferred' && !existing.editedByPerson;
}

export async function localToday(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date());
}

/** Saves a note-shaped draft (what the remember tool and reflection produce) as a belief. */
export async function writeBelief(ctx: MutationCtx, profileId: Id<'profiles'>, draft: NoteDraft, writer: Writer): Promise<'saved' | 'skipped'> {
  await ensureMigrated(ctx, profileId);
  const key = beliefKey(draft.key);
  const statement = draft.text.trim().slice(0, 400);
  if (!key || !statement) return 'skipped';
  const now = Date.now();
  const existing = await findBelief(ctx, profileId, key);
  if (existing && !mayWrite(existing, draft.source, writer)) return 'skipped';
  const fields = {
    scope: scopeForKind(draft.kind),
    kind: draft.kind,
    statement,
    confidence: confidenceFromScore(draft.confidence),
    evidenceSummary: draft.evidence?.trim().slice(0, 300) || undefined,
    source: writer === 'reflection' ? 'inferred' as const : draft.source,
    // A draft that doesn't mention a due day keeps the one it had.
    dueOn: draft.dueOn && DAY_PATTERN.test(draft.dueOn) ? draft.dueOn : existing?.dueOn,
    until: draft.until && DAY_PATTERN.test(draft.until) ? draft.until : undefined,
    asOf: await localToday(ctx, profileId),
    editedByPerson: writer === 'person' ? true : undefined,
    status: 'active' as const,
    retiredReason: undefined,
    retiredBy: undefined,
    updatedAt: now,
  };
  if (existing) {
    await ctx.db.patch(existing._id, fields);
    return 'saved';
  }
  if (!await makeRoom(ctx, profileId)) return 'skipped';
  await ctx.db.insert('beliefs', { profileId, key, createdAt: now, ...fields });
  return 'saved';
}

/** At the cap, the stalest inference Reed made becomes history. Beliefs from the person never do. */
async function makeRoom(ctx: MutationCtx, profileId: Id<'profiles'>) {
  const active = await ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(MAX_ACTIVE + 1);
  if (active.length < MAX_ACTIVE) return true;
  const stalest = active.filter(belief => belief.source === 'inferred' && !belief.editedByPerson).sort((a, b) => a.updatedAt - b.updatedAt)[0];
  if (!stalest) return false;
  await ctx.db.patch(stalest._id, { status: 'past', retiredReason: 'Made room for newer notes.', updatedAt: Date.now() });
  return true;
}

/**
 * Takes a belief out of what Reed carries every turn. `past` keeps it as history (an injury that
 * healed, an old routine); otherwise it is removed (wrong, or the person asked).
 */
export async function retireBeliefByKey(ctx: MutationCtx, profileId: Id<'profiles'>, key: string, reason: string, writer: Writer, past = false) {
  await ensureMigrated(ctx, profileId);
  const belief = await findBelief(ctx, profileId, beliefKey(key));
  if (!belief || belief.status === 'retired' || (past && belief.status === 'past')) return false;
  if (writer === 'reflection' && (belief.editedByPerson || (!past && belief.source !== 'inferred'))) return false;
  await ctx.db.patch(belief._id, past
    ? { status: 'past', retiredReason: reason.slice(0, 200), updatedAt: Date.now() }
    : { status: 'retired', retiredReason: reason.slice(0, 200), retiredBy: writer === 'person' ? 'person' : 'reed', updatedAt: Date.now() });
  return true;
}

/** Short-lived beliefs whose day has passed become history. Run by reflection. */
export async function expireShortLivedBeliefs(ctx: MutationCtx, profileId: Id<'profiles'>) {
  await ensureMigrated(ctx, profileId);
  const today = await localToday(ctx, profileId);
  const active = await ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(MAX_ACTIVE + 1);
  for (const belief of active) if (belief.until && belief.until < today) await ctx.db.patch(belief._id, { status: 'past', retiredReason: `Ended ${belief.until}.`, updatedAt: Date.now() });
}

/** Folds near-duplicate beliefs into one. Beliefs the person wrote are left alone. */
export async function mergeBeliefs(ctx: MutationCtx, profileId: Id<'profiles'>, merge: { keep: string; drop: string[]; text: string }) {
  await ensureMigrated(ctx, profileId);
  const keep = await findBelief(ctx, profileId, beliefKey(merge.keep));
  if (!keep || keep.status !== 'active' || keep.editedByPerson) return;
  const dropped = [];
  for (const key of merge.drop.slice(0, 5)) {
    const belief = await findBelief(ctx, profileId, beliefKey(key));
    if (!belief || belief._id === keep._id || belief.status !== 'active' || belief.editedByPerson) continue;
    dropped.push(belief);
  }
  if (!dropped.length) return;
  const statement = merge.text.trim().slice(0, 400);
  // A merge that includes their own words keeps "they said".
  const source = [keep, ...dropped].some(belief => belief.source === 'user') ? 'user' as const : keep.source;
  await ctx.db.patch(keep._id, { ...(statement ? { statement } : {}), source, updatedAt: Date.now() });
  for (const belief of dropped) await ctx.db.patch(belief._id, { status: 'retired', retiredBy: 'reed', retiredReason: `Merged into ${keep.key}.`, updatedAt: Date.now() });
}

/** The person corrects a belief (new words) or confirms it as it stands. Either way it is theirs now. */
export async function confirmOrEditByPerson(ctx: MutationCtx, profileId: Id<'profiles'>, key: string, statement?: string) {
  await ensureMigrated(ctx, profileId);
  const belief = await findBelief(ctx, profileId, beliefKey(key));
  if (!belief || belief.status !== 'active') throw new ConvexError('That note is gone.');
  if (statement === undefined) {
    await ctx.db.patch(belief._id, { confidence: 'confident', editedByPerson: true, asOf: await localToday(ctx, profileId), updatedAt: Date.now() });
    return;
  }
  const text = statement.trim();
  if (text.length < 2) throw new ConvexError('A note needs some words. Remove it instead.');
  await writeBelief(ctx, profileId, { key: belief.key, kind: kindOfBelief(belief), text, evidence: 'Written by them in the app', confidence: 1, source: 'user', dueOn: belief.dueOn }, 'person');
}

/**
 * The person removes a belief. It stays removed until they bring it up again, its legacy copy
 * goes with it, and Reed scrubs it from his picture and journal too.
 */
export async function removeByPerson(ctx: MutationCtx, profileId: Id<'profiles'>, key: string, past = false) {
  await ensureMigrated(ctx, profileId);
  const belief = await findBelief(ctx, profileId, beliefKey(key));
  if (!belief || belief.status === 'retired' || (past && belief.status === 'past')) return;
  const now = Date.now();
  if (past) {
    await ctx.db.patch(belief._id, { status: 'past', retiredReason: 'Marked as history by them', updatedAt: now });
    return;
  }
  await ctx.db.patch(belief._id, { status: 'retired', retiredReason: 'Removed by them', retiredBy: 'person', updatedAt: now });
  const legacy = await ctx.db.query('reedMemoryNotes').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', belief.key)).first();
  if (legacy && legacy.status !== 'retired') await ctx.db.patch(legacy._id, { status: 'retired', retiredReason: 'Removed by them', retiredBy: 'person', updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.reedMemory.forgetEverywhere, { profileId, forgotten: belief.statement });
}

function showBelief(belief: Doc<'beliefs'>) {
  return {
    key: belief.key,
    scope: belief.scope,
    kind: kindOfBelief(belief),
    journeySlug: belief.journeySlug ?? null,
    statement: belief.statement,
    confidence: belief.confidence,
    evidenceSummary: belief.evidenceSummary ?? null,
    whatWouldChangeIt: belief.whatWouldChangeIt ?? null,
    origin: belief.editedByPerson ? 'you' as const : belief.source === 'inferred' || belief.source === 'migrated' ? 'reed' as const : 'told' as const,
    dueOn: belief.dueOn ?? null,
    until: belief.until ?? null,
    asOf: belief.asOf ?? null,
    updatedAt: belief.updatedAt,
  };
}

/** Reads active beliefs as the engine's note shape. */
export function beliefAsNote(belief: Doc<'beliefs'>) {
  return {
    key: belief.key,
    kind: kindOfBelief(belief),
    text: belief.statement,
    evidence: belief.evidenceSummary,
    confidence: scoreFromConfidence(belief.confidence),
    source: belief.source === 'migrated' ? 'inferred' as const : belief.source,
    dueOn: belief.dueOn,
    until: belief.until,
    asOf: belief.asOf,
    editedByPerson: belief.editedByPerson,
    updatedAt: belief.updatedAt,
  };
}

/** What Reed currently believes about the viewer. Empty until their memory is migrated. */
export const listActive = query({
  args: { scope: v.optional(beliefScope) },
  handler: async (ctx, { scope }) => {
    const profile = await requireViewerProfile(ctx);
    const rows = scope
      ? await ctx.db.query('beliefs').withIndex('by_profile_id_and_scope_and_status', q => q.eq('profileId', profile._id).eq('scope', scope).eq('status', 'active')).take(MAX_ACTIVE)
      : await ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'active')).take(MAX_ACTIVE);
    return rows.sort((a, b) => b.updatedAt - a.updatedAt).map(showBelief);
  },
});

/** One tap: "yes, that's right" (no statement) or "actually, ..." (a statement). */
export const confirmOrEditBelief = mutation({
  args: { key: v.string(), statement: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { key, statement }) => {
    const profile = await requireViewerProfile(ctx);
    await confirmOrEditByPerson(ctx, profile._id, key, statement);
    return null;
  },
});

/** The person takes a belief out: wrong (removed and scrubbed) or no longer true (past). */
export const retireBelief = mutation({
  args: { key: v.string(), past: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { key, past }) => {
    const profile = await requireViewerProfile(ctx);
    await removeByPerson(ctx, profile._id, key, past ?? false);
    return null;
  },
});
