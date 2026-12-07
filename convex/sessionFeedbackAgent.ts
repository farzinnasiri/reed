"use node";

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { captureBackendEvent } from './backendTelemetry';
import { decideOutreach } from './reedEngine';

// After a workout ends, Reed decides whether a short note is worth sending. The decision and the
// words come from the engine; this file only schedules delivery.

const SEND_DELAY_MS = 2 * 60 * 1000;
const EXPIRES_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const reviewEndedSession = internalAction({
  args: { sessionId: v.id('liveSessions') },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const snapshot = await ctx.runQuery(internal.sessionFeedbackData.snapshot, { sessionId: args.sessionId });
      if (!snapshot) {
        await recordEvent('session_feedback_skipped', { reason: 'no_snapshot', sessionId: args.sessionId });
        return null;
      }
      const result = await decideOutreach(ctx, { profileId: snapshot.profileId, surface: 'session_review', situation: snapshot, traceProperties: { session_id: args.sessionId } });
      await recordEvent('session_feedback_decided', { reason: result.decision.reason.slice(0, 200), sessionId: args.sessionId, shouldSend: result.decision.send }, snapshot.profileId);
      if (!result.decision.send || !result.chatMessage || !result.pushTitle || !result.pushBody) return null;

      await enqueueFeedback(ctx, {
        chatMessageText: result.chatMessage,
        profileId: snapshot.profileId,
        pushBody: result.pushBody,
        pushTitle: result.pushTitle,
        sessionId: args.sessionId,
        delayMs: Math.max(SEND_DELAY_MS, result.decision.sendInHours * 60 * 60 * 1000),
      });
      await recordEvent('session_feedback_enqueued', { sessionId: args.sessionId }, snapshot.profileId);
      return null;
    } catch (error) {
      await recordEvent('session_feedback_failed', {
        error: error instanceof Error ? error.message : 'session_feedback_failed',
        sessionId: args.sessionId,
      });
      throw error;
    }
  },
});

async function enqueueFeedback(ctx: ActionCtx, args: {
  chatMessageText: string;
  profileId: Id<'profiles'>;
  pushBody: string;
  pushTitle: string;
  sessionId: Id<'liveSessions'>;
  delayMs: number;
}) {
  const now = Date.now();
  await ctx.runMutation(internal.outboundMessages.enqueue, {
    body: args.pushBody,
    channels: { push: true, reedChat: true },
    chatMessageText: args.chatMessageText,
    data: {
      screen: 'reed',
      sessionId: args.sessionId,
    },
    dedupeKey: `session-feedback:${args.sessionId}`,
    expiresAt: now + EXPIRES_AFTER_MS,
    kind: 'post_workout_feedback',
    notificationKind: 'coach_catchup',
    priority: 'normal',
    profileId: args.profileId,
    scheduledFor: now + args.delayMs,
    source: 'session_feedback_agent',
    title: args.pushTitle,
  });
}

async function recordEvent(name: string, attrs: Record<string, string | number | boolean | null>, profileId?: Id<'profiles'>) {
  await captureBackendEvent(name, attrs, profileId);
}
