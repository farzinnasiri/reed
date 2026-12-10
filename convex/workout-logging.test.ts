/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-12-10T15:00:00Z');
const bench = { load: 60, reps: 8, rpe: 8 };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function gym() {
  const t = convexTest(schema, modules);
  const person = (name: string) => t.run(ctx => ctx.db.insert('profiles', {
    authUserId: `test|${name}`, email: `${name}@example.test`, timeZone: 'UTC', updatedAt: 1,
  }));
  const as = (name: string) => t.withIdentity({ email: `${name}@example.test`, tokenIdentifier: `test|${name}` });
  const profileId = await person('owner');
  await person('other');
  const exercise = (name: string, over: object) => t.run(ctx => ctx.db.insert('exerciseCatalog', {
    aliases: [], canonicalFamily: name, contextTags: [], equipment: [], exerciseClass: 'strength', exerciseId: name,
    isCardio: false, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [], mainMuscleGroups: ['chest'],
    movementPatterns: [], name, rawMetricRecipe: 'load+reps+rpe', recipeKey: 'standard_load', searchText: name.toLowerCase(),
    secondaryMuscleGroups: [], skillTags: [], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false, ...over,
  }));
  const viewer = as('owner');
  const add = async (exerciseCatalogId: Id<'exerciseCatalog'>) => {
    await viewer.mutation(api.liveSessions.addExercise, { exerciseCatalogId });
    return (await viewer.query(api.liveSessions.getCurrent, {}))!.timeline.at(-1)!.sessionExerciseId;
  };
  return { add, as, exercise, profileId, t, viewer };
}

async function finishedBench() {
  const g = await gym();
  const catalogId = await g.exercise('Bench Press', {});
  const exerciseId = await g.add(catalogId);
  await g.viewer.mutation(api.liveSessions.logSet, { warmup: false, metrics: bench, sessionExerciseId: exerciseId });
  vi.setSystemTime(NOW + 60_000);
  const sessionId = (await g.viewer.mutation(api.liveSessions.finishSession, {})) && (await g.t.run(ctx => ctx.db.query('liveSessions').first()))!._id;
  const sets = () => g.t.run(ctx => ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', sessionId)).collect());
  return { ...g, catalogId, exerciseId, sessionId, sets };
}

test('cardio done away from the app can be logged by hand, however it is measured', async () => {
  const g = await gym();
  const row = await g.add(await g.exercise('Row', {
    exerciseClass: 'cardio-live', isCardio: true, rawMetricRecipe: 'duration+distance', recipeKey: 'cardio_live_duration_distance', supportsLiveTracking: true,
  }));
  await g.viewer.mutation(api.liveSessions.logSet, { warmup: false, metrics: { distance: 5, duration: 1500 }, sessionExerciseId: row });
  const state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect(state!.timeline[0].setCount).toBe(1);
  expect(state!.cardMode).toBe('capture');
});

test('a rest keeps its exercise editable, remembers the chosen length, and ends with its set', async () => {
  const g = await gym();
  const id = await g.add(await g.exercise('Bench Press', {}));
  const set = { metrics: bench, sessionExerciseId: id, warmup: false };
  await g.viewer.mutation(api.liveSessions.logSet, set);
  expect((await g.viewer.query(api.liveSessions.getCurrent, {}))!.restCapture?.currentSetNumber).toBe(2);
  await g.viewer.mutation(api.liveSessions.updateRestProcess, { mode: 'setDuration', durationSeconds: 300 });
  await g.viewer.mutation(api.liveSessions.logSet, set);
  let state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect(state!.restRuntime?.durationSeconds).toBe(300);

  const [first, second] = state!.timeline[0].sets;
  await g.viewer.mutation(api.liveSessions.updateSet, { metrics: { ...bench, reps: 9 }, setLogId: second.setLogId, warmup: false });
  state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect(state!.cardMode).toBe('rest');
  await g.viewer.mutation(api.liveSessions.deleteSet, { setLogId: first.setLogId });
  expect((await g.viewer.query(api.liveSessions.getCurrent, {}))!.cardMode).toBe('rest');
  await g.viewer.mutation(api.liveSessions.deleteSet, { setLogId: second.setLogId });
  expect((await g.viewer.query(api.liveSessions.getCurrent, {}))!.cardMode).toBe('capture');
});

test('the first set starts from last time, and says what that was', async () => {
  const g = await finishedBench();
  vi.setSystemTime(NOW + 86_400_000);
  await g.add(g.catalogId);
  const card = (await g.viewer.query(api.liveSessions.getCurrent, {}))!.activeCard.capture!;
  expect(card.lastTime?.summary).toBe('60 kg × 8');
  expect(card.initialMetrics).toMatchObject({ load: 60, reps: 8 });
  expect(card.previousSetSummary).toBeNull();
});

test('a finished workout can be corrected without moving when it happened', async () => {
  const g = await finishedBench();
  const [logged] = await g.sets();
  vi.setSystemTime(NOW + 3_600_000);
  await g.viewer.mutation(api.liveSessions.updateSet, { metrics: { ...bench, load: 65 }, setLogId: logged._id, warmup: false });
  await g.viewer.mutation(api.liveSessions.addSetToEndedSession, { metrics: bench, sessionExerciseId: g.exerciseId });
  expect((await g.sets()).map(set => [set.setNumber, set.metrics.load, set.loggedAt])).toEqual([[1, 65, logged.loggedAt], [2, 60, logged.loggedAt]]);
  await g.viewer.mutation(api.liveSessions.deleteSet, { setLogId: logged._id });
  expect((await g.sets()).map(set => set.setNumber)).toEqual([1]);
  expect((await g.t.run(ctx => ctx.db.get(g.sessionId)))?.status).toBe('ended');
});

test('nobody else can correct, add to or repeat a finished workout', async () => {
  const g = await finishedBench();
  const [logged] = await g.sets();
  const other = g.as('other');
  await expect(other.mutation(api.liveSessions.updateSet, { metrics: bench, setLogId: logged._id, warmup: false })).rejects.toThrow();
  await expect(other.mutation(api.liveSessions.deleteSet, { setLogId: logged._id })).rejects.toThrow();
  await expect(other.mutation(api.liveSessions.addSetToEndedSession, { metrics: bench, sessionExerciseId: g.exerciseId })).rejects.toThrow();
  await expect(other.mutation(api.liveSessions.repeatSession, { sessionId: g.sessionId })).rejects.toThrow();
});

test('repeating a workout starts a new one with its exercises, never over one in progress', async () => {
  const g = await finishedBench();
  await g.viewer.mutation(api.liveSessions.repeatSession, { sessionId: g.sessionId });
  const state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect(state!.timeline.map(row => [row.exerciseName, row.setCount])).toEqual([['Bench Press', 0]]);
  await expect(g.viewer.mutation(api.liveSessions.repeatSession, { sessionId: g.sessionId })).rejects.toThrow(/in progress/);
});

test('a discarded workout leaves nothing behind', async () => {
  const g = await gym();
  const id = await g.add(await g.exercise('Bench Press', {}));
  await g.viewer.mutation(api.liveSessions.logSet, { warmup: false, metrics: bench, sessionExerciseId: id });
  const sessionId = (await g.viewer.query(api.liveSessions.getCurrent, {}))!.session.sessionId;
  await g.viewer.mutation(api.liveSessions.discardSession, {});
  expect(await g.viewer.query(api.sessionPhotos.get, { sessionId })).toBeNull();
  expect(await g.viewer.query(api.liveSessions.getCurrent, {})).toBeNull();
  for (const table of ['liveSessions', 'liveSessionExercises', 'activityLogs'] as const) {
    expect(await g.t.run(ctx => ctx.db.query(table).collect())).toEqual([]);
  }
});

test('a tracker started by mistake is cancelled without a set', async () => {
  const g = await gym();
  const id = await g.add(await g.exercise('Run', {
    exerciseClass: 'cardio-live', isCardio: true, rawMetricRecipe: 'duration+distance', recipeKey: 'cardio_live_duration_distance', supportsLiveTracking: true,
  }));
  await g.viewer.mutation(api.liveSessions.startLiveCardio, { sessionExerciseId: id });
  await g.viewer.mutation(api.liveSessions.cancelLiveCardio, {});
  const state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect([state!.cardMode, state!.timeline[0].setCount]).toEqual(['capture', 0]);
});

test('a quick log can be taken back by whoever logged it', async () => {
  const g = await gym();
  await g.viewer.mutation(api.quickLogs.ensurePresets, {});
  const presets = await g.viewer.query(api.quickLogs.listPresets, {});
  await g.viewer.mutation(api.quickLogs.log, {
    distanceKm: null, durationSeconds: null, presetId: presets.find(preset => preset.key === 'push_ups')!._id, reps: 20,
  });
  const [log] = (await g.viewer.query(api.quickLogs.listRecentActivity, {})).logs;
  await expect(g.as('other').mutation(api.quickLogs.remove, { logId: log._id })).rejects.toThrow();
  await g.viewer.mutation(api.quickLogs.remove, { logId: log._id });
  expect((await g.viewer.query(api.quickLogs.listRecentActivity, {})).logs).toEqual([]);
});

test('sports are in the catalog and can be logged; carries open up', async () => {
  const g = await gym();
  const carry = await g.exercise('Farmer Carry', { exerciseClass: 'carry', isSupportedInLiveSession: false, rawMetricRecipe: 'duration+distance+load', recipeKey: null });
  const result = await g.t.mutation(internal.catalogAdditions.apply, {});
  expect(result.enabled).toEqual(['Farmer Carry']);
  await g.t.mutation(internal.catalogAdditions.apply, {});
  const rows = await g.t.run(ctx => ctx.db.query('exerciseCatalog').collect());
  expect(rows).toHaveLength(result.sports + 1);
  const padel = await g.add(rows.find(row => row.name === 'Padel')!._id);
  await g.viewer.mutation(api.liveSessions.logSet, { warmup: false, metrics: { duration: 5400, rpe: 6 }, sessionExerciseId: padel });
  await g.viewer.mutation(api.liveSessions.logSet, { warmup: false, metrics: { duration: 40, load: 48, rpe: 8 }, sessionExerciseId: await g.add(carry) });
  const state = await g.viewer.query(api.liveSessions.getCurrent, {});
  expect(state!.timeline.map(row => row.lastLoggedSummary)).toEqual(['1:30:00 · RPE 6', '0:40 + 48 kg · RPE 8']);
});

test('an exercise added after the last one was trained is next; one added before that waits', async () => {
  const g = await gym();
  const first = await g.add(await g.exercise('Bench Press', {}));
  await g.add(await g.exercise('Squat', {}));
  const open = async () => (await g.viewer.query(api.liveSessions.getCurrent, {}))!.activeCard.capture?.exerciseName;
  expect(await open()).toBe('Bench Press');
  await g.viewer.mutation(api.liveSessions.logSet, { afterSet: 'nextExercise', metrics: bench, sessionExerciseId: first, warmup: false });
  const squat = (await g.viewer.query(api.liveSessions.getCurrent, {}))!.timeline[1].sessionExerciseId;
  await g.viewer.mutation(api.liveSessions.logSet, { afterSet: 'nextExercise', metrics: bench, sessionExerciseId: squat, warmup: false });
  await g.add(await g.exercise('Row', {}));
  expect(await open()).toBe('Row');
});

test('a match logged after it was played sets how long the workout was', async () => {
  const g = await gym();
  const tennis = await g.add(await g.exercise('Tennis', {
    exerciseClass: 'cardio-manual', isCardio: true, rawMetricRecipe: 'duration+rpe', recipeKey: 'cardio_manual_duration_rpe',
  }));
  await g.viewer.mutation(api.liveSessions.logSet, { metrics: { duration: 5700, rpe: 6 }, sessionExerciseId: tennis, warmup: false });
  await g.viewer.mutation(api.liveSessions.finishSession, {});
  const session = await g.t.run(ctx => ctx.db.query('liveSessions').first());
  expect(session).toMatchObject({ manualDurationSeconds: 5700, status: 'ended' });
});
