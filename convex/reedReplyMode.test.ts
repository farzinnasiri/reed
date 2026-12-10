/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { EXPIRY_GRACE_MS, REPLY_BUDGET_MS, THINKING_REPLY_BUDGET_MS } from './reedEngineBudget';
import { BURST_WINDOW_MS } from './reedReplies';
const modules = import.meta.glob('./**/*.ts');

// Fast and Thinking replies (docs/state-machines.md §4): the mode a reply starts in, what keeps
// it (double texts, retries, follow-ups) and the escalation a Fast reply can make.

const NO_EFFECTS = { notes: [], retire: [], jobs: [] };
const START = 1_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

async function fixture() {
  const t = convexTest(schema, modules);
  await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1 }));
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  let clock = START;
  const send = async (content: string, replyMode?: 'fast' | 'thinking') => {
    clock += 1_000;
    vi.setSystemTime(clock);
    return await viewer.mutation(api.reed.sendMessage, { content, source: 'typed', clientNow: clock, ...(replyMode ? { replyMode } : {}) });
  };
  const tick = (ms: number) => { clock += ms; vi.setSystemTime(clock); return clock; };
  const get = (id: Id<'reedMessages'>) => t.run(ctx => ctx.db.get(id));
  const pending = (threadId: Id<'reedThreads'>) => t.run(ctx => ctx.db.query('reedMessages').withIndex('by_thread_id_and_status', q => q.eq('threadId', threadId).eq('status', 'pending')).take(5));
  const scheduled = () => t.run(ctx => ctx.db.system.query('_scheduled_functions').collect());
  return { t, viewer, send, tick, get, pending, scheduled };
}

test('a reply is Fast unless the message asks for Thinking, and the mode is validated', async () => {
  const f = await fixture();
  const fast = await f.send('How was my week?');
  expect((await f.get(fast.assistantMessageId!))?.replyMode).toBe('fast');
  await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: fast.assistantMessageId!, attempt: 1 });
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId: fast.assistantMessageId!, threadId: fast.threadId, attempt: 1, content: 'Good.', completedAt: f.tick(2_000), effects: NO_EFFECTS });

  const thinking = await f.send('Plan my next six weeks around my knee.', 'thinking');
  expect((await f.get(thinking.assistantMessageId!))?.replyMode).toBe('thinking');

  await expect(f.viewer.mutation(api.reed.sendMessage, { content: 'x', source: 'typed', replyMode: 'slow' as never })).rejects.toThrow(/Validator error/);
});

test('the run gets the budget of its mode; the expiry always waits for the Thinking budget, since Fast may escalate', async () => {
  const f = await fixture();
  const fast = await f.send('Hi.');
  const thinking = await (async () => {
    await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: fast.assistantMessageId!, attempt: 1 });
    await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId: fast.assistantMessageId!, threadId: fast.threadId, attempt: 1, content: 'Hi.', completedAt: f.tick(2_000), effects: NO_EFFECTS });
    return await f.send('Why has my bench stalled?', 'thinking');
  })();
  const jobs = await f.scheduled();
  const respond = (id: Id<'reedMessages'>) => jobs.find(job => job.name.includes('respond') && (job.args[0] as { assistantMessageId: string }).assistantMessageId === id);
  const expiry = (id: Id<'reedMessages'>) => jobs.find(job => job.name.includes('expireAssistantReply') && (job.args[0] as { assistantMessageId: string }).assistantMessageId === id);
  expect((respond(fast.assistantMessageId!)!.args[0] as { budgetMs: number }).budgetMs).toBe(REPLY_BUDGET_MS.chat);
  expect((respond(thinking.assistantMessageId!)!.args[0] as { budgetMs: number }).budgetMs).toBe(THINKING_REPLY_BUDGET_MS.chat);
  const fastSent = START + 1_000;
  expect(expiry(fast.assistantMessageId!)!.scheduledTime).toBe(fastSent + BURST_WINDOW_MS + THINKING_REPLY_BUDGET_MS.chat + EXPIRY_GRACE_MS);
});

test('a message that joins a running reply does not change its mode', async () => {
  const f = await fixture();
  const first = await f.send('How is my squat?');
  const second = await f.send('Actually think hard about it', 'thinking');
  expect(second.assistantMessageId).toBeNull();
  expect(await f.pending(first.threadId)).toHaveLength(1);
  expect((await f.get(first.assistantMessageId!))?.replyMode).toBe('fast');
});

test('escalation is recorded on the reply by the run that owns it; a retry keeps the chosen mode and forgets the escalation', async () => {
  const f = await fixture();
  const sent = await f.send('My knee hurts when I squat.', 'fast');
  const replyId = sent.assistantMessageId!;
  await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: replyId, attempt: 1 });
  await f.t.mutation(internal.reedReplies.escalateReply, { assistantMessageId: replyId, attempt: 2 });
  expect((await f.get(replyId))?.replyEscalated).toBeUndefined();
  await f.t.mutation(internal.reedReplies.escalateReply, { assistantMessageId: replyId, attempt: 1 });
  expect(await f.get(replyId)).toMatchObject({ replyMode: 'fast', replyEscalated: true });

  await f.t.mutation(internal.reed.failAssistantMessage, { assistantMessageId: replyId, attempt: 1, error: 'Synthetic.', failedAt: f.tick(1_000) });
  f.tick(1_000);
  await f.viewer.mutation(api.reed.retryAssistantMessage, { assistantMessageId: replyId });
  const retried = await f.get(replyId);
  expect(retried).toMatchObject({ status: 'pending', attempt: 2, replyMode: 'fast' });
  expect(retried?.replyEscalated).toBeUndefined();

  // A Thinking reply retried stays Thinking.
  await f.t.mutation(internal.reed.failAssistantMessage, { assistantMessageId: replyId, attempt: 2, error: 'Synthetic.', failedAt: f.tick(1_000) });
  await f.t.run(ctx => ctx.db.patch(replyId, { replyMode: 'thinking' }));
  f.tick(1_000);
  await f.viewer.mutation(api.reed.retryAssistantMessage, { assistantMessageId: replyId });
  expect(await f.get(replyId)).toMatchObject({ status: 'pending', attempt: 3, replyMode: 'thinking' });
  const jobs = await f.scheduled();
  const last = jobs.filter(job => job.name.includes('respond')).at(-1)!;
  expect((last.args[0] as { attempt: number; budgetMs: number })).toMatchObject({ attempt: 3, budgetMs: THINKING_REPLY_BUDGET_MS.chat });
});

test('what they send while a Thinking reply is writing gets a Thinking follow-up', async () => {
  const f = await fixture();
  const sent = await f.send('Build me a block.', 'thinking');
  const run = { assistantMessageId: sent.assistantMessageId!, attempt: 1 };
  await f.t.mutation(internal.reedReplies.beginReply, run);
  await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: true });
  await f.send('Four weeks, not six');
  await f.t.mutation(internal.reed.completeAssistantMessage, { ...run, threadId: sent.threadId, content: 'Here it is.', completedAt: f.tick(2_000), effects: NO_EFFECTS });
  const [followUp] = await f.pending(sent.threadId);
  expect(followUp.replyMode).toBe('thinking');
});
