/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-11-06T15:00:00Z');

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function owner() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|owner', email: 'owner@example.test', timeZone: 'UTC', updatedAt: 1,
  }));
  return { profileId, t, viewer: t.withIdentity({ email: 'owner@example.test', tokenIdentifier: 'test|owner' }) };
}

test('finishing keeps a running cardio set and completes the plan instead of putting it back', async () => {
  const { profileId, t, viewer } = await owner();
  const ids = await t.run(async ctx => {
    const threadId = await ctx.db.insert('reedThreads', { createdAt: 1, profileId, status: 'active', updatedAt: 1 });
    const sourceMessageId = await ctx.db.insert('reedMessages', {
      content: 'Run', createdAt: 1, profileId, role: 'assistant', source: 'typed', status: 'sent', threadId,
    });
    const exerciseCatalogId = await ctx.db.insert('exerciseCatalog', {
      aliases: [], canonicalFamily: 'run', contextTags: [], equipment: [], exerciseClass: 'cardio', exerciseId: 'run',
      isCardio: true, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [], mainMuscleGroups: ['legs'],
      movementPatterns: [], name: 'Run', rawMetricRecipe: '', recipeKey: 'cardio_live_duration_distance',
      searchText: 'run', secondaryMuscleGroups: [], skillTags: [], supportsLiveTracking: true, updatedAt: 1, usesBodyweight: false,
    });
    const sessionId = await ctx.db.insert('liveSessions', {
      activeProcess: null, profileId, startedAt: NOW - 120_000, status: 'active',
    });
    const exerciseId = await ctx.db.insert('liveSessionExercises', {
      addedAt: NOW - 120_000, exerciseCatalogId, exerciseClass: 'cardio', exerciseName: 'Run', position: 0,
      profileId, recipeKey: 'cardio_live_duration_distance', sessionId,
    });
    await ctx.db.patch(sessionId, {
      activeProcess: {
        elapsedSeconds: 90, isRunning: false, kind: 'live_cardio', lastResumedAt: null,
        recipeKey: 'cardio_live_duration_distance', sessionExerciseId: exerciseId, startedAt: NOW - 90_000,
        trackedMetrics: { distance: 1.2, duration: 0 },
      },
      activeSessionExerciseId: exerciseId,
    });
    const planId = await ctx.db.insert('plannedSessions', {
      createdAt: 1, creator: 'reed', exercises: [], liveSessionId: sessionId, profileId, revision: 1,
      sourceMessageId, status: 'started', title: 'Run', updatedAt: 1,
    });
    await ctx.db.patch(sessionId, { sourcePlannedSessionId: planId });
    return { planId, sessionId };
  });

  const result = await viewer.mutation(api.liveSessions.finishSession, {});
  const { logs, plan, session } = await t.run(async ctx => ({
    logs: await ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', ids.sessionId)).collect(),
    plan: await ctx.db.get(ids.planId),
    session: await ctx.db.get(ids.sessionId),
  }));

  expect(result!.deletedEmptySession).toBe(false);
  expect(session?.status).toBe('ended');
  expect(session?.activeProcess).toBeNull();
  expect(logs).toHaveLength(1);
  expect(logs[0]?.metrics).toMatchObject({ distance: 1.2, duration: 90 });
  expect(plan?.status).toBe('completed');
  expect(plan?.liveSessionId).toBe(ids.sessionId);
});

test('a live clock longer than the set limit still finishes, with the duration capped', async () => {
  const { profileId, t, viewer } = await owner();
  const sessionId = await t.run(async ctx => {
    const exerciseCatalogId = await ctx.db.insert('exerciseCatalog', {
      aliases: [], canonicalFamily: 'run', contextTags: [], equipment: [], exerciseClass: 'cardio', exerciseId: 'long-run',
      isCardio: true, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [], mainMuscleGroups: ['legs'],
      movementPatterns: [], name: 'Run', rawMetricRecipe: '', recipeKey: 'cardio_live_duration_distance',
      searchText: 'run', secondaryMuscleGroups: [], skillTags: [], supportsLiveTracking: true, updatedAt: 1, usesBodyweight: false,
    });
    const sessionId = await ctx.db.insert('liveSessions', {
      activeProcess: null, profileId, startedAt: NOW - 100_000_000, status: 'active',
    });
    const exerciseId = await ctx.db.insert('liveSessionExercises', {
      addedAt: NOW, exerciseCatalogId, exerciseClass: 'cardio', exerciseName: 'Run', position: 0,
      profileId, recipeKey: 'cardio_live_duration_distance', sessionId,
    });
    await ctx.db.patch(sessionId, {
      activeProcess: {
        elapsedSeconds: 100_000, isRunning: false, kind: 'live_cardio', lastResumedAt: null,
        recipeKey: 'cardio_live_duration_distance', sessionExerciseId: exerciseId, startedAt: NOW - 100_000_000,
        trackedMetrics: { distance: 10, duration: 0 },
      },
    });
    return sessionId;
  });

  await viewer.mutation(api.liveSessions.finishSession, {});
  const log = await t.run(ctx => ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', sessionId)).first());
  expect(log?.metrics.duration).toBe(86_400);
  expect((await t.run(ctx => ctx.db.get(sessionId)))?.status).toBe('ended');
});

test('finishing during rest keeps the logged set and does not invent another', async () => {
  const { profileId, t, viewer } = await owner();
  const sessionId = await t.run(async ctx => {
    const exerciseCatalogId = await ctx.db.insert('exerciseCatalog', {
      aliases: [], canonicalFamily: 'bench_press', contextTags: [], equipment: ['barbell'], exerciseClass: 'strength',
      exerciseId: 'bench', isCardio: false, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [],
      mainMuscleGroups: ['chest'], movementPatterns: [], name: 'Bench press', rawMetricRecipe: '', recipeKey: 'standard_load',
      searchText: 'bench', secondaryMuscleGroups: [], skillTags: [], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false,
    });
    const sessionId = await ctx.db.insert('liveSessions', { activeProcess: null, profileId, startedAt: NOW - 60_000, status: 'active' });
    const exerciseId = await ctx.db.insert('liveSessionExercises', {
      addedAt: NOW, exerciseCatalogId, exerciseClass: 'strength', exerciseName: 'Bench press', position: 0,
      profileId, recipeKey: 'standard_load', sessionId,
    });
    await ctx.db.insert('activityLogs', {
      exerciseCatalogId, loggedAt: NOW - 30_000, metrics: { load: 60, reps: 5, rpe: 8 }, profileId,
      recipeKey: 'standard_load', sessionExerciseId: exerciseId, sessionId, setNumber: 1, source: 'live_session', warmup: false,
    });
    await ctx.db.patch(sessionId, {
      activeProcess: {
        durationSeconds: 90, isRunning: true, kind: 'rest', nextSetNumber: 2, remainingSeconds: 40,
        sessionExerciseId: exerciseId, startedAt: NOW - 10_000,
      },
    });
    return sessionId;
  });

  await viewer.mutation(api.liveSessions.finishSession, {});
  const logs = await t.run(ctx => ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', sessionId)).collect());
  expect(logs).toHaveLength(1);
  expect((await t.run(ctx => ctx.db.get(sessionId)))?.activeProcess).toBeNull();
});
