/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Tuesday 8 December 2026, 10:00 in Rome.
const NOW = Date.parse('2026-12-08T09:00:00Z');

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function fixture(options: { onboardedAt?: number } = {}) {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|viewer',
    email: 'viewer@example.test',
    timeZone: 'Europe/Rome',
    updatedAt: 1,
    ...(options.onboardedAt === undefined ? {} : { onboardingCompletedAt: options.onboardedAt }),
  }));
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  return { t, viewer, profileId };
}

const send = {
  type: 'send' as const,
  kind: 'commitment_follow_up' as const,
  chatMessage: 'Friday was the day you set for the hang test. Still on?',
  pushTitle: 'Hang test Friday',
  pushBody: 'Still on for the hang test?',
  sendInHours: 0,
};

type T = Awaited<ReturnType<typeof fixture>>['t'];

async function budget(t: T, profileId: Id<'profiles'>) {
  return await t.run(ctx => ctx.db.query('speakingBudgets').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
}

async function candidates(t: T, profileId: Id<'profiles'>) {
  return await t.run(ctx => ctx.db.query('speakingCandidates').withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId)).take(20));
}

/** The outbound worker posted it at `at`. */
async function deliver(t: T, outboundMessageId: Id<'outboundMessages'> | undefined, at: number) {
  if (!outboundMessageId) throw new Error('no outbound message');
  await t.run(ctx => ctx.db.patch(outboundMessageId, { completedAt: at, status: 'sent' }));
}

async function scheduledTriggers(t: T) {
  return (await t.run(ctx => ctx.db.system.query('_scheduled_functions').take(20)))
    .filter(job => job.name.includes('speakingGateAgent'));
}

test('the cheap gate blocks during a live workout and logs it, before any thinker runs', async () => {
  const { t, profileId } = await fixture();
  await t.run(ctx => ctx.db.insert('liveSessions', { activeProcess: null, profileId, startedAt: NOW - HOUR, status: 'active' }));

  const admitted = await t.mutation(internal.speakingGate.admit, { profileId, trigger: 'quiet_week', now: NOW });
  expect(admitted).toEqual({ allow: false, reason: 'active_workout' });
  expect(await candidates(t, profileId)).toMatchObject([{ status: 'suppressed_by_gate', gateReason: 'active_workout', trigger: 'quiet_week' }]);
  expect((await candidates(t, profileId))[0]?.outcome).toBeUndefined();
  expect(await budget(t, profileId)).toMatchObject({ weeklyAllowance: 2, consecutiveIgnored: 0, standby: false });
});

test('a sent candidate is enqueued once; a second trigger inside the gap is suppressed in the same transaction', async () => {
  const { t, profileId } = await fixture();
  const first = await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW, decision: send });
  expect(first).toEqual({ status: 'sent', reason: 'allowed' });

  const outbound = await t.run(ctx => ctx.db.query('outboundMessages').take(5));
  expect(outbound).toMatchObject([{ source: 'speaking_gate', status: 'pending', scheduledFor: NOW, kind: 'commitment_follow_up', chatMessageText: send.chatMessage }]);
  expect(await candidates(t, profileId)).toMatchObject([{ status: 'sent', outcome: 'pending', outboundMessageId: outbound[0]!._id, messageText: send.chatMessage }]);
  expect(await budget(t, profileId)).toMatchObject({ sentTimestamps: [NOW], cooldownUntil: NOW + 48 * HOUR });

  const second = await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'session_ended', now: NOW + HOUR, decision: { ...send, kind: 'post_workout' } });
  expect(second).toEqual({ status: 'suppressed_by_gate', reason: 'cooldown_active' });
  expect(await t.run(ctx => ctx.db.query('outboundMessages').take(5))).toHaveLength(1);
});

test('the thinker choosing silence is logged as silent and leaves the budget alone', async () => {
  const { t, profileId } = await fixture();
  const recorded = await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'fresh_start', now: NOW, decision: { type: 'silent' } });
  expect(recorded).toEqual({ status: 'evaluated_silent', reason: 'low_value' });
  expect(await t.run(ctx => ctx.db.query('outboundMessages').take(5))).toHaveLength(0);
});

test('a delayed message that would land in quiet hours goes out now instead', async () => {
  const { t, profileId } = await fixture();
  // 10:00 + 13 h is 23:00 in Rome.
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW, decision: { ...send, sendInHours: 13 } });
  expect((await t.run(ctx => ctx.db.query('outboundMessages').first()))?.scheduledFor).toBe(NOW);
});

test('two ignored messages back off and then enter Silent Standby; a message that never went out is not counted', async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW, decision: send });
  await deliver(t, (await candidates(t, profileId))[0]?.outboundMessageId, NOW);

  await t.mutation(internal.speakingGate.expireUnansweredCandidates, { now: NOW + 47 * HOUR });
  expect((await candidates(t, profileId))[0]?.outcome).toBe('pending');
  await t.mutation(internal.speakingGate.expireUnansweredCandidates, { now: NOW + 48 * HOUR });
  expect((await candidates(t, profileId))[0]).toMatchObject({ outcome: 'ignored', resolvedAt: NOW + 48 * HOUR });
  expect(await budget(t, profileId)).toMatchObject({ consecutiveIgnored: 1, weeklyAllowance: 1, cooldownUntil: NOW + 96 * HOUR, standby: false });

  // After one ignore the allowance is one a week, so the next message waits out the week.
  const later = NOW + 8 * DAY;
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: later, decision: send });
  const second = (await candidates(t, profileId)).find(row => row.createdAt === later);
  await deliver(t, second?.outboundMessageId, later);
  await t.mutation(internal.speakingGate.expireUnansweredCandidates, { now: later + 48 * HOUR });
  expect(await budget(t, profileId)).toMatchObject({ consecutiveIgnored: 2, standby: true, standbyEnteredAt: later + 48 * HOUR });

  const blocked = await t.mutation(internal.speakingGate.admit, { profileId, trigger: 'quiet_week', now: later + 10 * DAY });
  expect(blocked).toEqual({ allow: false, reason: 'silent_standby' });
});

test('an outbound message that was skipped marks its candidate failed without backing off', async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW, decision: send });
  const outboundId = (await candidates(t, profileId))[0]!.outboundMessageId!;
  await t.run(ctx => ctx.db.patch(outboundId, { status: 'skipped', completedAt: NOW }));
  await t.mutation(internal.speakingGate.expireUnansweredCandidates, { now: NOW + 49 * HOUR });
  const row = (await candidates(t, profileId))[0];
  expect(row?.status).toBe('failed');
  expect(row?.outcome).toBeUndefined();
  expect((await budget(t, profileId))?.consecutiveIgnored).toBe(0);
});

test('writing to Reed answers a message in its window and wakes Silent Standby', async () => {
  // Setup commits a minute earlier: a deployment's clock never reads an instant at or before an earlier commit.
  vi.setSystemTime(NOW - 60_000);
  const { t, viewer, profileId } = await fixture();
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW - 2 * HOUR, decision: send });
  await deliver(t, (await candidates(t, profileId))[0]?.outboundMessageId, NOW - 2 * HOUR);
  const row = await budget(t, profileId);
  await t.run(ctx => ctx.db.patch(row!._id, { consecutiveIgnored: 2, standby: true, standbyEnteredAt: NOW - 30 * DAY, standbyPingSentAt: NOW - 2 * HOUR, weeklyAllowance: 1 }));

  vi.setSystemTime(NOW);
  await viewer.mutation(api.reed.sendMessage, { content: 'Yes, still on.', source: 'typed' });

  expect((await candidates(t, profileId))[0]).toMatchObject({ outcome: 'replied', resolvedAt: NOW });
  const after = await budget(t, profileId);
  expect(after).toMatchObject({ consecutiveIgnored: 0, standby: false, weeklyAllowance: 1.5 });
  expect(after?.standbyEnteredAt).toBeUndefined();
  expect(after?.standbyPingSentAt).toBeUndefined();
});

test('the sweep sends a quiet week to the thinker, holds landmarks through quiet hours, and logs other blocks', async () => {
  const { t, profileId } = await fixture({ onboardedAt: NOW - 10 * DAY });
  await t.mutation(internal.speakingGate.ensureBudget, { profileId, now: NOW - 4 * HOUR });
  await t.mutation(internal.speakingGate.ensureBudget, { profileId, now: NOW });
  expect((await budget(t, profileId))?.nextCheckAt).toBe(NOW - HOUR);

  await t.mutation(internal.speakingGate.sweep, { now: NOW });
  expect(await scheduledTriggers(t)).toHaveLength(1);
  expect((await budget(t, profileId))?.nextCheckAt).toBe(NOW + DAY);

  // 1 January, 02:00 in Rome: a landmark, held back by quiet hours and looked at again in an hour.
  const night = Date.parse('2027-01-01T01:00:00Z');
  const row = await budget(t, profileId);
  await t.run(ctx => ctx.db.patch(row!._id, { nextCheckAt: night }));
  await t.mutation(internal.speakingGate.sweep, { now: night });
  expect((await budget(t, profileId))?.nextCheckAt).toBe(night + HOUR);
  expect(await candidates(t, profileId)).toHaveLength(0);

  // Mid-morning, but Reed spoke yesterday: the cooldown blocks without a model call.
  const morning = Date.parse('2027-01-01T09:00:00Z');
  await t.run(ctx => ctx.db.patch(row!._id, { cooldownUntil: morning + DAY, nextCheckAt: morning }));
  await t.mutation(internal.speakingGate.sweep, { now: morning });
  expect(await candidates(t, profileId)).toMatchObject([{ trigger: 'fresh_start', status: 'suppressed_by_gate', gateReason: 'cooldown_active' }]);
  expect(await scheduledTriggers(t)).toHaveLength(1);
});

test('finishing a workout counts as acting on a recent message', async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW - DAY, decision: send });
  await deliver(t, (await candidates(t, profileId))[0]?.outboundMessageId, NOW - DAY);
  const { recordUserAction } = await import('./speakingGate');
  await t.run(ctx => recordUserAction(ctx, profileId, NOW));
  expect((await candidates(t, profileId))[0]?.outcome).toBe('acted');
});

test('deleting the account removes the budget and the candidate log', async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.speakingGate.recordDecision, { profileId, trigger: 'quiet_week', now: NOW, decision: send });
  await t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect(await t.run(ctx => ctx.db.query('speakingBudgets').take(5))).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query('speakingCandidates').take(5))).toHaveLength(0);
});
