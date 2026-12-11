import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import { requireViewerProfile } from '../profiles';
import { closeChapterForSession } from '../reedChapters';
import { saveSessionWhisper } from '../reedSessionWhispers';
import { recordUserAction } from '../speakingGate';
import { getRecipeDefinition } from '../../domains/workout/recipes';
import { loggedWorkSeconds, validateManualWorkoutDuration } from '../../domains/workout/session-duration';
import {
  adjustLiveCardio,
  changeRest,
  liveCardioSet,
  pauseLiveCardio as pauseCardio,
  restAfterDeletingSet,
  restSecondsAfter,
  resumeLiveCardio as resumeCardio,
  startLiveCardio as startCardio,
  startRest,
  type RestChange,
} from '../../domains/workout/workout-process';
import { readLiveWorkout } from './liveWorkout';
import {
  discardActiveSession,
  getActiveSession,
  getOrCreateActiveSession,
  insertSessionExercise,
  refreshAfterHistoryChange,
  requireActiveSession,
  requireSessionExercise,
  requireSessionSet,
  type ActiveSession,
  type SessionExerciseWithRecipe,
} from './rows';
import { findOwnExercise } from './ownExercises';
import { moveSessionEvidence } from './sessionTiming';
import {
  deleteLiveSessionSetActivity,
  insertLiveSessionSetActivity,
  normalizeSetMetrics,
  normalizeSetOutcomeDetails,
  patchLiveSessionSetActivity,
} from './setLogging';
import { patchSessionStructure } from './structure';
import { applyWorkoutChange, readSynced, syncValidator } from './sync';
import { setMetricsValidator, setOutcomeDetailsValidator } from './validators';

/**
 * The workout in progress: one query, and the changes a phone makes to it. Exercises and sets are
 * named by their row id or by the id the phone gave them, since a phone without signal knows only
 * its own. `domains/workout/live-workout-ops.ts` makes the same changes on the phone; keep the two
 * together (`workout-sync.test.ts` compares them).
 */
const SESSION_NOTES_MAX_LENGTH = 2000;
const sync = v.optional(syncValidator);

/** The running workout, and how far each phone's changes have reached. */
export const getCurrent = query({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    const [session, synced] = await Promise.all([getActiveSession(ctx, profile._id), readSynced(ctx, profile._id)]);
    return { synced, workout: session ? await readLiveWorkout(ctx, session) : null };
  },
});

export const addExercises = mutation({
  args: { clientIds: v.optional(v.array(v.string())), exerciseCatalogIds: v.array(v.string()), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    if (args.exerciseCatalogIds.length === 0) return { sessionExerciseIds: [] as Id<'liveSessionExercises'>[] };
    const session = await getOrCreateActiveSession(ctx, profile._id, at);
    const existingEntries = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .collect();
    const sessionExerciseIds: Id<'liveSessionExercises'>[] = [];
    for (const [index, ref] of args.exerciseCatalogIds.entries()) {
      // An exercise the phone made may have been added before the phone knew its row.
      const exerciseCatalogId = ctx.db.normalizeId('exerciseCatalog', ref) ?? (await findOwnExercise(ctx, profile._id, ref))?._id;
      if (!exerciseCatalogId) throw new ConvexError('That exercise does not exist.');
      sessionExerciseIds.push(await insertSessionExercise({
        addedAt: at,
        clientId: args.clientIds?.[index],
        ctx,
        exerciseCatalogId,
        position: existingEntries.length + index,
        profileId: profile._id,
        sessionId: session._id,
      }));
    }
    await openAddedExercise(ctx, session, existingEntries, sessionExerciseIds[0]);
    return { sessionExerciseIds };
  }),
});

/** A new exercise is next when nothing is open, or when the one that is open is the last and already has sets. */
async function openAddedExercise(
  ctx: MutationCtx,
  session: ActiveSession,
  earlier: Doc<'liveSessionExercises'>[],
  addedId: Id<'liveSessionExercises'>,
) {
  const openId = session.activeSessionExerciseId;
  if (openId) {
    if (session.activeProcess || earlier.at(-1)?._id !== openId) return;
    const logged = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', openId))
      .first();
    if (!logged) return;
  }
  await patchSessionStructure(ctx, session, { activeSessionExerciseId: addedId });
}

export const removeExercise = mutation({
  args: { sessionExerciseId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    const removed = await requireSessionExercise(ctx, session, args.sessionExerciseId);
    const entries = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .collect();
    const remaining = entries.filter(entry => entry._id !== removed._id);
    const logs = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', removed._id))
      .collect();
    for (const log of logs) await ctx.db.delete(log._id);
    await ctx.db.delete(removed._id);
    for (const entry of remaining) {
      if (entry.position > removed.position) await ctx.db.patch(entry._id, { position: entry.position - 1 });
    }

    const keepsActive = session.activeSessionExerciseId !== removed._id
      && remaining.some(entry => entry._id === session.activeSessionExerciseId);
    const next = remaining.find(entry => entry.position >= removed.position) ?? remaining.at(-1);
    await patchSessionStructure(ctx, session, {
      activeProcess: session.activeProcess?.sessionExerciseId === removed._id ? null : session.activeProcess,
      activeSessionExerciseId: keepsActive ? session.activeSessionExerciseId : next?._id,
    });
    return { removedSessionExerciseId: removed._id };
  }),
});

export const reorderExercises = mutation({
  args: { orderedSessionExerciseIds: v.array(v.string()), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    const entries = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .collect();
    const byRef = new Map(entries.flatMap(entry => [[entry._id as string, entry] as const, ...(entry.clientId ? [[entry.clientId, entry] as const] : [])]));
    const ordered = args.orderedSessionExerciseIds.map(ref => {
      const entry = byRef.get(ref);
      if (!entry) throw new ConvexError('The timeline reorder payload references an unknown exercise.');
      return entry;
    });
    if (ordered.length !== entries.length || new Set(ordered).size !== entries.length) {
      throw new ConvexError('The timeline reorder payload is out of date.');
    }
    const moved = ordered.flatMap((entry, position) => entry.position === position ? [] : [{ entry, position }]);
    for (const { entry, position } of moved) await ctx.db.patch(entry._id, { position });
    if (moved.length > 0) await patchSessionStructure(ctx, session, {});
    return null;
  }),
});

export const selectExercise = mutation({
  args: { sessionExerciseId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    const sessionExercise = await requireSessionExercise(ctx, session, args.sessionExerciseId);
    if (session.activeProcess?.kind === 'live_cardio' && session.activeProcess.sessionExerciseId !== sessionExercise._id) {
      // Live cardio owns the active exercise while running/paused so the
      // runtime card cannot be detached from its tracked exercise.
      throw new ConvexError('Finish live cardio before switching to another exercise.');
    }
    await patchSessionStructure(ctx, session, { activeSessionExerciseId: sessionExercise._id });
    return null;
  }),
});

export const logSet = mutation({
  args: {
    afterSet: v.optional(v.union(v.literal('rest'), v.literal('nextExercise'))),
    clientId: v.optional(v.string()),
    metrics: setMetricsValidator,
    setOutcomeDetails: v.optional(setOutcomeDetailsValidator),
    sessionExerciseId: v.string(),
    sync,
    warmup: v.boolean(),
  },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    if (session.activeProcess?.kind === 'live_cardio') {
      throw new ConvexError('Finish live cardio before logging another set.');
    }

    const sessionExercise = await requireSessionExercise(ctx, session, args.sessionExerciseId);
    const metrics = normalizeSetMetrics(sessionExercise.recipeKey, args.metrics);
    const setOutcomeDetails = normalizeSetOutcomeDetails(sessionExercise, args.setOutcomeDetails);
    const existingLogs = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', sessionExercise._id))
      .collect();
    const setNumber = existingLogs.length + 1;
    const nextExercise = args.afterSet === 'nextExercise'
      ? await ctx.db.query('liveSessionExercises')
        .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id).gt('position', sessionExercise.position))
        .first()
      : null;
    if (nextExercise && nextExercise.profileId !== profile._id) {
      throw new ConvexError('That exercise is not part of the current session.');
    }
    const rests = args.afterSet !== 'nextExercise' && getRecipeDefinition(sessionExercise.recipeKey).processKind === 'rest_after_log';
    const restSeconds = restSecondsAfter(sessionExercise, existingLogs);

    await patchAssistanceSetupFromMetrics(ctx, sessionExercise, metrics);
    const setLogId = await insertLiveSessionSetActivity(ctx, {
      clientId: args.clientId,
      loggedAt: at,
      metrics,
      profileId: profile._id,
      restSeconds: rests ? restSeconds : undefined,
      sessionExercise,
      setOutcomeDetails,
      sessionId: session._id,
      setNumber,
      warmup: args.warmup,
    });
    const committedLog = await ctx.db.get(setLogId);
    if (committedLog) await saveSessionWhisper(ctx, committedLog, sessionExercise, session, existingLogs);

    await patchSessionStructure(ctx, session, {
      activeProcess: rests
        ? startRest({ at, nextSetNumber: setNumber + 1, seconds: restSeconds, sessionExerciseId: sessionExercise._id })
        : null,
      activeSessionExerciseId: nextExercise?._id ?? sessionExercise._id,
    });
    return { loggedAt: at, nextSessionExerciseId: nextExercise?._id ?? null, nextSetNumber: setNumber + 1, setLogId };
  }),
});

/** Corrects a set of the running workout or a finished one. */
export const updateSet = mutation({
  args: {
    metrics: setMetricsValidator,
    setLogId: v.string(),
    setOutcomeDetails: v.optional(setOutcomeDetailsValidator),
    sync,
    warmup: v.boolean(),
  },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const { session, sessionExercise, setLog } = await requireSessionSet(ctx, profile._id, args.setLogId);
    if (session.activeProcess?.kind === 'live_cardio') {
      throw new ConvexError('Finish live cardio before editing sets.');
    }
    const metrics = normalizeSetMetrics(sessionExercise.recipeKey, args.metrics);
    const setOutcomeDetails = normalizeSetOutcomeDetails(sessionExercise, args.setOutcomeDetails);
    await patchAssistanceSetupFromMetrics(ctx, sessionExercise, metrics);
    await patchLiveSessionSetActivity(ctx, {
      // A correction changes what was done, not when it was done.
      loggedAt: setLog.loggedAt,
      metrics,
      profileId: profile._id,
      sessionExercise,
      setLogId: setLog._id,
      setOutcomeDetails,
      warmup: args.warmup,
    });
    if (session.status === 'active') await patchSessionStructure(ctx, session, { activeSessionExerciseId: sessionExercise._id });
    else await refreshAfterHistoryChange(ctx, profile._id);
    return null;
  }),
});

/** Deletes a set of the running workout or a finished one. */
export const deleteSet = mutation({
  args: { setLogId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const { session, sessionExercise, setLog } = await requireSessionSet(ctx, profile._id, args.setLogId);
    if (session.activeProcess?.kind === 'live_cardio') {
      throw new ConvexError('Finish live cardio before deleting sets.');
    }
    const { deletedSetNumber } = await deleteLiveSessionSetActivity(ctx, { ...setLog, sessionExerciseId: sessionExercise._id });
    if (session.status === 'ended') {
      await refreshAfterHistoryChange(ctx, profile._id);
      return null;
    }
    const rest = session.activeProcess?.kind === 'rest' && session.activeProcess.sessionExerciseId === sessionExercise._id
      ? session.activeProcess
      : null;
    await patchSessionStructure(ctx, session, {
      activeSessionExerciseId: sessionExercise._id,
      ...(rest ? { activeProcess: restAfterDeletingSet(rest, deletedSetNumber) } : {}),
    });
    return null;
  }),
});

/** Ends the rest and stays on its exercise; the client decides which page to show. */
export const endRest = mutation({
  args: { sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    requireRest(session);
    await patchSessionStructure(ctx, session, { activeProcess: null });
    return null;
  }),
});

export const updateRestProcess = mutation({
  args: {
    deltaSeconds: v.optional(v.number()),
    durationSeconds: v.optional(v.number()),
    mode: v.union(v.literal('toggleRunning'), v.literal('adjustBy'), v.literal('setDuration')),
    sync,
  },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    const rest = requireRest(session);
    const change = readRestChange(args);
    const changed = changeRest(rest, change, at);
    if (change.mode === 'setDuration' && rest.nextSetNumber > 1) {
      // Remembered on the set it follows, for the next one.
      const setLog = await ctx.db
        .query('activityLogs')
        .withIndex('by_session_exercise_id_and_set_number', q =>
          q.eq('sessionExerciseId', rest.sessionExerciseId).eq('setNumber', rest.nextSetNumber - 1))
        .unique();
      if (setLog) await ctx.db.patch(setLog._id, { restSeconds: changed.durationSeconds });
    }
    await patchSessionStructure(ctx, session, { activeProcess: changed });
    return null;
  }),
});

function readRestChange(args: { deltaSeconds?: number; durationSeconds?: number; mode: RestChange['mode'] }): RestChange {
  if (args.mode === 'toggleRunning') return { mode: 'toggleRunning' };
  if (args.mode === 'adjustBy') {
    if (args.deltaSeconds === undefined) throw new ConvexError('deltaSeconds is required for rest adjustments.');
    return { mode: 'adjustBy', deltaSeconds: args.deltaSeconds };
  }
  if (args.durationSeconds === undefined) throw new ConvexError('durationSeconds is required when setting a rest preset.');
  return { mode: 'setDuration', durationSeconds: args.durationSeconds };
}

export const startLiveCardio = mutation({
  args: { sessionExerciseId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    if (session.activeProcess?.kind === 'live_cardio') {
      throw new ConvexError('Finish live cardio before starting another live tracker.');
    }
    const sessionExercise = await requireSessionExercise(ctx, session, args.sessionExerciseId);
    const started = startCardio(sessionExercise, sessionExercise._id, at);
    if (!started) throw new ConvexError('This exercise does not support live cardio tracking.');
    await patchSessionStructure(ctx, session, { activeProcess: started, activeSessionExerciseId: sessionExercise._id });
    return null;
  }),
});

export const pauseLiveCardio = mutation({
  args: { sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    await patchSessionStructure(ctx, session, { activeProcess: pauseCardio(requireCardio(session), at) });
    return null;
  }),
});

export const resumeLiveCardio = mutation({
  args: { sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    await patchSessionStructure(ctx, session, { activeProcess: resumeCardio(requireCardio(session), at) });
    return null;
  }),
});

export const adjustLiveCardioMetric = mutation({
  args: { delta: v.number(), key: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    const adjusted = adjustLiveCardio(requireCardio(session), args.key, args.delta);
    if (!adjusted) throw new ConvexError('That metric is not adjustable in live tracking mode.');
    await patchSessionStructure(ctx, session, { activeProcess: adjusted });
    return null;
  }),
});

/** Stops a tracker started by mistake, without recording it. */
export const cancelLiveCardio = mutation({
  args: { sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireActiveSession(ctx, profile._id);
    requireCardio(session);
    await patchSessionStructure(ctx, session, { activeProcess: null });
    return null;
  }),
});

export const finishLiveCardio = mutation({
  args: { clientId: v.optional(v.string()), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireActiveSession(ctx, profile._id);
    requireCardio(session);
    await recordRunningLiveCardio(ctx, session, at, args.clientId);
    return null;
  }),
});

/** Saves a running tracker as one set and stops it. */
async function recordRunningLiveCardio(ctx: MutationCtx, session: ActiveSession, at: number, clientId?: string) {
  if (session.activeProcess?.kind !== 'live_cardio') return;
  const sessionExercise = await requireSessionExercise(ctx, session, session.activeProcess.sessionExerciseId);
  const existingLogs = await ctx.db
    .query('activityLogs')
    .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', sessionExercise._id))
    .collect();
  await insertLiveSessionSetActivity(ctx, {
    clientId,
    loggedAt: at,
    metrics: liveCardioSet(session.activeProcess, sessionExercise.recipeKey, at),
    profileId: session.profileId,
    sessionExercise,
    sessionId: session._id,
    setNumber: existingLogs.length + 1,
    warmup: false,
  });
  await patchSessionStructure(ctx, session, { activeProcess: null, activeSessionExerciseId: sessionExercise._id });
}

/** Notes on the running workout, or on the one named. */
export const updateSessionNotes = mutation({
  args: { notes: v.string(), sessionId: v.optional(v.id('liveSessions')), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    const session = await requireSession(ctx, profile._id, args.sessionId);
    const notes = args.notes.trim();
    if (notes.length > SESSION_NOTES_MAX_LENGTH) {
      throw new ConvexError(`Session notes must be ${SESSION_NOTES_MAX_LENGTH} characters or fewer.`);
    }
    await ctx.db.patch(session._id, {
      userNotes: notes || undefined,
      userNotesUpdatedAt: notes ? at : undefined,
    });
    await ctx.scheduler.runAfter(0, internal.reedJourney.rebuildLatest, {
      profileId: profile._id,
      trigger: 'session_notes_updated',
    });
    return null;
  }),
});

/** How long the running workout took, or the one named; null goes back to the clock. */
export const setSessionDuration = mutation({
  args: { durationSeconds: v.union(v.number(), v.null()), sessionId: v.optional(v.id('liveSessions')), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireSession(ctx, profile._id, args.sessionId);
    await ctx.db.patch(session._id, { manualDurationSeconds: readDuration(args.durationSeconds) });
    return null;
  }),
});

/** When the running workout started, or the one named. */
export const setSessionTiming = mutation({
  args: {
    durationSeconds: v.optional(v.union(v.number(), v.null())),
    sessionId: v.optional(v.id('liveSessions')),
    startedAt: v.number(),
    sync,
  },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const session = await requireSession(ctx, profile._id, args.sessionId);
    if (!Number.isSafeInteger(args.startedAt) || args.startedAt < 0 || args.startedAt > Date.now()) throw new ConvexError('Choose a workout date and time in the past.');
    const duration = args.durationSeconds === undefined ? session.manualDurationSeconds : readDuration(args.durationSeconds);
    if (session.status === 'active') {
      // The capture clock keeps running today. Apply the selected record date on finish.
      await ctx.db.patch(session._id, { recordedStartedAt: args.startedAt === session.startedAt ? undefined : args.startedAt, manualDurationSeconds: duration });
    } else {
      const delta = args.startedAt - session.startedAt;
      await moveSessionEvidence(ctx, session, delta);
      await ctx.db.patch(session._id, { startedAt: args.startedAt, endedAt: (session.endedAt ?? session.startedAt) + delta, manualDurationSeconds: duration });
      await refreshAfterHistoryChange(ctx, profile._id);
    }
    return null;
  }),
});

function readDuration(seconds: number | null) {
  try { return validateManualWorkoutDuration(seconds) ?? undefined; }
  catch { throw new ConvexError('Enter a duration between one second and 24 hours.'); }
}

export const finishSession = mutation({
  args: { durationSeconds: v.optional(v.number()), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async (profile, at) => {
    let session = await requireActiveSession(ctx, profile._id);
    // A running tracker is performed work. Settle it before the empty check, or a plan with only a run is deleted.
    await recordRunningLiveCardio(ctx, session, at);
    if (args.durationSeconds !== undefined) {
      await ctx.db.patch(session._id, { manualDurationSeconds: readDuration(args.durationSeconds) });
      session = await requireActiveSession(ctx, profile._id);
    }
    const firstExercise = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .first();
    const firstPerformedLog = session.sourcePlannedSessionId
      ? await ctx.db.query('activityLogs')
        .withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).first()
      : null;
    if (!firstExercise || (session.sourcePlannedSessionId && !firstPerformedLog)) {
      await discardActiveSession(ctx, profile._id, session);
      return { deletedEmptySession: true };
    }

    const now = Date.now();
    const delta = session.recordedStartedAt === undefined ? 0 : session.recordedStartedAt - session.startedAt;
    await moveSessionEvidence(ctx, session, delta);
    const logs = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id))
      .take(2000);
    const workSeconds = loggedWorkSeconds(logs);
    const outlastsClock = session.manualDurationSeconds === undefined && workSeconds * 1000 > at - session.startedAt;
    await closeChapterForSession(ctx, profile._id, session._id, now, 'session_ended');
    await patchSessionStructure(ctx, session, {
      activeProcess: null,
      endedAt: at + delta,
      // An hour of tennis logged in a minute is still an hour of training.
      ...(outlastsClock ? { manualDurationSeconds: workSeconds } : {}),
      startedAt: session.startedAt + delta,
      recordedStartedAt: undefined,
      status: 'ended',
    });
    if (session.sourcePlannedSessionId) {
      const plan = await ctx.db.get(session.sourcePlannedSessionId);
      if (plan?.liveSessionId === session._id && plan.status === 'started') {
        await ctx.db.patch(plan._id, { status: 'completed', updatedAt: now });
      }
    }

    await refreshAfterHistoryChange(ctx, profile._id);
    // Training answers any recent message from Reed. Two minutes later the speaking gate decides whether a note follows.
    await recordUserAction(ctx, profile._id, now);
    await ctx.scheduler.runAfter(2 * 60 * 1000, internal.speakingGateAgent.onTrigger, {
      profileId: profile._id,
      sessionId: session._id,
      trigger: 'session_ended',
    });
    return { deletedEmptySession: false };
  }),
});

/** Throws away the workout in progress, sets included. A plan it came from goes back to the queue. */
export const discardSession = mutation({
  args: { sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    await discardActiveSession(ctx, profile._id, await requireActiveSession(ctx, profile._id));
    return null;
  }),
});

async function requireSession(ctx: MutationCtx, profileId: Id<'profiles'>, sessionId: Id<'liveSessions'> | undefined) {
  if (!sessionId) return await requireActiveSession(ctx, profileId);
  const session = await ctx.db.get(sessionId);
  if (!session || session.profileId !== profileId) throw new ConvexError('Session not found.');
  return session;
}

function requireRest(session: ActiveSession) {
  if (session.activeProcess?.kind !== 'rest') throw new ConvexError('No active rest card.');
  return session.activeProcess;
}

function requireCardio(session: ActiveSession) {
  if (session.activeProcess?.kind !== 'live_cardio') throw new ConvexError('No active live cardio tracker.');
  return session.activeProcess;
}

/** Assistance is how a machine is set up, so the next set starts from it. */
async function patchAssistanceSetupFromMetrics(ctx: MutationCtx, sessionExercise: SessionExerciseWithRecipe, metrics: Record<string, number>) {
  if (sessionExercise.recipeKey !== 'assist_bodyweight') return;
  if (!sessionExercise.modifierCapabilities?.setup.includes('assistanceSupport')) return;
  await ctx.db.patch(sessionExercise._id, { setupModifiers: { ...sessionExercise.setupModifiers, assistanceSupportKg: metrics.assistLoad } });
}
