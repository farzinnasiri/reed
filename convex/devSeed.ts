import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { evaluateActiveTargetsForProfile } from './trainingTargets';
import { emptyTargetProgress } from '../domains/goals/target-evaluation';
import { athleteProfile, buildAthleteYear, SEED_EXERCISES, type PlannedSession } from './devSeedAthlete';

// Development only. Replaces one account's training history with a hard, realistic year (see
// devSeedAthlete.ts) and wipes everything Reed knows or said to that person, so a conversation
// can start clean against data designed to trip him up.
//
//   npx convex env set REED_DEV_SEED 1          # once, on a dev deployment only
//   npx convex run devSeed:seedAdversarialAthlete '{"email":"…","confirm":"wipe-and-seed"}'
//
// Refuses to run unless REED_DEV_SEED=1 is set on the deployment.

const BATCH = 200;
const DAY = 86_400_000;

function assertAllowed() {
  if (process.env.REED_DEV_SEED !== '1') throw new ConvexError('Seeding is disabled on this deployment (set REED_DEV_SEED=1 on a dev deployment).');
}

export const seedAdversarialAthlete = internalAction({
  args: { email: v.string(), confirm: v.literal('wipe-and-seed') },
  handler: async (ctx, args): Promise<{ sessions: number; sets: number; quickLogs: number; weights: number }> => {
    assertAllowed();
    const profileId: Id<'profiles'> | null = await ctx.runQuery(internal.devSeed.findProfile, { email: args.email });
    if (!profileId) throw new ConvexError(`No profile for ${args.email}.`);

    while (await ctx.runMutation(internal.devSeed.wipeBatch, { profileId })) { /* keep going until empty */ }

    const now = Date.now();
    const today = Math.floor(now / DAY);
    const year = buildAthleteYear(today);
    await ctx.runMutation(internal.devSeed.writeProfile, { profileId, now });
    for (let index = 0; index < year.weights.length; index += BATCH) {
      await ctx.runMutation(internal.devSeed.insertWeights, { profileId, weights: year.weights.slice(index, index + BATCH) });
    }
    let sets = 0;
    for (let index = 0; index < year.sessions.length; index += 6) {
      sets += await ctx.runMutation(internal.devSeed.insertSessions, { profileId, sessions: year.sessions.slice(index, index + 6) });
    }
    for (let index = 0; index < year.quickLogs.length; index += BATCH) {
      await ctx.runMutation(internal.devSeed.insertQuickLogs, { profileId, logs: year.quickLogs.slice(index, index + BATCH) });
    }
    await ctx.runMutation(internal.devSeed.finish, { profileId, now });
    return { sessions: year.sessions.length, sets, quickLogs: year.quickLogs.length, weights: year.weights.length };
  },
});

export const findProfile = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => (await ctx.db.query('profiles').withIndex('by_email', q => q.eq('email', email.trim().toLowerCase())).first())?._id ?? null,
});

// Tables with a profile index. Reed's conversation and memory, plans, training data, goals.
const BY_PROFILE: Array<[TableNames, string]> = [
  ['reedMessages', 'by_profile_id_and_created_at'],
  ['reedEvalFlags', 'by_profile_id_and_flagged_at'],
  ['reedMessageAttachments', 'by_profile_id_and_created_at'],
  ['reedImageAnalyses', 'by_profile_id_and_created_at'],
  ['reedMemorySummaries', 'by_profile_id_and_created_at'],
  ['reedCoachStates', 'by_profile_id_and_updated_at'],
  ['reedCoachMentalModels', 'by_profile_id'],
  ['reedCoachingJourneys', 'by_profile_id_and_updated_at'],
  ['reedMemoryNotes', 'by_profile_id_and_key'],
  ['reedJournalEntries', 'by_profile_id_and_day'],
  ['coachingAgreements', 'by_profile_id'],
  ['coachingAgreementChanges', 'by_profile_id_and_at'],
  ['reedEngineJobs', 'by_profile_id_and_created_at'],
  ['reedCoachingMemoryStates', 'by_profile_id'],
  ['profileInsights', 'by_profile_id'],
  ['reedJourneySnapshots', 'by_profile_id_and_created_at'],
  ['reedSessionActions', 'by_profile_status_created'],
  ['plannedSessions', 'by_profile_status_time'],
  ['notificationIntents', 'by_profile_id_and_created_at'],
  ['outboundMessages', 'by_profile_id_and_created_at'],
  ['activityLogs', 'by_profile_id_and_logged_at'],
  ['liveSessionExercises', 'by_profile_id_and_added_at'],
  ['liveSessions', 'by_profile_id_and_started_at'],
  ['bodyMeasurements', 'by_profile_id_and_observed_at'],
  ['strengthAssessments', 'by_profile_id_and_observed_at'],
  ['cardioAssessments', 'by_profile_id_and_observed_at'],
  ['trainingTargets', 'by_profile_id_and_ends_at'],
];

type LooseQuery = { withIndex: (index: string, range: (q: { eq: (field: string, value: unknown) => unknown }) => unknown) => { take: (count: number) => Promise<Array<{ _id: Id<TableNames>; storageId?: Id<'_storage'> }>> } };

/** Deletes up to one batch per table. Returns true while anything was left. */
export const wipeBatch = internalMutation({
  args: { profileId: v.id('profiles') },
  returns: v.boolean(),
  handler: async (ctx, { profileId }) => {
    assertAllowed();
    let more = false;
    const threads = await ctx.db.query('reedThreads').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId)).take(20);
    for (const thread of threads) {
      const chapters = await ctx.db.query('reedChapters').withIndex('by_thread_id_and_started_at', q => q.eq('threadId', thread._id)).take(BATCH);
      for (const chapter of chapters) await ctx.db.delete(chapter._id);
      if (chapters.length === BATCH) more = true;
    }
    for (const [table, index] of BY_PROFILE) {
      // The index differs per table; every one starts with profileId.
      const rows = await (ctx.db.query(table) as unknown as LooseQuery).withIndex(index, q => q.eq('profileId', profileId)).take(BATCH);
      for (const row of rows) {
        if (table === 'reedMessageAttachments' && row.storageId) await ctx.storage.delete(row.storageId).catch(() => undefined);
        await ctx.db.delete(row._id);
      }
      if (rows.length === BATCH) more = true;
    }
    if (!more) for (const thread of threads) await ctx.db.delete(thread._id);
    return more;
  },
});

export const writeProfile = internalMutation({
  args: { profileId: v.id('profiles'), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { profileId, now }) => {
    assertAllowed();
    const persona = athleteProfile(now);
    await ctx.db.patch(profileId, { displayName: persona.displayName, timeZone: 'Europe/Rome', updatedAt: now });
    const training = await ctx.db.query('trainingProfiles').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
    if (training) await ctx.db.patch(training._id, { onboarding: persona.onboarding, updatedAt: now, version: training.version + 1 });
    else await ctx.db.insert('trainingProfiles', { onboarding: persona.onboarding, profileId, profilingConsent: true, source: 'manual', updatedAt: now, version: 1 });
    return null;
  },
});

export const insertWeights = internalMutation({
  args: { profileId: v.id('profiles'), weights: v.array(v.object({ at: v.number(), kg: v.number() })) },
  returns: v.null(),
  handler: async (ctx, { profileId, weights }) => {
    assertAllowed();
    for (const weight of weights) await ctx.db.insert('bodyMeasurements', { profileId, metricKey: 'body_weight', observedAt: weight.at, source: 'manual', unit: 'kg', value: weight.kg });
    return null;
  },
});

const plannedSet = v.object({ metrics: v.record(v.string(), v.number()), warmup: v.optional(v.boolean()), restSeconds: v.optional(v.number()) });
const plannedSession = v.object({
  startedAt: v.number(),
  minutes: v.number(),
  note: v.optional(v.string()),
  exercises: v.array(v.object({ name: v.string(), sets: v.array(plannedSet) })),
});

async function catalogRow(ctx: MutationCtx, name: string) {
  const recipe = SEED_EXERCISES[name];
  const rows = await ctx.db.query('exerciseCatalog').withIndex('by_supported_in_live_session_and_name', q => q.eq('isSupportedInLiveSession', true).eq('name', name)).take(5);
  const row = rows.find(candidate => candidate.recipeKey === recipe) ?? rows[0];
  if (!row || !row.recipeKey) throw new ConvexError(`Seed exercise "${name}" is missing from the catalogue.`);
  return row as typeof row & { recipeKey: NonNullable<typeof row.recipeKey> };
}

async function bodyweightAt(ctx: MutationCtx, profileId: Id<'profiles'>, at: number) {
  const latest = await ctx.db.query('bodyMeasurements').withIndex('by_profile_id_and_metric_key_and_observed_at', q => q.eq('profileId', profileId).eq('metricKey', 'body_weight').lte('observedAt', at)).order('desc').first();
  // The typo weigh-in (92.4) would skew effective loads; logging uses whatever was recorded, so do the same.
  return latest?.value ?? 82;
}

export const insertSessions = internalMutation({
  args: { profileId: v.id('profiles'), sessions: v.array(plannedSession) },
  returns: v.number(),
  handler: async (ctx, { profileId, sessions }) => {
    assertAllowed();
    let sets = 0;
    for (const planned of sessions as PlannedSession[]) {
      const endedAt = planned.startedAt + planned.minutes * 60_000;
      const sessionId = await ctx.db.insert('liveSessions', { profileId, status: 'ended', startedAt: planned.startedAt, endedAt, activeProcess: null, ...(planned.note ? { userNotes: planned.note, userNotesUpdatedAt: endedAt } : {}) });
      const spacing = (planned.minutes * 60_000) / Math.max(1, planned.exercises.reduce((total, exercise) => total + exercise.sets.length, 0) + 1);
      let clock = planned.startedAt + 3 * 60_000;
      for (let position = 0; position < planned.exercises.length; position += 1) {
        const exercise = planned.exercises[position];
        const row = await catalogRow(ctx, exercise.name);
        const sessionExerciseId = await ctx.db.insert('liveSessionExercises', {
          sessionId, profileId, exerciseCatalogId: row._id, position, addedAt: clock,
          exerciseName: row.name, recipeKey: row.recipeKey, exerciseClass: row.exerciseClass,
          ...(row.defaultSummaryFormat ? { defaultSummaryFormat: row.defaultSummaryFormat } : {}),
        });
        const bodyweight = row.bodyweightLoadFactor ? await bodyweightAt(ctx, profileId, clock) : null;
        for (let index = 0; index < exercise.sets.length; index += 1) {
          const set = exercise.sets[index];
          clock += spacing;
          const derived = bodyweight !== null && row.bodyweightLoadFactor && (row.recipeKey === 'bodyweight_reps' || row.recipeKey === 'added_bodyweight')
            ? { derivedBodyweightKg: bodyweight, derivedEffectiveLoadKg: Math.round((bodyweight * row.bodyweightLoadFactor + (set.metrics.addedLoad ?? 0)) * 10) / 10 }
            : {};
          await ctx.db.insert('activityLogs', {
            exerciseCatalogId: row._id, loggedAt: Math.min(clock, endedAt - 1000), metrics: set.metrics, profileId, recipeKey: row.recipeKey,
            ...(set.restSeconds ? { restSeconds: set.restSeconds } : {}),
            sessionExerciseId, sessionId, setNumber: index + 1, source: 'live_session', warmup: set.warmup ?? false, ...derived,
          });
          sets += 1;
        }
      }
    }
    return sets;
  },
});

export const insertQuickLogs = internalMutation({
  args: { profileId: v.id('profiles'), logs: v.array(v.object({ at: v.number(), name: v.string(), metrics: v.record(v.string(), v.number()) })) },
  returns: v.null(),
  handler: async (ctx, { profileId, logs }) => {
    assertAllowed();
    for (const log of logs) {
      const row = await catalogRow(ctx, log.name);
      await ctx.db.insert('activityLogs', { exerciseCatalogId: row._id, loggedAt: log.at, metrics: log.metrics, profileId, recipeKey: row.recipeKey, setNumber: 1, source: 'quick_log', warmup: false });
    }
    return null;
  },
});

/** Goals (one met, two missed, two open), then everything derived from the data. */
export const finish = internalMutation({
  args: { profileId: v.id('profiles'), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { profileId, now }) => {
    assertAllowed();
    const date = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
    const bench = await catalogRow(ctx, 'Barbell Bench Press');
    const swim = await catalogRow(ctx, 'Swim');
    const runRow = await catalogRow(ctx, 'Outdoor Run');
    const pullUp = await catalogRow(ctx, 'Pull-Up');
    const goals = [
      { title: 'Train 4 days a week', previewText: '4 training days every week', startsAt: date('2026-09-01'), endsAt: date('2026-12-20'), rule: { cadence: 'weekly' as const, exerciseCatalogId: null, metricKind: 'trainingDays' as const, threshold: 4, thresholdUnit: 'days' } },
      { title: 'Bench 100 kg', previewText: 'One set at 100 kg on bench', startsAt: date('2026-05-04'), endsAt: date('2026-12-31'), rule: { cadence: 'once' as const, exerciseCatalogId: bench._id, metricKind: 'exerciseMaxLoadKg' as const, threshold: 100, thresholdUnit: 'kg' } },
      { title: 'Swim 40 km this summer', previewText: '40 km of swimming, June to August', startsAt: date('2026-06-01'), endsAt: date('2026-08-31'), rule: { cadence: 'total' as const, exerciseCatalogId: swim._id, metricKind: 'cardioDistanceMeters' as const, threshold: 40_000, thresholdUnit: 'm' } },
      { title: 'Run a half marathon distance', previewText: 'One run of 21.1 km', startsAt: date('2026-02-23'), endsAt: date('2026-04-26'), rule: { cadence: 'once' as const, exerciseCatalogId: runRow._id, metricKind: 'cardioDistanceMeters' as const, threshold: 21_100, thresholdUnit: 'm' } },
      { title: '10 strict pull-ups', previewText: '10 pull-ups in one set', startsAt: date('2025-10-20'), endsAt: date('2026-06-30'), rule: { cadence: 'once' as const, exerciseCatalogId: pullUp._id, metricKind: 'exerciseTotalReps' as const, threshold: 10, thresholdUnit: 'reps' } },
    ];
    for (const goal of goals) {
      await ctx.db.insert('trainingTargets', { ...goal, createdAt: goal.startsAt, profileId, progressSummary: emptyTargetProgress(goal.rule), status: 'active', timeZone: 'Europe/Rome', updatedAt: now });
    }
    await evaluateActiveTargetsForProfile(ctx, profileId, now);
    await ctx.scheduler.runAfter(0, internal.reedJourney.rebuildLatest, { profileId, trigger: 'onboarding_updated' });
    return null;
  },
});
