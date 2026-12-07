import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { confidenceFromScore, journeyStatusFromLegacy, scopeForKind, type BeliefScope } from './memoryModelValues';

// Moves a profile from the nine legacy memory tables to the consolidated model (docs/plan.md):
//   reedMemoryNotes                         -> beliefs (same keys, statuses and ownership)
//   reedCoachingJourneys                    -> journeys
//   reedCoachMentalModels (latest)          -> personModels.summary
//   coachingAgreements.ownWords             -> personModels.howToTalk
//   reedMemorySummaries, reedCoachStates (latest) and profileInsights -> past beliefs, found with recall
// Legacy rows are only read, never changed or deleted, so nothing is lost and the step can be
// re-run: existing beliefs and journeys win over their legacy copies.
//
// A profile is migrated once it has a personModels row. Reads use the new tables from then on;
// any write to memory migrates the profile first (ensureMigrated), so legacy and new never both
// change for one person.

const NOTE_PAGE = 500;
const MAX_NOTES = 5_000;
const LEGACY_BLOB_MAX = 4_000;

export async function loadPersonModel(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return await ctx.db.query('personModels').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
}

/** The profile's memory lives in the consolidated tables. */
export async function isMigrated(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return (await loadPersonModel(ctx, profileId)) !== null;
}

/** Call before any memory write: migrates the profile in this transaction if it hasn't been. */
export async function ensureMigrated(ctx: MutationCtx, profileId: Id<'profiles'>) {
  if (!await isMigrated(ctx, profileId)) await migrateProfileData(ctx, profileId);
}

type MigrationReport = { beliefs: number; journeys: number; personModel: 'created' | 'existing' };

async function migrateProfileData(ctx: MutationCtx, profileId: Id<'profiles'>): Promise<MigrationReport> {
  const report: MigrationReport = { beliefs: 0, journeys: 0, personModel: 'existing' };
  const now = Date.now();
  const hasBelief = async (key: string) => (await ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', key)).first()) !== null;

  // Notes, every status, in key order so a long history is read in bounded pages.
  let afterKey: string | null = null;
  for (let read = 0; read < MAX_NOTES;) {
    const cursor: string | null = afterKey;
    const page: Doc<'reedMemoryNotes'>[] = await ctx.db
      .query('reedMemoryNotes')
      .withIndex('by_profile_id_and_key', q => cursor === null ? q.eq('profileId', profileId) : q.eq('profileId', profileId).gt('key', cursor))
      .take(NOTE_PAGE);
    for (const note of page) {
      if (await hasBelief(note.key)) continue;
      await ctx.db.insert('beliefs', {
        profileId,
        key: note.key,
        scope: scopeForKind(note.kind),
        kind: note.kind,
        statement: note.text,
        confidence: confidenceFromScore(note.confidence),
        ...(note.evidence ? { evidenceSummary: note.evidence } : {}),
        source: note.source,
        ...(note.editedByPerson ? { editedByPerson: true } : {}),
        ...(note.dueOn ? { dueOn: note.dueOn } : {}),
        ...(note.until ? { until: note.until } : {}),
        ...(note.asOf ? { asOf: note.asOf } : {}),
        status: note.status,
        ...(note.retiredBy ? { retiredBy: note.retiredBy } : {}),
        ...(note.retiredReason ? { retiredReason: note.retiredReason } : {}),
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      });
      report.beliefs += 1;
    }
    read += page.length;
    if (page.length < NOTE_PAGE) break;
    afterKey = page[page.length - 1].key;
    if (read >= MAX_NOTES) throw new ConvexError(`Profile ${profileId} has more than ${MAX_NOTES} memory notes; migrate it in parts.`);
  }

  const legacyJourneys = await ctx.db.query('reedCoachingJourneys').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).take(200);
  for (const journey of legacyJourneys) {
    const existing = await ctx.db.query('journeys').withIndex('by_profile_id_and_slug', q => q.eq('profileId', profileId).eq('slug', journey.slug)).first();
    if (existing) continue;
    await ctx.db.insert('journeys', {
      profileId,
      slug: journey.slug,
      title: journey.title,
      status: journeyStatusFromLegacy(journey.status),
      beliefLine: journey.summary,
      confidence: confidenceFromScore(journey.confidence),
      lastEvidenceAt: journey.lastEvidenceAt,
      createdAt: journey.createdAt,
      updatedAt: journey.updatedAt,
    });
    report.journeys += 1;
  }

  // Longer pieces Reed wrote about them that no longer have a home: kept as history.
  const [summary, coachState, insights] = await Promise.all([
    ctx.db.query('reedMemorySummaries').withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId)).order('desc').first(),
    ctx.db.query('reedCoachStates').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').first(),
    ctx.db.query('profileInsights').withIndex('by_profile_id', q => q.eq('profileId', profileId)).take(5),
  ]);
  const insight = insights.find(row => row.status === 'active') ?? insights[0];
  const blobs: Array<{ key: string; scope: BeliefScope; text: string | undefined; at: number; what: string }> = [
    { key: 'legacy-conversation-summary', scope: 'person', text: summary?.content, at: summary?.createdAt ?? now, what: 'Reed\'s rolling conversation summary' },
    { key: 'legacy-coach-state', scope: 'training', text: coachState?.content, at: coachState?.updatedAt ?? now, what: 'Reed\'s coaching state' },
    { key: 'legacy-profile-insight', scope: 'training', text: insight?.content, at: insight?.generatedAt ?? now, what: 'the profile insight' },
  ];
  for (const blob of blobs) {
    const text = blob.text?.trim();
    if (!text || await hasBelief(blob.key)) continue;
    await ctx.db.insert('beliefs', {
      profileId,
      key: blob.key,
      scope: blob.scope,
      statement: text.slice(0, LEGACY_BLOB_MAX),
      confidence: 'fairly_sure',
      evidenceSummary: `Migrated from ${blob.what}, written ${new Date(blob.at).toISOString().slice(0, 10)}.`,
      source: 'migrated',
      status: 'past',
      retiredReason: 'Kept as history when memory was consolidated.',
      createdAt: blob.at,
      updatedAt: blob.at,
    });
    report.beliefs += 1;
  }

  if (!await isMigrated(ctx, profileId)) {
    const [models, agreement] = await Promise.all([
      ctx.db.query('reedCoachMentalModels').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').take(60),
      ctx.db.query('coachingAgreements').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique(),
    ]);
    const ownWords = agreement?.ownWords?.trim();
    await ctx.db.insert('personModels', {
      profileId,
      summary: models[0]?.content ?? '',
      ...(ownWords ? { howToTalk: ownWords } : {}),
      sourceRevision: models.length,
      updatedAt: models[0]?.updatedAt ?? now,
    });
    report.personModel = 'created';
  }
  return report;
}

/** Migrates one profile. Safe to run again: it only adds what isn't there yet. */
export const migrateProfile = internalMutation({
  args: { profileId: v.id('profiles') },
  returns: v.object({ beliefs: v.number(), journeys: v.number(), personModel: v.union(v.literal('created'), v.literal('existing')) }),
  handler: async (ctx, { profileId }) => {
    if (!await ctx.db.get(profileId)) throw new ConvexError('Profile not found.');
    return await migrateProfileData(ctx, profileId);
  },
});

export const listProfileIds = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), numItems: v.number() },
  returns: v.object({ ids: v.array(v.id('profiles')), continueCursor: v.string(), isDone: v.boolean() }),
  handler: async (ctx, { cursor, numItems }) => {
    const page = await ctx.db.query('profiles').paginate({ cursor, numItems: Math.max(1, Math.min(100, Math.floor(numItems))) });
    return { ids: page.page.map(profile => profile._id), continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Migrates every profile, one transaction each, in pages of profiles. Idempotent, so it can be
 * re-run after a failure: `pnpm exec convex run memoryConsolidation:migrateAllProfiles`.
 */
export const migrateAllProfiles = internalAction({
  args: {},
  returns: v.object({ profiles: v.number(), created: v.number(), beliefs: v.number(), journeys: v.number(), failed: v.array(v.id('profiles')) }),
  handler: async ctx => {
    const totals = { profiles: 0, created: 0, beliefs: 0, journeys: 0, failed: [] as Array<Id<'profiles'>> };
    let cursor: string | null = null;
    while (true) {
      const page: { ids: Array<Id<'profiles'>>; continueCursor: string; isDone: boolean } = await ctx.runQuery(internal.memoryConsolidation.listProfileIds, { cursor, numItems: 50 });
      for (const profileId of page.ids) {
        totals.profiles += 1;
        try {
          const report: MigrationReport = await ctx.runMutation(internal.memoryConsolidation.migrateProfile, { profileId });
          totals.beliefs += report.beliefs;
          totals.journeys += report.journeys;
          if (report.personModel === 'created') totals.created += 1;
        } catch (error) {
          console.error('[MEMORY_MIGRATION_FAILED]', { profileId, error: error instanceof Error ? error.message : String(error) });
          totals.failed.push(profileId);
        }
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return totals;
  },
});
