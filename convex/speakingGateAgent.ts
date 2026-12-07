"use node";

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { captureBackendEvent } from './backendTelemetry';
import { decideOutreach } from './reedEngine';
import { speakingTriggerValidator } from './speakingGateValues';

// A trigger fired (a workout ended, the sweep found a quiet week or a landmark). The cheap gate
// runs first; only if it passes does the thinker look at the situation and write a candidate,
// which convex/speakingGate.ts gates again and enqueues. Most triggers end in silence.

export const onTrigger = internalAction({
  args: {
    profileId: v.id('profiles'),
    trigger: speakingTriggerValidator,
    sessionId: v.optional(v.id('liveSessions')),
    now: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const admitted = await ctx.runMutation(internal.speakingGate.admit, { profileId: args.profileId, trigger: args.trigger, now });
    if (!admitted.allow) {
      await recordEvent('speaking_gate_blocked', { reason: admitted.reason, trigger: args.trigger }, args.profileId);
      return null;
    }

    const base = { profileId: args.profileId, trigger: args.trigger, now, ...(args.sessionId ? { sessionId: args.sessionId } : {}) };
    try {
      const reviewsSession = args.trigger === 'session_ended' && args.sessionId;
      const snapshot = reviewsSession
        ? await ctx.runQuery(internal.sessionFeedbackData.snapshot, { sessionId: args.sessionId! })
        : await ctx.runQuery(internal.coachOutreachData.snapshot, { profileId: args.profileId });
      if (!snapshot) {
        await ctx.runMutation(internal.speakingGate.recordDecision, { ...base, decision: { type: 'silent' } });
        return null;
      }
      const result = await decideOutreach(ctx, {
        profileId: args.profileId,
        surface: reviewsSession ? 'session_review' : 'check_in',
        situation: { trigger: args.trigger, ...snapshot },
        traceProperties: { trigger: args.trigger, ...(args.sessionId ? { session_id: args.sessionId } : {}) },
      });
      const { decision } = result;
      const recorded = await ctx.runMutation(internal.speakingGate.recordDecision, {
        ...base,
        decision: decision.send && result.chatMessage && result.pushTitle && result.pushBody
          ? { type: 'send', kind: decision.kind, chatMessage: result.chatMessage, pushTitle: result.pushTitle, pushBody: result.pushBody, sendInHours: decision.sendInHours }
          : { type: 'silent' },
      });
      await recordEvent('speaking_gate_decided', {
        reason: decision.reason.slice(0, 200),
        gateReason: recorded.reason,
        status: recorded.status,
        trigger: args.trigger,
      }, args.profileId);
    } catch (error) {
      await recordEvent('speaking_gate_failed', { error: error instanceof Error ? error.message : 'speaking_gate_failed', trigger: args.trigger }, args.profileId);
      await ctx.runMutation(internal.speakingGate.recordDecision, { ...base, decision: { type: 'failed' } });
    }
    return null;
  },
});

async function recordEvent(name: string, attrs: Record<string, string | number | boolean | null>, profileId: Id<'profiles'>) {
  await captureBackendEvent(name, attrs, profileId);
}
