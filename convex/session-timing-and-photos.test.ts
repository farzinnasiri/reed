/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');
const DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-06T15:00:00Z')); });
afterEach(() => vi.useRealTimers());

async function fixture(status: 'active' | 'ended' = 'ended') {
  const t = convexTest(schema, modules);
  const startedAt = Date.now() - 3_600_000;
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1, timeZone: 'UTC' });
    await ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 });
    const sessionId = await ctx.db.insert('liveSessions', { profileId, startedAt, endedAt: status === 'ended' ? startedAt + 1_800_000 : undefined, status, activeProcess: null });
    const exerciseCatalogId = await ctx.db.insert('exerciseCatalog', {
      aliases: [], canonicalFamily: 'pull_up', contextTags: [], equipment: [], exerciseClass: 'strength', exerciseId: 'pull-up', isCardio: false, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [], mainMuscleGroups: ['back'], movementPatterns: [], name: 'Pull-up', rawMetricRecipe: '', recipeKey: 'bodyweight_reps', searchText: 'pull up', secondaryMuscleGroups: [], skillTags: [], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: true,
    });
    const exerciseId = await ctx.db.insert('liveSessionExercises', { profileId, sessionId, exerciseCatalogId, position: 0, addedAt: startedAt, exerciseName: 'Pull-up', recipeKey: 'bodyweight_reps', exerciseClass: 'strength' });
    const logId = await ctx.db.insert('activityLogs', { profileId, sessionId, sessionExerciseId: exerciseId, exerciseCatalogId, loggedAt: startedAt + 60_000, metrics: { reps: 8 }, recipeKey: 'bodyweight_reps', setNumber: 1, source: 'live_session', warmup: false });
    return { sessionId, profileId, exerciseId, logId };
  });
  const owner = t.withIdentity({ tokenIdentifier: 'test|owner', email: 'owner@example.test' });
  const other = t.withIdentity({ tokenIdentifier: 'test|other', email: 'other@example.test' });
  return { t, owner, other, startedAt, ...ids };
}

test('backdating an ended workout moves its sets, calendar evidence and history together', async () => {
  const f = await fixture();
  const goal = await f.t.run(ctx => ctx.db.insert('trainingTargets', {
    createdAt: Date.now(), updatedAt: Date.now(), profileId: f.profileId, title: 'Train today', previewText: 'One day', startsAt: Date.now() - DAY, endsAt: Date.now() + DAY,
    status: 'completed', completionSource: 'verified', completedAt: Date.now(),
    rule: { cadence: 'total', exerciseCatalogId: null, metricKind: 'trainingDays', threshold: 1, thresholdUnit: 'days' },
    progressSummary: { current: 1, currentLabel: '1 day', required: 1, requiredLabel: '1 day' },
    verifiedSnapshot: { evaluatedAt: Date.now(), evidenceActivityLogIds: [f.logId], summary: '1 day' },
  }));
  const newStart = f.startedAt - 7 * DAY;
  await f.owner.mutation(api.liveSessions.setSessionTiming, { sessionId: f.sessionId, startedAt: newStart, durationSeconds: 2400 });
  const { session, log, exercise } = await f.t.run(async ctx => ({ session: await ctx.db.get(f.sessionId), log: await ctx.db.get(f.logId), exercise: await ctx.db.get(f.exerciseId) }));
  expect(session?.startedAt).toBe(newStart);
  expect(session?.endedAt).toBe(newStart + 1_800_000);
  expect(session?.manualDurationSeconds).toBe(2400);
  expect(log?.loggedAt).toBe(newStart + 60_000);
  expect(exercise?.addedAt).toBe(newStart);
  const history = await f.owner.query(api.liveSessions.listEndedSummaries, { sinceStartedAt: newStart - 1, beforeStartedAt: newStart + DAY });
  expect(history.summaries.map(row => row.sessionId)).toEqual([f.sessionId]);
  const friday = Math.floor(f.startedAt / DAY);
  const thisWeek = await f.owner.query(api.home.getTrainingWeek, { weekStartDay: friday - 4, now: Date.now() });
  const lastWeek = await f.owner.query(api.home.getTrainingWeek, { weekStartDay: friday - 11, now: Date.now() });
  expect(thisWeek.count).toBe(0);
  expect(lastWeek.count).toBe(1);
  expect(lastWeek.days[4]).toBe('done');
  await f.t.mutation(internal.trainingTargets.refreshAfterSessionDeleted, { profileId: f.profileId });
  expect((await f.t.run(ctx => ctx.db.get(goal)))?.status).toBe('active');
});

test('active backdating leaves capture clocks intact, then moves evidence on finish', async () => {
  const f = await fixture('active');
  await f.owner.mutation(api.liveSessions.setSessionTiming, { sessionId: f.sessionId, startedAt: f.startedAt - DAY });
  const active = await f.t.run(ctx => ctx.db.get(f.sessionId));
  expect(active?.startedAt).toBe(f.startedAt);
  expect(active?.recordedStartedAt).toBe(f.startedAt - DAY);
  expect(active?.manualDurationSeconds).toBeUndefined();
  const finish = await f.owner.mutation(api.liveSessions.finishSession, {});
  expect(finish.deletedEmptySession).toBe(false);
  const ended = await f.t.run(ctx => ctx.db.get(f.sessionId));
  expect(ended?.startedAt).toBe(f.startedAt - DAY);
  expect(ended?.endedAt).toBe(Date.now() - DAY);
  expect(ended?.recordedStartedAt).toBeUndefined();
  expect((await f.t.run(ctx => ctx.db.get(f.logId)))?.loggedAt).toBe(f.startedAt - DAY + 60_000);
});

test('timing edits reject other owners, future dates and invalid durations without changing records', async () => {
  const f = await fixture();
  for (const args of [
    { startedAt: Date.now() + 1 }, { startedAt: NaN }, { startedAt: -1 },
    { startedAt: f.startedAt, durationSeconds: 0 }, { startedAt: f.startedAt, durationSeconds: 86401 },
  ]) await expect(f.owner.mutation(api.liveSessions.setSessionTiming, { sessionId: f.sessionId, ...args })).rejects.toThrow();
  await expect(f.other.mutation(api.liveSessions.setSessionTiming, { sessionId: f.sessionId, startedAt: f.startedAt - DAY })).rejects.toThrow('Session not found');
  expect((await f.t.run(ctx => ctx.db.get(f.sessionId)))?.startedAt).toBe(f.startedAt);
});

test('photos persist, enforce ownership, replace cleanly and are deleted with their workout', async () => {
  const f = await fixture();
  const store = () => f.t.run(async ctx => {
    const id = await ctx.storage.store(new Blob(['photo'], { type: 'image/jpeg' }));
    // convex-test's storeBlob omits contentType. Supply the metadata a real upload creates.
    await ctx.db.patch(id as never, { contentType: 'image/jpeg' } as never);
    return id;
  });
  const first = await store();
  await f.owner.mutation(api.sessionPhotos.save, { sessionId: f.sessionId, storageId: first });
  await f.owner.mutation(api.sessionPhotos.save, { sessionId: f.sessionId, storageId: first });
  expect((await f.owner.query(api.sessionPhotos.get, { sessionId: f.sessionId }))?.url).toBeTruthy();
  await expect(f.other.query(api.sessionPhotos.get, { sessionId: f.sessionId })).rejects.toThrow('Session not found');
  await expect(f.other.mutation(api.sessionPhotos.remove, { sessionId: f.sessionId })).rejects.toThrow('Session not found');
  const second = await store();
  await f.owner.mutation(api.sessionPhotos.save, { sessionId: f.sessionId, storageId: second });
  expect(await f.t.run(ctx => ctx.db.system.get(first))).toBeNull();
  await f.owner.mutation(api.liveSessions.deleteEndedSession, { sessionId: f.sessionId });
  expect(await f.t.run(ctx => ctx.db.system.get(second))).toBeNull();
  expect(await f.t.run(ctx => ctx.db.query('sessionPhotos').collect())).toEqual([]);
});

test('invalid image uploads and reuse from another workout are rejected', async () => {
  const f = await fixture();
  const bad = await f.t.run(ctx => ctx.storage.store(new Blob(['text'], { type: 'text/plain' })));
  await expect(f.owner.mutation(api.sessionPhotos.save, { sessionId: f.sessionId, storageId: bad })).rejects.toThrow('JPEG');
  const photo = await f.t.run(async ctx => {
    const id = await ctx.storage.store(new Blob(['photo'], { type: 'image/jpeg' }));
    await ctx.db.patch(id as never, { contentType: 'image/jpeg' } as never);
    return id;
  });
  await f.owner.mutation(api.sessionPhotos.save, { sessionId: f.sessionId, storageId: photo });
  const second = await f.t.run(ctx => ctx.db.insert('liveSessions', { profileId: f.profileId, status: 'ended', startedAt: f.startedAt, endedAt: Date.now(), activeProcess: null }));
  await expect(f.owner.mutation(api.sessionPhotos.save, { sessionId: second, storageId: photo })).rejects.toThrow('new photo');
});
