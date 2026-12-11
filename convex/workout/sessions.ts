import { ConvexError, v } from 'convex/values';
import { mutation, query } from '../_generated/server';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { requireViewerProfile } from '../profiles';
import { summarizeMetrics } from '../../domains/workout/recipes';
import { presentSession } from '../../domains/workout/session-presentation';
import { viewLiveWorkout } from '../../domains/workout/live-workout';
import { liveWorkoutFromRows } from './liveWorkout';
import {
  deleteSessionRows,
  getActiveSession,
  getOrCreateActiveSession,
  insertSessionExercise,
  refreshAfterHistoryChange,
  requireSessionExercise,
  resolveExerciseImageUrls,
  type SessionExerciseWithRecipe,
} from './rows';
import { insertLiveSessionSetActivity, normalizeSetMetrics } from './setLogging';
import { setMetricsValidator } from './validators';

export const getEndedTimeline = query({
  args: { sessionId: v.id('liveSessions') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.profileId !== profile._id || session.status !== 'ended') {
      return null;
    }

    const sessionExercises = (await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .collect()) as SessionExerciseWithRecipe[];
    const allLogs = await Promise.all(
      sessionExercises.map(sessionExercise =>
        ctx.db
          .query('activityLogs')
          .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', sessionExercise._id))
          .collect(),
      ),
    );
    const [catalogRows, plan] = await Promise.all([
      Promise.all(sessionExercises.map(exercise => ctx.db.get(exercise.exerciseCatalogId))),
      session.sourcePlannedSessionId ? ctx.db.get(session.sourcePlannedSessionId) : null,
    ]);
    const imageUrls = await resolveExerciseImageUrls(ctx, catalogRows);
    const { timeline } = viewLiveWorkout(liveWorkoutFromRows({
      catalog: new Map(catalogRows.flatMap(row => row ? [[row._id, row] as const] : [])),
      exercises: sessionExercises,
      imageUrls,
      logs: allLogs.flat(),
      session: { ...session, activeProcess: null, activeSessionExerciseId: undefined },
    }));
    const presentation = presentSession(sessionExercises.map((exercise, index) => ({
      exerciseName: exercise.exerciseName,
      setCount: allLogs[index].length,
      isCardio: catalogRows[index]?.isCardio ?? false,
      mainMuscleGroups: catalogRows[index]?.mainMuscleGroups ?? [],
    })), plan?.title);
    return {
      presentation,
      endedAt: session.endedAt ?? session.startedAt,
      exerciseCount: timeline.length,
      startedAt: session.startedAt,
      manualDurationSeconds: session.manualDurationSeconds,
      timeline: timeline.map(item => ({
        ...item,
        state: item.setCount > 0 ? 'logged' as const : 'idle' as const,
      })),
      userNotes: session.userNotes ?? '',
      userNotesUpdatedAt: session.userNotesUpdatedAt ?? null,
    };
  },
});

export const listEndedSummaries = query({
  args: {
    beforeStartedAt: v.optional(v.number()),
    sinceStartedAt: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 5, 12));
    const beforeStartedAt = args.beforeStartedAt ?? Date.now() + 1;
    const endedSessions = await ctx.db
      .query('liveSessions')
      .withIndex('by_profile_id_and_status_and_started_at', q => {
        const owned = q.eq('profileId', profile._id).eq('status', 'ended');
        return args.sinceStartedAt === undefined
          ? owned.lt('startedAt', beforeStartedAt)
          : owned.gte('startedAt', args.sinceStartedAt).lt('startedAt', beforeStartedAt);
      })
      .order('desc')
      .take(limit + 1);
    const pageSessions = endedSessions.slice(0, limit);
    const summaries = [];

    for (const endedSession of pageSessions) {
      const summary = await buildEndedSessionSummary(ctx, endedSession._id);
      if (summary.exerciseCount === 0) {
        continue;
      }
      summaries.push({
        ...summary,
        endedAt: endedSession.endedAt ?? endedSession.startedAt,
        sessionId: endedSession._id,
        startedAt: endedSession.startedAt,
        manualDurationSeconds: endedSession.manualDurationSeconds,
        userNotes: endedSession.userNotes ?? '',
        userNotesUpdatedAt: endedSession.userNotesUpdatedAt ?? null,
      });
    }

    return {
      nextBeforeStartedAt: endedSessions.length > limit ? pageSessions.at(-1)?.startedAt ?? null : null,
      summaries,
    };
  },
});

/** Removes an owned historical workout; coach messages remain a historical conversation. */
export const deleteEndedSession = mutation({
  args: { sessionId: v.id('liveSessions') },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const profile = await requireViewerProfile(ctx);
    const session = await ctx.db.get(sessionId);
    if (!session || session.profileId !== profile._id) throw new ConvexError('Session not found.');
    if (session.status !== 'ended') throw new ConvexError('Finish this session before deleting it.');
    await deleteSessionRows(ctx, session);
    if (session.sourcePlannedSessionId) {
      const plan = await ctx.db.get(session.sourcePlannedSessionId);
      if (plan?.profileId === profile._id && plan.liveSessionId === sessionId) {
        // A deleted workout must not reopen its plan or leave a link to a missing session.
        await ctx.db.patch(plan._id, { liveSessionId: undefined, status: 'dismissed', updatedAt: Date.now() });
      }
    }
    await refreshAfterHistoryChange(ctx, profile._id);
    return null;
  },
});

/** Starts a new workout with the exercises of a past one. */
export const repeatSession = mutation({
  args: { sessionId: v.id('liveSessions') },
  returns: v.object({ sessionId: v.id('liveSessions') }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const past = await ctx.db.get(args.sessionId);
    if (!past || past.profileId !== profile._id || past.status !== 'ended') throw new ConvexError('Session not found.');
    const now = Date.now();
    if (await getActiveSession(ctx, profile._id)) throw new ConvexError('Finish the workout in progress first.');
    const exercises = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', past._id))
      .take(200);
    const session = await getOrCreateActiveSession(ctx, profile._id, now);
    for (const [position, exercise] of exercises.entries()) {
      const id = await insertSessionExercise({
        addedAt: now, ctx, exerciseCatalogId: exercise.exerciseCatalogId, position, profileId: profile._id, sessionId: session._id,
      });
      if (position === 0) await ctx.db.patch(session._id, { activeSessionExerciseId: id });
    }
    return { sessionId: session._id };
  },
});

/** Adds a set that was done but not logged to a finished workout. */
export const addSetToEndedSession = mutation({
  args: {
    metrics: setMetricsValidator,
    sessionExerciseId: v.id('liveSessionExercises'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const exercise = await ctx.db.get(args.sessionExerciseId);
    const session = exercise ? await ctx.db.get(exercise.sessionId) : null;
    if (!session || session.profileId !== profile._id || session.status !== 'ended') throw new ConvexError('Session not found.');
    const sessionExercise = await requireSessionExercise(ctx, session, args.sessionExerciseId);
    const logs = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', sessionExercise._id))
      .take(200);
    await insertLiveSessionSetActivity(ctx, {
      loggedAt: logs.at(-1)?.loggedAt ?? session.endedAt ?? session.startedAt,
      metrics: normalizeSetMetrics(sessionExercise.recipeKey, args.metrics),
      profileId: profile._id,
      sessionExercise,
      sessionId: session._id,
      setNumber: logs.length + 1,
      warmup: false,
    });
    await refreshAfterHistoryChange(ctx, profile._id);
    return null;
  },
});

async function buildEndedSessionSummary(ctx: QueryCtx, sessionId: Id<'liveSessions'>) {
  const sessionExercises = (await ctx.db
    .query('liveSessionExercises')
    .withIndex('by_session_id_and_position', q => q.eq('sessionId', sessionId))
    .collect()) as Doc<'liveSessionExercises'>[];

  const [allLogs, catalogRows] = await Promise.all([
    Promise.all(
      sessionExercises.map(sessionExercise =>
        ctx.db
          .query('activityLogs')
          .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', sessionExercise._id))
          .collect(),
      ),
    ),
    Promise.all(sessionExercises.map(sessionExercise => ctx.db.get(sessionExercise.exerciseCatalogId))),
  ]);

  const exercises = sessionExercises.map((sessionExercise, index) => {
    const logs = allLogs[index];
    const lastLog = logs.at(-1);
    return {
      exerciseName: sessionExercise.exerciseName,
      lastLoggedSummary: lastLog ? summarizeMetrics(lastLog.recipeKey, lastLog.metrics) : null,
      setCount: logs.length,
    };
  });

  const session = await ctx.db.get(sessionId);
  const plan = session?.sourcePlannedSessionId ? await ctx.db.get(session.sourcePlannedSessionId) : null;
  const presentation = presentSession(exercises.map((exercise, index) => ({
    ...exercise,
    isCardio: catalogRows[index]?.isCardio ?? false,
    mainMuscleGroups: catalogRows[index]?.mainMuscleGroups ?? [],
  })), plan?.title);
  return { exerciseCount: exercises.length, exercises, presentation };
}
