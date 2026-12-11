/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FunctionReference } from 'convex/server';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { applyWorkoutOp, type ExerciseSeed, type WorkoutOp } from '../domains/workout/live-workout-ops';
import type { ExerciseId, LiveWorkout, SetId } from '../domains/workout/live-workout';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-12-10T15:00:00Z');
const bench = { load: 60, reps: 8, rpe: 8 };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function phone() {
  const t = convexTest(schema, modules);
  await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|owner', email: 'owner@example.test', timeZone: 'UTC', updatedAt: 1 }));
  const viewer = t.withIdentity({ email: 'owner@example.test', tokenIdentifier: 'test|owner' });
  const seed = async (name: string, over: object = {}): Promise<ExerciseSeed> => {
    const row = {
      aliases: [], canonicalFamily: name, contextTags: [], equipment: [], exerciseClass: 'strength', exerciseId: name,
      isCardio: false, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [], mainMuscleGroups: ['chest'],
      movementPatterns: [], name, rawMetricRecipe: 'load+reps+rpe', recipeKey: 'standard_load' as const, searchText: name.toLowerCase(),
      secondaryMuscleGroups: ['triceps'], skillTags: [], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false, ...over,
    };
    const exerciseCatalogId = await t.run(ctx => ctx.db.insert('exerciseCatalog', row));
    return { exerciseCatalogId, exerciseName: name, imageUrl: null, mainMuscleGroups: row.mainMuscleGroups, recipeKey: row.recipeKey, secondaryMuscleGroups: row.secondaryMuscleGroups };
  };
  const send = (op: WorkoutOp, seq: number, at: number, deviceId = 'phone') => viewer.mutation(
    api.liveSessions[op.name] as unknown as FunctionReference<'mutation', 'public', Record<string, unknown>>,
    { ...op.args, sync: { at, deviceId, seq } },
  );
  return { seed, send, t, viewer, read: () => viewer.query(api.liveSessions.getCurrent, {}) };
}

/** What both sides must agree on: everything but the ids only the backend has. */
function comparable(workout: LiveWorkout | null) {
  return workout && {
    exercises: workout.exercises.map(({ serverId, lastTime, ...exercise }) => exercise),
    session: { ...workout.session, serverId: null },
    sets: [...workout.sets].map(({ serverId, ...set }) => set).sort((left, right) => left.id.localeCompare(right.id)),
  };
}

test('a workout logged on the phone ends up the same on the backend, change by change', async () => {
  const p = await phone();
  const press = await p.seed('Bench Press');
  const run = await p.seed('Run', { exerciseClass: 'cardio-live', isCardio: true, rawMetricRecipe: 'duration+distance', recipeKey: 'cardio_live_duration_distance', supportsLiveTracking: true });
  const row = await p.seed('Row');
  const ex = (id: string) => id as ExerciseId;
  const set = (id: string) => id as SetId;
  const add = (seeds: ExerciseSeed[], clientIds: string[]): WorkoutOp => ({ name: 'addExercises', args: { clientIds, exerciseCatalogIds: seeds.map(seed => seed.exerciseCatalogId) }, seeds });
  const log = (clientId: string, sessionExerciseId: string, over: object = {}): WorkoutOp => ({ name: 'logSet', args: { clientId, metrics: bench, sessionExerciseId: ex(sessionExerciseId), warmup: false, ...over } });
  const ops: WorkoutOp[] = [
    add([press, run], ['e-press', 'e-run']),
    log('s1', 'e-press', { warmup: true }),
    log('s2', 'e-press'),
    { name: 'updateRestProcess', args: { mode: 'setDuration', durationSeconds: 150 } },
    { name: 'updateRestProcess', args: { mode: 'adjustBy', deltaSeconds: 15 } },
    { name: 'updateRestProcess', args: { mode: 'toggleRunning' } },
    { name: 'updateRestProcess', args: { mode: 'toggleRunning' } },
    log('s3', 'e-press'),
    { name: 'updateSet', args: { metrics: { ...bench, reps: 10 }, setLogId: set('s2'), warmup: false } },
    { name: 'deleteSet', args: { setLogId: set('s1') } },
    { name: 'endRest', args: {} },
    { name: 'selectExercise', args: { sessionExerciseId: ex('e-run') } },
    { name: 'startLiveCardio', args: { sessionExerciseId: ex('e-run') } },
    { name: 'adjustLiveCardioMetric', args: { delta: 1.5, key: 'distance' } },
    { name: 'pauseLiveCardio', args: {} },
    { name: 'resumeLiveCardio', args: {} },
    { name: 'finishLiveCardio', args: { clientId: 's4' } },
    { name: 'startLiveCardio', args: { sessionExerciseId: ex('e-run') } },
    { name: 'cancelLiveCardio', args: {} },
    add([row], ['e-row']),
    { name: 'reorderExercises', args: { orderedSessionExerciseIds: [ex('e-row'), ex('e-press'), ex('e-run')] } },
    log('s5', 'e-row', { afterSet: 'nextExercise' }),
    log('s6', 'e-press'),
    { name: 'deleteSet', args: { setLogId: set('s6') } },
    { name: 'updateSessionNotes', args: { notes: ' Felt strong ' } },
    { name: 'setSessionDuration', args: { durationSeconds: 1800 } },
    { name: 'setSessionTiming', args: { startedAt: NOW - 86_400_000 } },
    { name: 'removeExercise', args: { sessionExerciseId: ex('e-press') } },
    { name: 'finishSession', args: { durationSeconds: 1200 } },
  ];
  let local: LiveWorkout | null = null;
  for (const [index, op] of ops.entries()) {
    const at = NOW + index * 7_000 + 350;
    vi.setSystemTime(at + 90_000); // it reaches the backend later than it was made
    local = applyWorkoutOp(local, op, at);
    await p.send(op, index + 1, at);
    await p.send(op, index + 1, at); // and twice, as after a lost reply
    const { synced, workout } = await p.read();
    expect(synced).toEqual({ phone: index + 1 });
    expect(comparable(workout), `after ${op.name}`).toEqual(comparable(local));
  }
  expect(local).toBeNull();
  const session = await p.t.run(ctx => ctx.db.query('liveSessions').first());
  expect(session).toMatchObject({ status: 'ended', startedAt: NOW - 86_400_000, manualDurationSeconds: 1200, userNotes: 'Felt strong' });
});

test('a change refused by the backend does not count as applied, and the next one still does', async () => {
  const p = await phone();
  const press = await p.seed('Bench Press');
  await p.send({ name: 'addExercises', args: { clientIds: ['e'], exerciseCatalogIds: [press.exerciseCatalogId] }, seeds: [press] }, 1, NOW);
  await expect(p.send({ name: 'logSet', args: { clientId: 's', metrics: { load: 1 }, sessionExerciseId: 'e' as ExerciseId, warmup: false } }, 2, NOW)).rejects.toThrow();
  await p.send({ name: 'logSet', args: { clientId: 's', metrics: bench, sessionExerciseId: 'e' as ExerciseId, warmup: false } }, 3, NOW);
  const { synced, workout } = await p.read();
  expect(synced).toEqual({ phone: 3 });
  expect(workout!.sets.map(set => set.id)).toEqual(['s']);
});

test("another person's phone cannot reach a set by its phone id", async () => {
  const p = await phone();
  const press = await p.seed('Bench Press');
  await p.send({ name: 'addExercises', args: { clientIds: ['e'], exerciseCatalogIds: [press.exerciseCatalogId] }, seeds: [press] }, 1, NOW);
  await p.send({ name: 'logSet', args: { clientId: 's', metrics: bench, sessionExerciseId: 'e' as ExerciseId, warmup: false } }, 2, NOW);
  await p.t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 }));
  const other = p.t.withIdentity({ email: 'other@example.test', tokenIdentifier: 'test|other' });
  await other.mutation(api.liveSessions.addExercises, { exerciseCatalogIds: [press.exerciseCatalogId as Id<'exerciseCatalog'>] });
  await expect(other.mutation(api.liveSessions.deleteSet, { setLogId: 's' })).rejects.toThrow();
  await expect(other.mutation(api.liveSessions.logSet, { metrics: bench, sessionExerciseId: 'e', warmup: false })).rejects.toThrow();
});
