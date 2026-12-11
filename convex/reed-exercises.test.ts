/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { OwnExercise } from '../domains/workout/own-exercises';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const laps: OwnExercise = { exerciseId: 'own-reed-1', how: 'One full round of the park.', kind: 'count', muscle: null, name: 'Cable park laps', unit: 'laps' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 12));
});

async function someone() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|me', email: 'me@example.test', timeZone: 'Europe/Rome', updatedAt: 1 }));
  const viewer = t.withIdentity({ email: 'me@example.test', tokenIdentifier: 'test|me' });
  const threadId = await t.run(ctx => ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 }));
  /** Reed answering them, with what he made and proposed. */
  const reply = async (effects: Record<string, unknown>) => {
    const now = Date.now();
    const userMessageId = await t.run(ctx => ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'Cinque giri al cable park', status: 'sent', createdAt: now - 2 }));
    const assistantMessageId = await t.run(ctx => ctx.db.insert('reedMessages', { profileId, threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 1, createdAt: now - 1 }));
    const saved = await t.mutation(internal.reed.completeAssistantMessage, { threadId, userMessageId, assistantMessageId, attempt: 1, content: 'Done.', completedAt: now, effects: { notes: [], retire: [], jobs: [], ...effects } });
    const message = await t.run(ctx => ctx.db.get(assistantMessageId));
    vi.setSystemTime(Date.now() + 1000);
    return { saved, widget: message?.widget as { actionId?: Id<'reedSessionActions'>; plannedSessionId?: Id<'plannedSessions'> } | undefined };
  };
  return { profileId, reply, t, viewer };
}

const fiveLaps = { exerciseId: laps.exerciseId, sets: 1, restSeconds: 60, targets: [{ laps: 5 }], note: 'Easy, both feet' };

test('Reed makes an exercise and plans it in one reply; it is done, logged and counted like any other', async () => {
  const { reply, t, viewer } = await someone();
  const { saved, widget } = await reply({ exercises: [laps], plan: { title: 'Cable park', exercises: [fiveLaps] } });
  expect(saved.proposalError).toBeNull();
  const plannedSessionId = widget!.plannedSessionId!;
  expect(await viewer.query(api.plannedSessions.getPlannedSession, { plannedSessionId })).toMatchObject({
    availability: 'available',
    exercises: [{ exerciseName: 'Cable park laps', note: 'Easy, both feet', targets: [{ metrics: { laps: 5 } }] }],
  });
  expect((await viewer.query(api.exerciseCatalog.getPickerState, {})).own).toMatchObject([{ countUnit: 'laps', instructions: 'One full round of the park.', name: 'Cable park laps' }]);

  await viewer.mutation(api.plannedSessions.startPlannedSession, { plannedSessionId, expectedRevision: 1 });
  const { workout } = await viewer.query(api.liveSessions.getCurrent, {});
  expect(workout).toMatchObject({ exercises: [{ countUnit: 'laps', exerciseName: 'Cable park laps', note: 'Easy, both feet' }] });
  const [entry] = await t.run(ctx => ctx.db.query('liveSessionExercises').take(1));
  await viewer.mutation(api.liveSessions.logSet, { metrics: { laps: 6, rpe: 7 }, sessionExerciseId: entry._id, warmup: false });
  await expect(viewer.mutation(api.liveSessions.logSet, { metrics: { reps: 6, rpe: 7 }, sessionExerciseId: entry._id, warmup: false })).rejects.toThrow();
  expect(await t.run(ctx => ctx.db.query('activityLogs').take(2))).toMatchObject([{ metrics: { laps: 6, rpe: 7 }, recipeKey: 'count' }]);
});

test('Reed sees what it logs and how it went, starts from last time, and cannot make it twice', async () => {
  const { profileId, reply, t, viewer } = await someone();
  await reply({ exercises: [laps], plan: { title: 'Cable park', exercises: [fiveLaps] } });
  await viewer.mutation(api.liveSessions.addExercises, { clientIds: ['e'], exerciseCatalogIds: [laps.exerciseId] });
  await viewer.mutation(api.liveSessions.logSet, { metrics: { laps: 6, rpe: 7 }, sessionExerciseId: 'e', warmup: false });

  const options = await t.query(internal.plannedSessions.loadPlanningContext, { profileId });
  expect(options).toMatchObject({
    exercises: [{ exerciseId: 'own-reed-1', name: 'Cable park laps', logs: 'laps, rpe (1-10)', last: '2026-11-20: 6 laps · RPE 7', theirOwn: true, how: laps.how }],
    plans: [{ title: 'Cable park', exercises: [{ name: 'Cable park laps', sets: 1, targets: [{ laps: 5 }], note: 'Easy, both feet' }] }],
  });
  const again = await reply({ plan: { title: 'Again', exercises: [{ exerciseId: laps.exerciseId, sets: 2, restSeconds: 60 }] } });
  expect((await viewer.query(api.plannedSessions.getPlannedSession, { plannedSessionId: again.widget!.plannedSessionId! }))?.exercises[0].targets.map(({ metrics }) => metrics.laps)).toEqual([6, 6]);

  const check = (exercise: OwnExercise) => t.query(internal.reedExercises.checkExercise, { profileId, exercise });
  expect(await check({ ...laps, exerciseId: 'own-reed-2', name: 'cable park laps' })).toMatchObject({ ok: false, error: expect.stringContaining('own-reed-1') });
  expect(await check({ ...laps, unit: 'minutes' })).toMatchObject({ ok: false, error: expect.stringContaining('cannot change') });
  expect(await check({ ...laps, how: 'Switch feet each round.' })).toEqual({ ok: true, summary: 'Cable park laps, logged as laps, rpe (1-10)' });
  expect(await check({ ...laps, exerciseId: 'own-reed-3', name: 'Clean jumps', unit: undefined })).toMatchObject({ ok: false, error: expect.stringContaining('counted') });
});

test('mid-workout, an exercise Reed made joins the workout when they tap, and opens if nothing is open', async () => {
  const { profileId, reply, t, viewer } = await someone();
  const bench = await t.run(ctx => ctx.db.insert('liveSessions', { activeProcess: null, profileId, startedAt: Date.now(), status: 'active' }));
  const { saved, widget } = await reply({ exercises: [{ ...laps, kind: 'countTime', unit: 'clean landings' }], workoutChange: { operation: 'add', exerciseId: laps.exerciseId, sets: 3, restSeconds: 90, targets: [{ 'clean landings': 4 }], rationale: 'You asked.' } });
  expect(saved.proposalError).toBeNull();
  const actionId = widget!.actionId!;
  expect(await viewer.query(api.reedSessionActions.getSessionAction, { actionId })).toMatchObject({ canConfirm: true, operation: 'add', previousExerciseName: null, replacementExerciseName: 'Cable park laps' });
  expect((await viewer.query(api.liveSessions.getCurrent, {})).workout?.exercises).toEqual([]);

  const { sessionExerciseId } = await viewer.mutation(api.reedSessionActions.confirmSessionAction, { actionId });
  const row = await t.run(ctx => ctx.db.get(sessionExerciseId!));
  expect(row).toMatchObject({ countUnit: 'clean landings', sessionId: bench, targetDefaults: Array(3).fill({ restSeconds: 90 }).map(target => expect.objectContaining(target)) });
  expect(await t.run(ctx => ctx.db.get(bench))).toMatchObject({ activeSessionExerciseId: sessionExerciseId });
  await viewer.mutation(api.liveSessions.logSet, { metrics: { 'clean landings': 4, rpe: 6, time: 300 }, sessionExerciseId: sessionExerciseId!, warmup: false });
});

test('an exercise that cannot be saved takes the plan with it, and the reply says so', async () => {
  const { reply, t } = await someone();
  const { saved, widget } = await reply({ exercises: [{ ...laps, unit: undefined }], plan: { title: 'Cable park', exercises: [fiveLaps] } });
  expect(saved.proposalError).not.toBeNull();
  expect(widget).toBeUndefined();
  expect(await t.run(ctx => ctx.db.query('plannedSessions').take(1))).toEqual([]);
});
