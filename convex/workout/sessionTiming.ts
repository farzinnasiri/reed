import { ConvexError } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';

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
