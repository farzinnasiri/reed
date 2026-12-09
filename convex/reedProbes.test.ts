/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';

const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NOW = Date.parse('2026-11-11T12:00:00Z');
// Setup commits a minute earlier: a deployment's clock never reads an instant at or before an earlier commit.
const SETUP = NOW - 60_000;
const NO_EFFECTS = { notes: [], retire: [], jobs: [] };
const HOLD = { kind: 'quick_test' as const, prompt: 'Hold a hollow body as long as you can.', why: 'Tells core from shoulders.', testSpec: { mode: 'timed_hold' as const, label: 'Hollow hold', unit: 'kg' } };

async function fixture() {
  vi.setSystemTime(SETUP);
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', timeZone: 'Europe/Rome', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    return { profileId, threadId };
  });
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  return { t, viewer, ...ids };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function replyWith(f: Fixture, effects: Record<string, unknown>, widget?: unknown) {
  const { userMessageId, assistantMessageId } = await f.t.run(async ctx => ({
    userMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'user', source: 'typed', content: 'My handstand has been stuck at 20 seconds for months.', status: 'sent', createdAt: NOW - 2 }),
    assistantMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 1, createdAt: NOW - 1 }),
  }));
  vi.setSystemTime(NOW);
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId, threadId: f.threadId, userMessageId, attempt: 1, content: 'I can\'t see your line from sets. Time a hollow hold for me.', completedAt: NOW, effects: { ...NO_EFFECTS, ...effects }, ...(widget ? { widget } : {}) });
  return { assistantMessageId, message: await f.t.run(ctx => ctx.db.get(assistantMessageId)) };
}

const probes = (f: Fixture) => f.t.run(ctx => ctx.db.query('reedProbes').take(10));

test('a probe asked in a turn is saved with the reply and attached as its card', async () => {
  const f = await fixture();
  const { assistantMessageId, message } = await replyWith(f, { probe: HOLD }, { kind: 'probe' });
  const [probe] = await probes(f);
  // A hold is timed in seconds whatever unit the model guessed.
  expect(probe).toMatchObject({ profileId: f.profileId, sourceMessageId: assistantMessageId, kind: 'quick_test', prompt: HOLD.prompt, why: HOLD.why, testSpec: { mode: 'timed_hold', label: 'Hollow hold', unit: 's' }, status: 'open', createdAt: NOW });
  expect(message?.widget).toEqual({ kind: 'probe', probeId: probe._id });
  expect(await f.viewer.query(api.reedProbes.getById, { probeId: probe._id })).toMatchObject({ kind: 'quick_test', status: 'open', responseSummary: null });
});

test('a probe card with no usable probe behind it is dropped', async () => {
  const f = await fixture();
  const { message } = await replyWith(f, { probe: { kind: 'choices', prompt: 'Where does it fail?', options: ['Wrists', 'wrists'] } }, { kind: 'probe' });
  expect(message?.widget).toBeUndefined();
  expect(await probes(f)).toHaveLength(0);
  // A card can't point at a probe from another reply either.
  const first = await replyWith(f, { probe: HOLD }, { kind: 'probe' });
  const probeId = (first.message?.widget as { probeId: Id<'reedProbes'> }).probeId;
  const { message: second } = await replyWith(f, {}, { kind: 'probe', probeId });
  expect(second?.widget).toBeUndefined();
});

test('answering a probe records probe evidence and collapses it to a receipt, once', async () => {
  const f = await fixture();
  const { assistantMessageId } = await replyWith(f, { probe: HOLD }, { kind: 'probe' });
  const [probe] = await probes(f);
  vi.setSystemTime(NOW + 60_000);
  await f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: 'Hollow hold: 42.5 s', numericValue: 42.5, unit: 's' });

  const evidence = await f.t.run(ctx => ctx.db.query('evidence').take(5));
  expect(evidence).toHaveLength(1);
  expect(evidence[0]).toMatchObject({ kind: 'probe', title: HOLD.prompt, summary: 'Hollow hold: 42.5 s', source: 'chat', confidence: 'stated', status: 'active', sourceMessageId: assistantMessageId, observedAt: NOW + 60_000, bodyRegions: [] });
  expect(evidence[0].perceivedLoad).toBeUndefined();
  expect(await f.t.run(ctx => ctx.db.get(probe._id))).toMatchObject({ status: 'answered', responseSummary: 'Hollow hold: 42.5 s', evidenceId: evidence[0]._id, resolvedAt: NOW + 60_000, updatedAt: NOW + 60_000 });

  // Probe answers are not activities: they never count as an active day or load, and never show as activity cards.
  expect(await f.viewer.query(api.evidence.listRecent, {})).toEqual([]);
  expect(await f.viewer.query(api.evidence.getByIds, { evidenceIds: [evidence[0]._id] })).toEqual([]);

  await expect(f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: 'Again' })).rejects.toThrow(/already settled/);
  await expect(f.viewer.mutation(api.reedProbes.dismissProbe, { probeId: probe._id })).rejects.toThrow(/already settled/);
});

test('a number alone becomes the answer; an empty answer is refused', async () => {
  const f = await fixture();
  await replyWith(f, { probe: { kind: 'quick_test', prompt: 'Max strict pull-ups?', testSpec: { mode: 'max_reps', label: 'Pull-ups', unit: 'reps' } } }, { kind: 'probe' });
  const [probe] = await probes(f);
  await expect(f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: '  ' })).rejects.toThrow(/Say what you found/);
  await expect(f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: '', numericValue: -1 })).rejects.toThrow(/doesn't look right/);
  await f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: '', numericValue: 7, unit: 'reps' });
  expect(await f.viewer.query(api.reedProbes.getById, { probeId: probe._id })).toMatchObject({ status: 'answered', responseSummary: '7 reps' });
});

test('dismissing a probe keeps the reason as its receipt and records no evidence', async () => {
  const f = await fixture();
  await replyWith(f, { probe: { kind: 'camera_markup', prompt: 'Side-on photo of your handstand: circle where it bends.' } }, { kind: 'probe' });
  await replyWith(f, { probe: { kind: 'choices', prompt: 'Where does it fail?', options: ['Wrists', 'Shoulders'] } }, { kind: 'probe' });
  const [camera, choices] = await probes(f);
  vi.setSystemTime(NOW + 60_000);
  await f.viewer.mutation(api.reedProbes.dismissProbe, { probeId: camera._id, reason: 'Answered in chat' });
  await f.viewer.mutation(api.reedProbes.dismissProbe, { probeId: choices._id });
  expect(await f.viewer.query(api.reedProbes.getById, { probeId: camera._id })).toMatchObject({ status: 'dismissed', responseSummary: 'Answered in chat', resolvedAt: NOW + 60_000 });
  expect(await f.viewer.query(api.reedProbes.getById, { probeId: choices._id })).toMatchObject({ status: 'dismissed', responseSummary: 'Skipped', options: ['Wrists', 'Shoulders'] });
  expect(await f.t.run(async ctx => (await ctx.db.query('evidence').take(5)).length)).toBe(0);
});

test('another person can neither read nor settle a probe', async () => {
  const f = await fixture();
  await replyWith(f, { probe: HOLD }, { kind: 'probe' });
  const [probe] = await probes(f);
  const stranger = f.t.withIdentity({ subject: 'other', issuer: 'test', tokenIdentifier: 'test|other', email: 'other@example.test' });
  await f.t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 }));
  expect(await stranger.query(api.reedProbes.getById, { probeId: probe._id })).toBeNull();
  await expect(stranger.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: '60 s' })).rejects.toThrow(/gone/);
  await expect(stranger.mutation(api.reedProbes.dismissProbe, { probeId: probe._id })).rejects.toThrow(/gone/);
  expect(await f.t.run(ctx => ctx.db.get(probe._id))).toMatchObject({ status: 'open' });
});

test('a background job cannot leave a probe behind', async () => {
  const f = await fixture();
  const jobId = await f.t.run(ctx => ctx.db.insert('reedEngineJobs', { profileId: f.profileId, threadId: f.threadId, kind: 'analysis', title: 'Handstand', brief: 'Look into it.', status: 'running', createdAt: NOW, updatedAt: NOW }));
  await f.t.mutation(internal.reedEngineWrites.completeJob, { jobId, content: 'Here is what I found.', widget: { kind: 'probe' }, effects: { ...NO_EFFECTS, probe: HOLD } });
  expect(await probes(f)).toHaveLength(0);
  const job = await f.t.run(ctx => ctx.db.get(jobId));
  const message = await f.t.run(ctx => ctx.db.get(job!.resultMessageId!));
  expect(message?.widget).toBeUndefined();
});

test('a Map link is a card with no references', async () => {
  const f = await fixture();
  const { message } = await replyWith(f, {}, { kind: 'map' });
  expect(message?.widget).toEqual({ kind: 'map' });
});

test('deleting the account deletes probes and their evidence', async () => {
  const f = await fixture();
  await replyWith(f, { probe: HOLD }, { kind: 'probe' });
  const [probe] = await probes(f);
  await f.viewer.mutation(api.reedProbes.answerProbe, { probeId: probe._id, summary: 'Hollow hold: 30 s' });
  await f.t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect(await probes(f)).toHaveLength(0);
  expect(await f.t.run(async ctx => (await ctx.db.query('evidence').take(5)).length)).toBe(0);
});
