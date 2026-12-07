/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';
import { checkInIntervalMs } from './coaching';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-11-06T15:00:00Z');
const LEASE = 11 * 60 * 1000;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function profile() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1,
  }));
  return { profileId, t };
}

const outbound = {
  channels: { push: false, reedChat: true },
  chatMessageText: 'Nice work.',
  dedupeKey: 'session-feedback:session',
  kind: 'post_workout_feedback',
  priority: 'normal' as const,
  scheduledFor: NOW,
  source: 'session_feedback_agent',
};

test('enqueue reuses a sent row, and a failed retry keeps the chat that was already posted', async () => {
  const { profileId, t } = await profile();
  const first = await t.mutation(internal.outboundMessages.enqueue, { ...outbound, profileId });
  const threadId = await t.run(ctx => ctx.db.insert('reedThreads', { createdAt: 1, profileId, status: 'active', updatedAt: 1 }));
  const reedMessageId = await t.run(ctx => ctx.db.insert('reedMessages', {
    content: 'Nice work.', createdAt: 2, profileId, role: 'assistant', source: 'background_coach', status: 'sent', threadId,
  }));
  await t.run(ctx => ctx.db.patch(first, { reedMessageId, status: 'sent' }));

  const again = await t.mutation(internal.outboundMessages.enqueue, { ...outbound, chatMessageText: 'A second copy.', profileId });
  expect(again).toBe(first);
  expect(await t.run(ctx => ctx.db.query('outboundMessages').collect())).toHaveLength(1);

  await t.run(ctx => ctx.db.patch(first, { status: 'failed' }));
  const retried = await t.mutation(internal.outboundMessages.enqueue, { ...outbound, profileId });
  const row = await t.run(ctx => ctx.db.get(retried));
  expect(retried).toBe(first);
  expect(row?.status).toBe('pending');
  expect(row?.reedMessageId).toBe(reedMessageId);
});

test('an abandoned outbound claim can be taken again, and the old worker cannot finish it', async () => {
  const { profileId, t } = await profile();
  const id = await t.mutation(internal.outboundMessages.enqueue, { ...outbound, profileId });
  await t.run(ctx => ctx.db.patch(id, { claimedAt: NOW - LEASE - 1, status: 'sending' }));

  const claimed = await t.mutation(internal.outboundMessages.claimDue, { now: NOW });
  expect(claimed.map(row => row.id)).toEqual([id]);
  const claim = claimed[0]?.claimedAt ?? 0;
  expect(claim).toBe(NOW);

  await t.mutation(internal.outboundMessages.markSent, {
    claimedAt: NOW - LEASE - 1, completedAt: NOW, outboundMessageId: id,
  });
  expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe('sending');

  await t.mutation(internal.outboundMessages.markSent, {
    claimedAt: claim, completedAt: NOW, outboundMessageId: id,
  });
  expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe('sent');

  const second = await t.mutation(internal.outboundMessages.claimDue, { now: NOW });
  expect(second).toEqual([]);
});

test('the same outbound nonce posts one chat message', async () => {
  const { profileId, t } = await profile();
  const args = { clientNonce: 'outbound:one', content: 'Nice work.', createdAt: NOW, profileId };
  const first = await t.mutation(internal.reed.createBackgroundMessage, args);
  const second = await t.mutation(internal.reed.createBackgroundMessage, { ...args, content: 'A second copy.' });
  expect(second.messageId).toBe(first.messageId);
  const messages = await t.run(ctx => ctx.db.query('reedMessages').collect());
  expect(messages).toHaveLength(1);
  expect(messages[0]?.content).toBe('Nice work.');
});

test('a sent push intent is not forked, and a stale send result does not change it', async () => {
  const { profileId, t } = await profile();
  const intent = {
    body: 'Time to train.', createdBy: 'outbound:test', dedupeKey: 'outbound:1', kind: 'coach_catchup' as const,
    priority: 'normal' as const, profileId, scheduledFor: NOW, title: 'Reed',
  };
  const id = await t.mutation(internal.notificationIntents.enqueueIntent, intent);
  await t.run(ctx => ctx.db.patch(id, { status: 'sent' }));
  expect(await t.mutation(internal.notificationIntents.enqueueIntent, { ...intent, title: 'Again' })).toBe(id);
  expect(await t.run(ctx => ctx.db.query('notificationIntents').collect())).toHaveLength(1);

  await t.run(ctx => ctx.db.patch(id, { lastAttemptAt: NOW, status: 'sending' }));
  await t.mutation(internal.notificationDelivery.recordSendResults, {
    claimedAt: NOW - 1, intentId: id, results: [], sentAt: NOW,
  });
  expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe('sending');
  await t.mutation(internal.notificationIntents.failIntentSend, {
    claimedAt: NOW, error: 'push_send_failed', intentId: id, now: NOW,
  });
  expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe('failed');
});

test('an abandoned push claim is taken again', async () => {
  const { profileId, t } = await profile();
  const id = await t.mutation(internal.notificationIntents.enqueueIntent, {
    body: 'Time to train.', createdBy: 'test', dedupeKey: 'reminder:1', kind: 'reminder', priority: 'normal',
    profileId, scheduledFor: NOW - LEASE, title: 'Reed',
  });
  await t.run(async ctx => {
    await ctx.db.patch(id, { lastAttemptAt: NOW - LEASE - 1, status: 'sending' });
    await ctx.db.insert('notificationDevices', {
      authUserId: 'test|owner', clientInstallId: 'phone', enabled: true, expoPushToken: 'ExponentPushToken[abc]',
      lastRegisteredAt: NOW, lastSeenAt: NOW, platform: 'ios', profileId,
    });
  });

  const claimed = await t.mutation(internal.notificationIntents.claimDueIntents, { now: NOW });
  expect(claimed.map(row => row.intentId)).toEqual([id]);
  expect(claimed[0]?.claimedAt).toBe(NOW);
  const again = await t.mutation(internal.notificationIntents.claimDueIntents, { now: NOW });
  expect(again).toEqual([]);
});

test('outreach stays due until the review finishes, and a late completion cannot skip the interval', async () => {
  const { profileId, t } = await profile();
  const dueAt = NOW - 1_000;
  await t.mutation(internal.outreachState.ensureScheduled, { now: dueAt - 3 * 60 * 60 * 1000, profileId });
  await t.run(async ctx => {
    const row = await ctx.db.query('outreachStates').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
    if (!row) throw new Error('missing outreach state');
    await ctx.db.patch(row._id, { nextReviewAt: dueAt });
  });

  const claimed = await t.mutation(internal.outreachState.claimDue, { now: NOW });
  const row = await t.run(ctx => ctx.db.query('outreachStates').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(row?.status).toBe('processing');
  expect(row?.nextReviewAt).toBe(dueAt);
  const claim = claimed[0]?.claimedAt ?? 0;

  await t.mutation(internal.outreachState.markCompleted, { claimedAt: claim - 1, now: NOW, stateId: claimed[0]!.stateId });
  expect((await t.run(ctx => ctx.db.get(claimed[0]!.stateId)))?.status).toBe('processing');

  await t.mutation(internal.outreachState.markCompleted, { claimedAt: claim, now: NOW, stateId: claimed[0]!.stateId });
  const done = await t.run(ctx => ctx.db.get(claimed[0]!.stateId));
  expect(done?.status).toBe('active');
  expect(done?.nextReviewAt).toBe(NOW + checkInIntervalMs(1));

  await t.run(ctx => ctx.db.patch(claimed[0]!.stateId, { claimedAt: NOW, nextReviewAt: NOW + 86_400_000, status: 'processing' }));
  await t.mutation(internal.outreachState.ensureScheduled, { now: NOW, profileId });
  const held = await t.run(ctx => ctx.db.get(claimed[0]!.stateId));
  expect(held?.status).toBe('processing');
  expect(held?.nextReviewAt).toBe(NOW + 86_400_000);

  await t.run(ctx => ctx.db.patch(claimed[0]!.stateId, { claimedAt: NOW - LEASE - 1, status: 'processing' }));
  await t.mutation(internal.outreachState.ensureScheduled, { now: NOW, profileId });
  const repaired = await t.run(ctx => ctx.db.get(claimed[0]!.stateId));
  expect(repaired?.status).toBe('active');
  expect(repaired?.claimedAt).toBeUndefined();
  expect(repaired?.nextReviewAt).toBe(NOW);
});
