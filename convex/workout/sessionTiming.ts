import { ConvexError, v } from 'convex/values';
import { mutation, type MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import type { Doc } from '../_generated/dataModel';
import { requireViewerProfile } from '../profiles';
import { validateManualWorkoutDuration } from '../../domains/workout/session-duration';

/** Move the recorded evidence together, preserving each set's offset within the workout. */
export async function moveSessionEvidence(ctx: MutationCtx, session: Doc<'liveSessions'>, delta: number) {
  if (delta === 0) return;
  const [logs, exercises] = await Promise.all([
    ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).take(2001),
    ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(201),
  ]);
  if (logs.length > 2000 || exercises.length > 200) throw new ConvexError('This session is too large to change here.');
  for (const log of logs) await ctx.db.patch(log._id, { loggedAt: log.loggedAt + delta });
  for (const exercise of exercises) await ctx.db.patch(exercise._id, { addedAt: exercise.addedAt + delta });
}

export const setSessionTiming = mutation({
  args: { sessionId: v.id('liveSessions'), startedAt: v.number(), durationSeconds: v.optional(v.union(v.number(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.profileId !== profile._id) throw new ConvexError('Session not found.');
    if (!Number.isSafeInteger(args.startedAt) || args.startedAt < 0 || args.startedAt > Date.now()) throw new ConvexError('Choose a workout date and time in the past.');
    let duration = session.manualDurationSeconds;
    if (args.durationSeconds !== undefined) {
      try { duration = validateManualWorkoutDuration(args.durationSeconds) ?? undefined; }
      catch { throw new ConvexError('Enter a duration between one second and 24 hours.'); }
    }
    if (session.status === 'active') {
      // The capture clock keeps running today. Apply the selected record date on finish.
      await ctx.db.patch(session._id, { recordedStartedAt: args.startedAt === session.startedAt ? undefined : args.startedAt, manualDurationSeconds: duration });
    } else {
      const delta = args.startedAt - session.startedAt;
      await moveSessionEvidence(ctx, session, delta);
      await ctx.db.patch(session._id, { startedAt: args.startedAt, endedAt: (session.endedAt ?? session.startedAt) + delta, manualDurationSeconds: duration });
      await ctx.scheduler.runAfter(0, internal.trainingTargets.refreshAfterSessionDeleted, { profileId: profile._id });
      await ctx.scheduler.runAfter(0, internal.reedJourney.rebuildLatest, { profileId: profile._id, trigger: 'session_ended' });
      await ctx.scheduler.runAfter(0, internal.profileInsight.markStale, { profileId: profile._id, reason: 'session_ended' });
    }
    return null;
  },
});
