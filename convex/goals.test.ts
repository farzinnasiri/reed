/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { placeGoal, type GoalInput } from './goals';

// Goals live as the number a journey tracks and as commitments that count themselves
// (convex/goals.ts, convex/countedProgress.ts). `placeGoal` is the rule the trainingTargets
// migration, the dev seed and the eval personas share.

const modules = import.meta.glob('./**/*.ts');
// Tuesday 8 December 2026, 10:00 in Rome.
const NOW = Date.parse('2026-12-08T09:00:00Z');
const at = (iso: string) => Date.parse(iso);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

function catalog(name: string, canonicalFamily: string, recipeKey: 'standard_load' | 'bodyweight_reps' | 'cardio_manual_distance_time_rpe') {
  return {
    aliases: [] as string[], canonicalFamily, contextTags: [] as string[], equipment: [] as string[], exerciseClass: 'strength',
    exerciseId: name.toLowerCase().replace(/\s+/g, '-'), isCardio: recipeKey.startsWith('cardio'), isHold: false, isSupportedInLiveSession: true,
    jointsEmphasized: [] as string[], mainMuscleGroups: [] as string[], movementPatterns: [] as string[], name, rawMetricRecipe: '', recipeKey,
    searchText: name.toLowerCase(), secondaryMuscleGroups: [] as string[], skillTags: [] as string[], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false,
  };
}

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|john', email: 'john@example.test', timeZone: 'Europe/Rome', updatedAt: 1 });
    const bench = await ctx.db.insert('exerciseCatalog', catalog('Barbell Bench Press', 'bench_press', 'standard_load'));
    const pullUp = await ctx.db.insert('exerciseCatalog', catalog('Pull-Up', 'pull_up', 'bodyweight_reps'));
    const swim = await ctx.db.insert('exerciseCatalog', catalog('Swim', 'swim', 'cardio_manual_distance_time_rpe'));
    const run = await ctx.db.insert('exerciseCatalog', catalog('Outdoor Run', 'run', 'cardio_manual_distance_time_rpe'));
    const deadlift = await ctx.db.insert('exerciseCatalog', catalog('Barbell Deadlift', 'deadlift', 'standard_load'));
    const log = (exerciseCatalogId: Id<'exerciseCatalog'>, loggedAt: number, metrics: Record<string, number>, warmup = false) => ctx.db.insert('activityLogs', {
      exerciseCatalogId, loggedAt, metrics, profileId, recipeKey: 'standard_load', setNumber: 1, source: 'quick_log', warmup,
    });
    await log(bench, at('2026-12-01T17:00:00Z'), { load: 92.5, reps: 3 });
    await log(bench, at('2026-12-01T17:05:00Z'), { load: 100, reps: 1 }, true); // a warm-up proves nothing
    await log(pullUp, at('2026-05-10T17:00:00Z'), { reps: 12 });
    await log(swim, at('2026-07-01T07:00:00Z'), { distance: 10, time: 3600 });
    await ctx.db.insert('journeys', {
      profileId, slug: 'multi-sport-general-strength', title: 'Winter bench and multisport strength', status: 'leading',
      beliefLine: 'Pressing is moving again.', confidence: 'fairly_sure', lastEvidenceAt: NOW, createdAt: NOW, updatedAt: NOW,
    });
    return { profileId, bench, pullUp, swim, run, deadlift };
  });
  const viewer = t.withIdentity({ subject: 'john', issuer: 'test', tokenIdentifier: 'test|john', email: 'john@example.test' });
  return { t, viewer, ...ids };
}

const goal = (title: string, startsOn: string, endsOn: string, rule: GoalInput['rule'], patch: Partial<GoalInput> = {}): GoalInput => ({
  // Midnight and 21:00 UTC fall on the same local day in Rome, summer or winter.
  title, previewText: title, startsAt: at(`${startsOn}T00:00:00Z`), endsAt: at(`${endsOn}T21:00:00Z`), rule, ...patch,
});

test('an open outcome goal becomes the number its journey tracks, counted from logs', async () => {
  const f = await fixture();
  const benchGoal = goal('Bench 100 kg', '2026-05-04', '2026-12-31', { cadence: 'once', metricKind: 'exerciseMaxLoadKg', exerciseCatalogId: f.bench, threshold: 100, thresholdUnit: 'kg' }, { status: 'active' });
  expect(await f.t.run(ctx => placeGoal(ctx, f.profileId, benchGoal, NOW))).toEqual({ kind: 'journey_target', journeySlug: 'multi-sport-general-strength', created: false });

  // Nothing fits a deadlift number, so it gets a journey of its own.
  const deadliftGoal = goal('Deadlift 200 kg', '2026-11-01', '2027-03-01', { cadence: 'once', metricKind: 'exerciseMaxLoadKg', exerciseCatalogId: f.deadlift, threshold: 200, thresholdUnit: 'kg' });
  expect(await f.t.run(ctx => placeGoal(ctx, f.profileId, deadliftGoal, NOW))).toEqual({ kind: 'journey_target', journeySlug: 'deadlift-200-kg', created: true });

  const map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  const bench = map.journeys.find(journey => journey.slug === 'multi-sport-general-strength');
  expect(bench?.target).toMatchObject({ title: 'Bench 100 kg', current: 92.5, label: '92.5 / 100 kg', reached: false, ended: false, endsOn: '2026-12-31' });
  expect(map.journeys.find(journey => journey.slug === 'deadlift-200-kg')).toMatchObject({ status: 'supporting', target: { label: '0 / 200 kg' } });

  const pulse = await f.viewer.query(api.home.getPulse, { now: NOW });
  expect(pulse.nearestGoal).toEqual({ key: 'journey:multi-sport-general-strength', label: 'Winter bench and multisport strength: Bench 100 kg', current: 92.5, goal: 100, unit: 'kg' });

  // A heavier single reaches it.
  await f.t.run(ctx => ctx.db.insert('activityLogs', { exerciseCatalogId: f.bench, loggedAt: NOW - 60_000, metrics: { load: 100, reps: 1 }, profileId: f.profileId, recipeKey: 'standard_load', setNumber: 1, source: 'quick_log', warmup: false }));
  const after = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(after.journeys.find(journey => journey.slug === 'multi-sport-general-strength')?.target).toMatchObject({ reached: true, label: '100 / 100 kg' });
});

test('an open dose becomes a commitment that counts itself, clipped to 90 days from today', async () => {
  const f = await fixture();
  const weekly = goal('Train 4 days a week', '2026-09-01', '2026-12-20', { cadence: 'weekly', metricKind: 'trainingDays', exerciseCatalogId: null, threshold: 4, thresholdUnit: 'days' }, { status: 'active' });
  const placed = await f.t.run(ctx => placeGoal(ctx, f.profileId, weekly, NOW));
  expect(placed).toMatchObject({ kind: 'commitment', status: 'active', clipped: true });
  const row = await f.t.run(async ctx => placed.kind === 'commitment' ? ctx.db.get(placed.commitmentId) : null);
  expect(row).toMatchObject({ startsOn: '2026-12-08', endsOn: '2026-12-20', status: 'active', reserveSkips: 0, rule: { cadence: 'weekly', metricKind: 'trainingDays', threshold: 4 } });

  // A third open one waits as a proposal: at most two run at once.
  const more = (title: string) => goal(title, '2026-12-01', '2026-12-31', { cadence: 'total', metricKind: 'cardioDistanceMeters', exerciseCatalogId: f.swim, threshold: 20_000, thresholdUnit: 'm' }, { status: 'active' });
  expect(await f.t.run(ctx => placeGoal(ctx, f.profileId, more('Swim 20 km'), NOW))).toMatchObject({ status: 'active', clipped: false });
  expect(await f.t.run(ctx => placeGoal(ctx, f.profileId, more('Swim 20 km again'), NOW))).toMatchObject({ status: 'proposed' });
});

test('finished goals become resolved commitments: completed, partly or released', async () => {
  const f = await fixture();
  const place = (input: GoalInput) => f.t.run(async ctx => {
    const placed = await placeGoal(ctx, f.profileId, input, NOW);
    return placed.kind === 'commitment' ? await ctx.db.get(placed.commitmentId) : null;
  });
  const pullUps = await place(goal('10 strict pull-ups', '2025-10-20', '2026-06-30', { cadence: 'once', metricKind: 'exerciseTotalReps', exerciseCatalogId: f.pullUp, threshold: 10, thresholdUnit: 'reps' }, { status: 'completed', completedAt: at('2026-05-10T17:00:00Z'), completionSource: 'verified' }));
  expect(pullUps).toMatchObject({ status: 'completed', completedCount: 1, targetCount: 1, resolvedBy: 'auto', resolvedAt: at('2026-05-10T17:00:00Z'), startsOn: '2025-10-20', endsOn: '2026-06-30' });

  const swim = await place(goal('Swim 40 km this summer', '2026-06-01', '2026-08-31', { cadence: 'total', metricKind: 'cardioDistanceMeters', exerciseCatalogId: f.swim, threshold: 40_000, thresholdUnit: 'm' }, { status: 'missed', missedAt: at('2026-09-01T00:00:00Z') }));
  expect(swim).toMatchObject({ status: 'partly', completedCount: 10_000, targetCount: 40_000, resolvedBy: 'auto' });
  expect(swim?.resolutionSummary).toBeTruthy();

  const halfMarathon = await place(goal('Run a half marathon distance', '2026-02-23', '2026-04-26', { cadence: 'once', metricKind: 'cardioDistanceMeters', exerciseCatalogId: f.run, threshold: 21_100, thresholdUnit: 'm' }, { status: 'missed' }));
  expect(halfMarathon).toMatchObject({ status: 'released', completedCount: 0, targetCount: 1 });

  // A daily goal over seven days ends after them, whatever its stored end.
  const daily = await place(goal('50 reps a day', '2026-10-01', '2026-12-31', { cadence: 'daily', metricKind: 'exerciseTotalReps', exerciseCatalogId: f.pullUp, threshold: 50, thresholdUnit: 'reps', periodCount: 7 }, { status: 'missed' }));
  expect(daily).toMatchObject({ status: 'released', startsOn: '2026-10-01', endsOn: '2026-10-07', completedCount: 0, targetCount: 7 });
  expect(daily?.rule).not.toHaveProperty('periodCount');

  // History is outside the two-active rule and never counts again.
  expect(await f.viewer.query(api.commitments.listMine, { status: 'active', now: NOW })).toEqual([]);
  const listed = await f.viewer.query(api.commitments.listMine, { now: NOW });
  expect(listed.find(row => row.title === 'Swim 40 km this summer')).toMatchObject({ completedCount: 10_000, countsItself: true, cadence: 'total' });
});

test('without a known outcome the logs decide, as of now', async () => {
  const f = await fixture();
  const decided = await f.t.run(async ctx => {
    const met = await placeGoal(ctx, f.profileId, goal('10 pull-ups', '2026-05-01', '2026-06-30', { cadence: 'once', metricKind: 'exerciseTotalReps', exerciseCatalogId: f.pullUp, threshold: 10, thresholdUnit: 'reps' }), NOW);
    const past = await placeGoal(ctx, f.profileId, goal('Swim 40 km', '2026-06-01', '2026-08-31', { cadence: 'total', metricKind: 'cardioDistanceMeters', exerciseCatalogId: f.swim, threshold: 40_000, thresholdUnit: 'm' }), NOW);
    return [met, past].map(placed => placed.kind === 'commitment' ? placed.status : placed.kind);
  });
  expect(decided).toEqual(['completed', 'partly']);
});

test('a commitment that counts itself: counted from logs, no +1, frozen when it closes', async () => {
  const f = await fixture();
  const logDay = (iso: string) => f.t.run(ctx => ctx.db.insert('activityLogs', { exerciseCatalogId: f.bench, loggedAt: at(iso), metrics: { load: 60, reps: 5 }, profileId: f.profileId, recipeKey: 'standard_load', setNumber: 1, source: 'quick_log', warmup: false }));
  await logDay('2026-12-07T17:00:00Z'); // the day before it starts: not counted
  await logDay('2026-12-08T08:00:00Z');
  const commitmentId = await f.viewer.mutation(api.commitments.createCountedCommitment, {
    title: 'Train 2 days a week', dose: 'Any training', endsOn: '2026-12-20',
    rule: { cadence: 'weekly', metricKind: 'trainingDays', exerciseCatalogId: null, threshold: 2, thresholdUnit: 'days' },
  });
  const read = (now = Date.now()) => f.viewer.query(api.commitments.getById, { commitmentId, now });
  expect(await read()).toMatchObject({ status: 'active', countsItself: true, cadence: 'weekly', completedCount: 0, targetCount: 2, progressLabel: '1 / 2 days this week', reserveSkips: 2 });
  expect(await f.t.run(ctx => ctx.db.get(commitmentId))).toMatchObject({ rule: { cadence: 'weekly' } });

  await logDay('2026-12-10T08:00:00Z');
  vi.setSystemTime(at('2026-12-10T09:00:00Z'));
  expect(await read()).toMatchObject({ completedCount: 1, progressLabel: '2 / 2 days this week' });
  await expect(f.viewer.mutation(api.commitments.recordProgress, { commitmentId })).rejects.toThrow(/counts itself/);

  // Closing writes the count it ended on; later training does not change it.
  await f.viewer.mutation(api.commitments.releaseCommitment, { commitmentId });
  expect(await f.t.run(ctx => ctx.db.get(commitmentId))).toMatchObject({ status: 'released', completedCount: 1, targetCount: 2, resolvedBy: 'person' });
  await logDay('2026-12-15T08:00:00Z');
  await logDay('2026-12-16T08:00:00Z');
  expect(await read(at('2026-12-16T12:00:00Z'))).toMatchObject({ completedCount: 1 });
});

test('the daily resolver counts a self-counting commitment once more before it closes', async () => {
  const f = await fixture();
  const swimDay = (iso: string, km: number) => f.t.run(ctx => ctx.db.insert('activityLogs', { exerciseCatalogId: f.swim, loggedAt: at(iso), metrics: { distance: km, time: 1800 }, profileId: f.profileId, recipeKey: 'cardio_manual_distance_time_rpe', setNumber: 1, source: 'quick_log', warmup: false }));
  const commitmentId = await f.viewer.mutation(api.commitments.createCountedCommitment, {
    title: 'Swim 5 km', dose: 'Swims', endsOn: '2026-12-12',
    rule: { cadence: 'total', metricKind: 'cardioDistanceMeters', exerciseCatalogId: f.swim, threshold: 5000, thresholdUnit: 'm' },
  });
  expect(await f.t.run(ctx => ctx.db.get(commitmentId))).toMatchObject({ reserveSkips: 0, completedCount: 0, targetCount: 5000 });
  await swimDay('2026-12-09T07:00:00Z', 2);
  await swimDay('2026-12-12T07:00:00Z', 3);
  await f.t.mutation(internal.commitments.resolveExpiredCommitments, { now: at('2026-12-13T09:00:00Z') });
  expect(await f.t.run(ctx => ctx.db.get(commitmentId))).toMatchObject({ status: 'completed', completedCount: 5000, targetCount: 5000, resolvedBy: 'auto' });
});

test('counted commitments and journey numbers refuse what they cannot count', async () => {
  const f = await fixture();
  const base = { title: 'Something', dose: 'Something' };
  await expect(f.viewer.mutation(api.commitments.createCountedCommitment, { ...base, endsOn: '2026-12-20', rule: { cadence: 'once', metricKind: 'exerciseMaxLoadKg', exerciseCatalogId: f.bench, threshold: 100, thresholdUnit: 'kg' } }))
    .rejects.toThrow(/belongs on a journey/);
  await expect(f.viewer.mutation(api.commitments.createCountedCommitment, { ...base, endsOn: '2027-03-31', rule: { cadence: 'weekly', metricKind: 'trainingDays', exerciseCatalogId: null, threshold: 3, thresholdUnit: 'days' } }))
    .rejects.toThrow(/90 days/);
  await expect(f.viewer.mutation(api.commitments.createCountedCommitment, { ...base, endsOn: '2026-12-20', rule: { cadence: 'weekly', metricKind: 'trainingDays', exerciseCatalogId: f.bench, threshold: 3, thresholdUnit: 'days' } }))
    .rejects.toThrow(/training days cannot have one/);
  await expect(f.viewer.mutation(api.commitments.createCountedCommitment, { ...base, endsOn: '2026-12-20', rule: { cadence: 'total', metricKind: 'exerciseTotalReps', exerciseCatalogId: null, threshold: 100, thresholdUnit: 'reps' } }))
    .rejects.toThrow(/need an exercise/);

  const slug = 'multi-sport-general-strength';
  await expect(f.viewer.mutation(api.journeys.setJourneyTarget, { slug, title: 'Weekly', rule: { cadence: 'weekly', metricKind: 'trainingDays', exerciseCatalogId: null, threshold: 3, thresholdUnit: 'days' } }))
    .rejects.toThrow(/one number/);
  await f.viewer.mutation(api.journeys.setJourneyTarget, { slug, title: 'Bench 95 kg', rule: { cadence: 'once', metricKind: 'exerciseMaxLoadKg', exerciseCatalogId: f.bench, threshold: 95, thresholdUnit: 'kg' } });
  // Counted from the day it was set: the 92.5 from last week does not count.
  expect((await f.viewer.query(api.journeys.getMap, { now: NOW })).journeys[0].target).toMatchObject({ startsOn: '2026-12-08', current: 0, label: '0 / 95 kg' });
  await f.viewer.mutation(api.journeys.clearJourneyTarget, { slug });
  expect((await f.viewer.query(api.journeys.getMap, { now: NOW })).journeys[0].target).toBeNull();
});
