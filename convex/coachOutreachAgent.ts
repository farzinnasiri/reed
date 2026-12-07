"use node";

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { captureBackendEvent } from './backendTelemetry';
import { decideOutreach } from './reedEngine';
import type { OutreachResult } from '../reed-engine';

// Hourly: profiles due for review get a chance to hear from Reed. The engine decides whether to
// reach out and writes the message; most reviews end with Reed staying quiet.

const EXPIRES_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const reviewDueProfiles = internalAction({
  args: {},
  returns: v.null(),
  handler: async ctx => {
    const now = Date.now();
    const claimed = await ctx.runMutation(internal.outreachState.claimDue, { now });
    await recordEvent('coach_outreach_claimed', { count: claimed.length });

    for (const item of claimed) {
      try {
        const snapshot = await ctx.runQuery(internal.coachOutreachData.snapshot, { profileId: item.profileId });
        if (!snapshot) {
          await recordEvent('coach_outreach_skipped', { reason: 'no_snapshot', stateId: item.stateId }, item.profileId);
          await markCompleted(ctx, item.stateId, item.claimedAt, now);
          continue;
        }

        const result = await decideOutreach(ctx, { profileId: item.profileId, surface: 'check_in', situation: snapshot });
        await recordEvent('coach_outreach_decided', {
          kind: result.decision.send ? result.decision.kind : null,
          reason: result.decision.reason.slice(0, 200),
          shouldSend: result.decision.send,
          stateId: item.stateId,
        }, item.profileId);
        if (result.decision.send && result.chatMessage && result.pushTitle && result.pushBody) {
          await enqueueOutreach(ctx, { result, profileId: item.profileId, reviewAt: now, intervalMs: snapshot.checkInIntervalMs ?? 7 * 24 * 60 * 60 * 1000 });
          await recordEvent('coach_outreach_enqueued', { kind: result.decision.kind, stateId: item.stateId }, item.profileId);
          await markCompleted(ctx, item.stateId, item.claimedAt, now, now);
        } else {
          await markCompleted(ctx, item.stateId, item.claimedAt, now);
        }
      } catch (error) {
        await recordEvent('coach_outreach_failed', {
          error: error instanceof Error ? error.message : 'coach_outreach_failed',
          stateId: item.stateId,
        }, item.profileId);
        await ctx.runMutation(internal.outreachState.markFailed, {
          claimedAt: item.claimedAt,
          error: error instanceof Error ? error.message : 'coach_outreach_failed',
          now: Date.now(),
          stateId: item.stateId,
        });
      }
    }
    return null;
  },
});

async function enqueueOutreach(ctx: ActionCtx, args: { result: OutreachResult; profileId: Id<'profiles'>; reviewAt: number; intervalMs: number }) {
  const decision = args.result.decision;
  if (!decision.send) return;
  const scheduledFor = args.reviewAt + Math.min(Math.max(decision.sendInHours, 0), 72) * 60 * 60 * 1000;
  await ctx.runMutation(internal.outboundMessages.enqueue, {
    body: args.result.pushBody ?? '',
    channels: { push: true, reedChat: true },
    chatMessageText: args.result.chatMessage ?? '',
    data: { screen: 'reed' },
    // At most one check-in per review period (shorter when they asked to be kept accountable).
    dedupeKey: `coach-outreach:${args.profileId}:${Math.floor(args.reviewAt / args.intervalMs)}`,
    expiresAt: args.reviewAt + EXPIRES_AFTER_MS,
    kind: decision.kind,
    notificationKind: decision.kind === 'reward' ? 'reward' : 'coach_catchup',
    priority: 'normal',
    profileId: args.profileId,
    scheduledFor,
    source: 'coach_outreach_agent',
    title: args.result.pushTitle ?? '',
  });
}

async function markCompleted(ctx: ActionCtx, stateId: Id<'outreachStates'>, claimedAt: number, now: number, lastOutreachAt?: number) {
  await ctx.runMutation(internal.outreachState.markCompleted, { claimedAt, lastOutreachAt, now, stateId });
}

async function recordEvent(name: string, attrs: Record<string, string | number | boolean | null>, profileId?: Id<'profiles'>) {
  await captureBackendEvent(name, attrs, profileId);
}

