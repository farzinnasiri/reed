/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
const modules = import.meta.glob('./**/*.ts');
// The fixture commits at time zero, before the flag times the tests set: a deployment's clock never moves back past a commit.
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => vi.useRealTimers());

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1, timeZone: 'Europe/Amsterdam' });
    const otherProfileId = await ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    const otherThreadId = await ctx.db.insert('reedThreads', { profileId: otherProfileId, status: 'active', createdAt: 1, updatedAt: 1 });
    const line = (role: 'user' | 'assistant', content: string, createdAt: number, extra: Partial<{ source: 'typed' | 'system' | 'background_coach'; status: 'sent' | 'pending'; completedAt: number; clientNonce: string }> = {}) =>
      ctx.db.insert('reedMessages', { profileId, threadId, role, content, createdAt, source: extra.source ?? (role === 'user' ? 'typed' : 'system'), status: extra.status ?? 'sent', ...(extra.completedAt ? { completedAt: extra.completedAt } : {}), ...(extra.clientNonce ? { clientNonce: extra.clientNonce } : {}) });
    for (let index = 0; index < 12; index += 1) {
      await line(index % 2 === 0 ? 'user' : 'assistant', `Earlier line ${index}`, 10 + index, index % 2 === 1 ? { completedAt: 11 + index + 5 } : {});
    }
    const userMessageId = await line('user', 'How did my week go?', 100);
    // A thinking prelude sits between the question and the reply; it is not part of the turn.
    await line('assistant', 'Looking at your week.', 101, { completedAt: 101 });
    const replyId = await line('assistant', 'Great week. Rest tomorrow.', 102, { completedAt: 140 });
    await ctx.db.patch(replyId, { evalMeta: { brief: 'Three sessions; legs twice. Suggest rest.', toolCalls: ['summarize', 'listSessions'] } });
    const pendingId = await line('assistant', '', 200, { status: 'pending' });
    const jobReplyId = await line('assistant', 'I looked into your squat stall.', 300, { source: 'background_coach', completedAt: 300, clientNonce: 'job:abc' });
    const otherReplyId = await ctx.db.insert('reedMessages', { profileId: otherProfileId, threadId: otherThreadId, role: 'assistant', source: 'system', content: 'Not yours.', status: 'sent', createdAt: 5, completedAt: 6 });
    await ctx.db.insert('beliefs', { profileId, key: 'goal', scope: 'person', kind: 'fact', statement: 'Wants a first muscle-up.', confidence: 'confident', source: 'user', status: 'active', createdAt: 1, updatedAt: 1 });
    await ctx.db.insert('beliefs', { profileId, key: 'old', scope: 'person', kind: 'fact', statement: 'Retired note.', confidence: 'guessing', source: 'inferred', status: 'retired', createdAt: 1, updatedAt: 1 });
    await ctx.db.insert('personModels', { profileId, summary: 'Bursty, multi-sport.', sourceRevision: 1, updatedAt: 1 });
    return { profileId, otherProfileId, threadId, otherThreadId, userMessageId, replyId, pendingId, jobReplyId, otherReplyId };
  });
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  const other = t.withIdentity({ subject: 'other', issuer: 'test', tokenIdentifier: 'test|other', email: 'other@example.test' });
  return { t, viewer, other, ...ids };
}

const flagFor = (f: Awaited<ReturnType<typeof fixture>>, assistantMessageId: Id<'reedMessages'>) =>
  f.t.run(ctx => ctx.db.query('reedEvalFlags').withIndex('by_assistant_message_id', q => q.eq('assistantMessageId', assistantMessageId)).unique());

test('flagging a reply freezes the turn: question, reply, brief, tool calls, earlier lines and memory', async () => {
  const f = await fixture();
  vi.setSystemTime(5_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId });
  const flag = await flagFor(f, f.replyId);
  expect(flag).toMatchObject({ profileId: f.profileId, threadId: f.threadId, userMessageId: f.userMessageId, flaggedAt: 5_000, updatedAt: 5_000 });
  expect(flag?.note).toBeUndefined();
  expect(flag?.snapshot).toMatchObject({
    surface: 'chat',
    userMessage: 'How did my week go?',
    assistantReply: 'Great week. Rest tomorrow.',
    brief: 'Three sessions; legs twice. Suggest rest.',
    toolCalls: ['summarize', 'listSessions'],
    activeNotes: [{ key: 'goal', kind: 'fact', text: 'Wants a first muscle-up.', source: 'user' }],
    mentalModel: 'Bursty, multi-sport.',
    timeZone: 'Europe/Amsterdam',
  });
  // Ten lines before the question, oldest first, without the question, the prelude or the reply.
  const recent = flag!.snapshot.recentMessages;
  expect(recent).toHaveLength(10);
  expect(recent[0]).toEqual({ role: 'user', content: 'Earlier line 2', at: 12 });
  expect(recent.at(-1)).toEqual({ role: 'assistant', content: 'Earlier line 11', at: 21 });

  expect(await f.viewer.query(api.reedEvalFlags.listForThread, { threadId: f.threadId })).toEqual([{ assistantMessageId: f.replyId, note: null, flaggedAt: 5_000 }]);
});

test('a correction updates the note and keeps the snapshot captured at flag time', async () => {
  const f = await fixture();
  vi.setSystemTime(5_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId });
  const first = await flagFor(f, f.replyId);
  // Memory and the chat move on after the flag.
  await f.t.run(async ctx => {
    await ctx.db.insert('beliefs', { profileId: f.profileId, key: 'new', scope: 'person', kind: 'fact', statement: 'Learned later.', confidence: 'confident', source: 'user', status: 'active', createdAt: 6, updatedAt: 6 });
    await ctx.db.patch(f.replyId, { evalMeta: { brief: 'changed' } });
  });
  vi.setSystemTime(9_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: `  ${'x'.repeat(1_200)}  ` });
  const updated = await flagFor(f, f.replyId);
  expect(updated?._id).toBe(first?._id);
  expect(updated?.note).toHaveLength(1_000);
  expect(updated).toMatchObject({ flaggedAt: 5_000, updatedAt: 9_000 });
  expect(updated?.snapshot).toEqual(first?.snapshot);

  // A repeat tap without a note leaves the correction alone; an empty note clears it.
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId });
  expect((await flagFor(f, f.replyId))?.note).toHaveLength(1_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: 'Too long. Should have asked about sleep.' });
  expect(await f.viewer.query(api.reedEvalFlags.listForThread, { threadId: f.threadId })).toEqual([{ assistantMessageId: f.replyId, note: 'Too long. Should have asked about sleep.', flaggedAt: 5_000 }]);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: '   ' });
  expect((await flagFor(f, f.replyId))?.note).toBeUndefined();
  expect(await f.t.run(ctx => ctx.db.query('reedEvalFlags').take(10))).toHaveLength(1);
});

test('unflagging deletes the flag and is safe to repeat', async () => {
  const f = await fixture();
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: 'Off.' });
  await f.viewer.mutation(api.reedEvalFlags.unflagMessage, { assistantMessageId: f.replyId });
  expect(await flagFor(f, f.replyId)).toBeNull();
  await f.viewer.mutation(api.reedEvalFlags.unflagMessage, { assistantMessageId: f.replyId });
  expect(await f.viewer.query(api.reedEvalFlags.listForThread, { threadId: f.threadId })).toEqual([]);
});

test('an unprompted reply is flagged as its own surface with no question attached', async () => {
  const f = await fixture();
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.jobReplyId });
  const flag = await flagFor(f, f.jobReplyId);
  expect(flag?.userMessageId).toBeUndefined();
  expect(flag?.snapshot).toMatchObject({ surface: 'background_job', assistantReply: 'I looked into your squat stall.' });
  expect(flag?.snapshot.userMessage).toBeUndefined();
  expect(flag?.snapshot.recentMessages.at(-1)).toEqual({ role: 'assistant', content: 'Great week. Rest tomorrow.', at: 102 });
});

test('flags are scoped to the owner and to finished Reed replies', async () => {
  const f = await fixture();
  await expect(f.t.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId })).rejects.toThrow('Not authenticated');
  await expect(f.other.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId })).rejects.toThrow('not available');
  await expect(f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.otherReplyId })).rejects.toThrow('not available');
  await expect(f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.userMessageId })).rejects.toThrow('not available');
  await expect(f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.pendingId })).rejects.toThrow('not available');
  expect(await f.t.run(ctx => ctx.db.query('reedEvalFlags').take(10))).toEqual([]);

  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: 'Mine.' });
  await expect(f.other.mutation(api.reedEvalFlags.unflagMessage, { assistantMessageId: f.replyId })).rejects.toThrow('not available');
  await expect(f.other.query(api.reedEvalFlags.listForThread, { threadId: f.threadId })).rejects.toThrow('Thread not found');
  expect(await f.other.query(api.reedEvalFlags.listForThread, { threadId: f.otherThreadId })).toEqual([]);
  expect((await flagFor(f, f.replyId))?.note).toBe('Mine.');
});

test('a finished reply keeps its brief and tool calls for evals, and the chat never receives them', async () => {
  const f = await fixture();
  const assistantMessageId = await f.t.run(ctx => ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'assistant', source: 'system', content: '', status: 'pending', createdAt: 400 }));
  await f.t.mutation(internal.reed.completeAssistantMessage, {
    assistantMessageId, threadId: f.threadId, attempt: 1, content: 'Done.', completedAt: 410, effects: { notes: [], retire: [], jobs: [] },
    evalMeta: { brief: 'Short brief.', toolCalls: ['goals'] },
  });
  expect((await f.t.run(ctx => ctx.db.get(assistantMessageId)))?.evalMeta).toEqual({ brief: 'Short brief.', toolCalls: ['goals'] });
  const page = await f.viewer.query(api.reed.listMessagesPaginated, { paginationOpts: { numItems: 50, cursor: null } });
  expect(page.page.length).toBeGreaterThan(0);
  expect(page.page.some(row => 'evalMeta' in row)).toBe(false);
});

test('export returns flagged turns newest first within the limit', async () => {
  const f = await fixture();
  vi.setSystemTime(1_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: 'First.' });
  vi.setSystemTime(2_000);
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.jobReplyId });
  const rows = await f.t.query(internal.reedEvalFlags.exportFlags, {});
  expect(rows.map(row => row.assistantMessageId)).toEqual([f.jobReplyId, f.replyId]);
  expect(rows[1]).toMatchObject({ note: 'First.', flaggedAt: 1_000, snapshot: { surface: 'chat' } });
  expect(await f.t.query(internal.reedEvalFlags.exportFlags, { limit: 1 })).toHaveLength(1);
});

test('deleting the account deletes its flags and the copies they hold', async () => {
  const f = await fixture();
  await f.viewer.mutation(api.reedEvalFlags.flagMessage, { assistantMessageId: f.replyId, note: 'Off.' });
  await f.t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect(await f.t.run(ctx => ctx.db.query('reedEvalFlags').take(10))).toEqual([]);
});
