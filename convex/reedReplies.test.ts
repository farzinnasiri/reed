/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
const modules = import.meta.glob('./**/*.ts');

// The reply state machine (docs/state-machines.md §4):
// received → reading → looking → writing → sent | failed, one pending reply per thread,
// double texting folded in while thinking, a follow-up for what arrives while writing.

const NO_EFFECTS = { notes: [], retire: [], jobs: [] };
const START = 1_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

async function fixture() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1 }));
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  let clock = START;
  /** The person sends a message a second after the last thing that happened. */
  const send = async (content: string, at = clock + 1_000) => {
    clock = at;
    vi.setSystemTime(at);
    return await viewer.mutation(api.reed.sendMessage, { content, source: 'typed', clientNow: at });
  };
  const tick = (ms: number) => { clock += ms; vi.setSystemTime(clock); return clock; };
  const get = (id: Id<'reedMessages'>) => t.run(ctx => ctx.db.get(id));
  const pending = (threadId: Id<'reedThreads'>) => t.run(ctx => ctx.db.query('reedMessages').withIndex('by_thread_id_and_status', q => q.eq('threadId', threadId).eq('status', 'pending')).take(5));
  const rows = (threadId: Id<'reedThreads'>) => t.run(ctx => ctx.db.query('reedMessages').withIndex('by_thread_id_and_created_at', q => q.eq('threadId', threadId)).take(100));
  return { t, viewer, profileId, send, tick, get, pending, rows };
}

/** Sends, then starts the reply's run: received → reading. */
async function begun(f: Awaited<ReturnType<typeof fixture>>, ...messages: string[]) {
  const first = await f.send(messages[0]);
  for (const message of messages.slice(1)) await f.send(message);
  const replyId = first.assistantMessageId!;
  const batch = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: replyId, attempt: 1 });
  return { threadId: first.threadId, replyId, batch: batch!, run: { assistantMessageId: replyId, attempt: 1 } };
}

test('received: the first message makes one pending reply; messages sent meanwhile join it, never a second reply', async () => {
  const f = await fixture();
  const first = await f.send('How was my week?');
  expect(first.assistantMessageId).not.toBeNull();
  expect(await f.get(first.assistantMessageId!)).toMatchObject({ status: 'pending', attempt: 1, answersFrom: START + 1_000 });
  expect((await f.get(first.assistantMessageId!))?.replyStage).toBeUndefined();

  const second = await f.send('And should I rest tomorrow?');
  expect(second.assistantMessageId).toBeNull();
  expect(await f.pending(first.threadId)).toHaveLength(1);

  // Both are answered together once the burst window has passed and the run starts.
  const batch = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: first.assistantMessageId!, attempt: 1 });
  expect(batch?.messages.map(message => message.content)).toEqual(['How was my week?', 'And should I rest tomorrow?']);
});

test('reading: beginReply takes the batch, moves the watermark, and refuses an attempt it does not own', async () => {
  const f = await fixture();
  const { threadId, replyId, batch } = await begun(f, 'One.', 'Two.');
  const reply = await f.get(replyId);
  expect(reply).toMatchObject({ replyStage: 'reading', answersFrom: batch.messages[0].createdAt, answersThrough: batch.messages[1].createdAt });
  expect((await f.t.run(ctx => ctx.db.get(threadId)))?.takenThrough).toBe(batch.messages[1].createdAt);
  expect(await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: replyId, attempt: 2 })).toBeNull();
});

test('looking: an honest label, folded double texts, and writing closes the door to more', async () => {
  const f = await fixture();
  const { threadId, replyId, run } = await begun(f, 'How is my squat?');
  await f.t.mutation(internal.reedReplies.setReplyActivity, { ...run, activity: 'Looking at your back squat' });
  expect(await f.get(replyId)).toMatchObject({ replyStage: 'looking', replyActivity: 'Looking at your back squat' });

  // Double text while it is looking: taken into this reply.
  await f.send('Compared to last month');
  const taken = await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: false });
  expect(taken.messages.map(message => message.content)).toEqual(['Compared to last month']);
  expect(await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: false })).toEqual({ messages: [], writing: false });

  // A message with a photo is not folded in mid-thought (photos are read before thinking).
  const photo = await f.send('This one');
  await f.t.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob(['x'], { type: 'image/jpeg' }));
    await ctx.db.insert('reedMessageAttachments', { messageId: photo.userMessageId, threadId, profileId: f.profileId, storageId, mediaType: 'image/jpeg', kind: 'image', status: 'pending', sortOrder: 0, createdAt: START, updatedAt: START });
  });
  expect((await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: false })).messages).toEqual([]);

  // Finishing with nothing new to take: writing. The label goes; it never moves back.
  expect(await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: true })).toEqual({ messages: [], writing: true });
  await f.t.mutation(internal.reedReplies.setReplyActivity, { ...run, activity: 'Running the numbers' });
  const writing = await f.get(replyId);
  expect(writing?.replyStage).toBe('writing');
  expect(writing?.replyActivity).toBeUndefined();
  await f.send('Also my knee');
  expect((await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: false })).messages).toEqual([]);
});

test('finishing with a message just arrived takes it in and keeps thinking', async () => {
  const f = await fixture();
  const { replyId, run } = await begun(f, 'Plan my week.');
  await f.send('Only three days though');
  const finish = await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: true });
  expect(finish).toEqual({ messages: [expect.objectContaining({ content: 'Only three days though' })], writing: false });
  expect((await f.get(replyId))?.replyStage).toBe('reading');
});

test('the holding line is a real message, at most one per reply, never once writing', async () => {
  const f = await fixture();
  const { threadId, replyId, run } = await begun(f, 'Why is my bench stuck?');
  f.tick(8_000);
  expect(await f.t.mutation(internal.reedReplies.sendHoldingLine, { ...run, content: 'pulling up your bench sessions, one sec' })).toBe(true);
  expect(await f.t.mutation(internal.reedReplies.sendHoldingLine, { ...run, content: 'still on it' })).toBe(false);
  const lines = (await f.rows(threadId)).filter(row => row.replyOf === replyId);
  expect(lines).toEqual([expect.objectContaining({ role: 'assistant', status: 'sent', content: 'pulling up your bench sessions, one sec' })]);

  const other = await begunAfter(f, threadId, replyId);
  await f.t.mutation(internal.reedReplies.steerReply, { ...other.run, take: false, finish: true });
  expect(await f.t.mutation(internal.reedReplies.sendHoldingLine, { ...other.run, content: 'on it' })).toBe(false);
});

/** Ends one reply and starts the next, for tests that need a fresh one. */
async function begunAfter(f: Awaited<ReturnType<typeof fixture>>, threadId: Id<'reedThreads'>, replyId: Id<'reedMessages'>) {
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId: replyId, threadId, attempt: 1, content: 'Done.', completedAt: f.tick(1_000), effects: NO_EFFECTS });
  const next = await f.send('Next question.');
  await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: next.assistantMessageId!, attempt: 1 });
  return { replyId: next.assistantMessageId!, run: { assistantMessageId: next.assistantMessageId!, attempt: 1 } };
}

test('sent: the reply moves to where it ended, splits into bubbles with the chips under the last, and answers what came in while writing', async () => {
  const f = await fixture();
  const { threadId, replyId, run } = await begun(f, 'How was my week?');
  f.tick(5_000);
  await f.t.mutation(internal.reedReplies.sendHoldingLine, { ...run, content: 'checking your sessions' });
  await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: true });
  const late = await f.send('Oh and I slept badly');
  expect(late.assistantMessageId).toBeNull();

  const completedAt = f.tick(4_000);
  const saved = await f.t.mutation(internal.reed.completeAssistantMessage, {
    assistantMessageId: replyId, threadId, attempt: 1, completedAt, effects: NO_EFFECTS,
    content: 'Solid week.', moreBubbles: ['Three sessions, legs twice.', 'Rest tomorrow?'], replies: ['Yes', 'No'],
  });
  expect(saved.status).toBe('completed');

  const reply = await f.get(replyId);
  expect(reply).toMatchObject({ status: 'sent', content: 'Solid week.', createdAt: completedAt, completedAt });
  for (const field of ['replyStage', 'replyActivity', 'answersFrom', 'answersThrough', 'holdingSentAt', 'replies'] as const) expect(reply?.[field]).toBeUndefined();
  const all = await f.rows(threadId);
  const bubbles = all.filter(row => row.replyOf === replyId && row.createdAt > completedAt - 1);
  expect(bubbles.map(row => [row.content, row.createdAt, row.replies])).toEqual([
    ['Three sessions, legs twice.', completedAt + 1, undefined],
    ['Rest tomorrow?', completedAt + 2, ['Yes', 'No']],
  ]);
  // Order in the chat: their message, the holding line, their late message, then the bubbles.
  const visible = all.filter(row => row.status === 'sent').map(row => row.content);
  expect(visible).toEqual(['How was my week?', 'checking your sessions', 'Oh and I slept badly', 'Solid week.', 'Three sessions, legs twice.', 'Rest tomorrow?']);

  // The late message gets a follow-up reply of its own, started straight away.
  const [followUp] = await f.pending(threadId);
  expect(followUp).toMatchObject({ answersFrom: (await f.get(late.userMessageId))!.createdAt, attempt: 1 });
  const batch = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: followUp._id, attempt: 1 });
  expect(batch?.messages.map(message => message.content)).toEqual(['Oh and I slept badly']);
});

test('failed: the reply moves to the end, keeps what it answers for a retry, and the chat keeps going', async () => {
  const f = await fixture();
  const { threadId, replyId, run, batch } = await begun(f, 'Plan me a block.');
  await f.t.mutation(internal.reedReplies.steerReply, { ...run, take: true, finish: true });
  const late = await f.send('Four weeks');
  const failedAt = f.tick(2_000);
  await f.t.mutation(internal.reed.failAssistantMessage, { ...run, error: 'Synthetic.', failedAt });
  expect(await f.get(replyId)).toMatchObject({ status: 'failed', createdAt: failedAt, answersFrom: batch.messages[0].createdAt, answersThrough: batch.messages[0].createdAt });
  expect((await f.get(replyId))?.replyStage).toBeUndefined();

  // What they sent while it was writing is answered by a follow-up; a retry waits for it.
  const [followUp] = await f.pending(threadId);
  expect(followUp.answersFrom).toBe((await f.get(late.userMessageId))!.createdAt);
  await expect(f.viewer.mutation(api.reed.retryAssistantMessage, { assistantMessageId: replyId })).rejects.toThrow(/still replying/);

  await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: followUp._id, attempt: 1 });
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId: followUp._id, threadId, attempt: 1, content: 'Four weeks noted.', completedAt: f.tick(1_000), effects: NO_EFFECTS });

  // The retry answers the same message again, not the one the follow-up already answered.
  f.tick(1_000);
  expect(await f.viewer.mutation(api.reed.retryAssistantMessage, { assistantMessageId: replyId })).toEqual({ assistantMessageId: replyId, status: 'pending' });
  const retried = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: replyId, attempt: 2 });
  expect(retried?.messages.map(message => message.content)).toEqual(['Plan me a block.']);
  expect(await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: replyId, attempt: 1 })).toBeNull();
});

test('a pending reply whose run died long ago is failed instead of blocking the chat', async () => {
  const f = await fixture();
  const first = await f.send('Hello?');
  f.tick(60 * 60 * 1000);
  const second = await f.send('Anyone there?');
  expect(second.assistantMessageId).not.toBeNull();
  expect(await f.get(first.assistantMessageId!)).toMatchObject({ status: 'failed' });
  expect(await f.pending(first.threadId)).toHaveLength(1);
});

test('the history window stays anchored across turns, then jumps forward to the newest rows', async () => {
  const f = await fixture();
  const first = await f.send('Start.');
  const threadId = first.threadId;
  // An old chat: 40 earlier rows.
  await f.t.run(async ctx => {
    for (let index = 0; index < 40; index += 1) await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId, role: index % 2 ? 'assistant' : 'user', source: index % 2 ? 'system' : 'typed', content: `Old ${index}.`, status: 'sent', createdAt: 100 + index, completedAt: 100 + index });
  });
  const begin = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: first.assistantMessageId!, attempt: 1 });
  expect(begin?.historyFrom).toBe(100 + 20); // the newest 20 earlier rows
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId: first.assistantMessageId!, threadId, attempt: 1, content: 'Hi.', completedAt: f.tick(1_000), effects: NO_EFFECTS });

  // The next turn reads from the same start, so the prompt's history begins the same way.
  const next = await f.send('Next.');
  const nextBegin = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: next.assistantMessageId!, attempt: 1 });
  expect(nextBegin?.historyFrom).toBe(120);
  const context = await f.t.query(internal.reed.loadAssistantContext, {
    assistantMessageId: next.assistantMessageId!, clientNow: f.tick(0), priorLastMessageAt: null, recentTurnCount: 20, reentryState: 'hot', threadId,
    userMessageId: next.userMessageId, batchMessageIds: [next.userMessageId], historyFrom: 120,
  });
  expect(context.recentMessages[0].content).toBe('Old 20.');
  expect(context.recentMessages.map(message => message.content).slice(-2)).toEqual(['Start.', 'Hi.']);
});

test('a reply scheduled before batches existed answers the message it was scheduled for', async () => {
  const f = await fixture();
  const { threadId, userMessageId, assistantMessageId } = await f.t.run(async ctx => {
    const threadId = await ctx.db.insert('reedThreads', { profileId: f.profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    const userMessageId = await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId, role: 'user', source: 'typed', content: 'Old style.', status: 'sent', createdAt: START - 10 });
    const assistantMessageId = await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 1, createdAt: START - 9 });
    return { threadId, userMessageId, assistantMessageId };
  });
  const batch = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId, attempt: 1, userMessageId });
  expect(batch?.messages.map(message => message._id)).toEqual([userMessageId]);
  expect((await f.t.run(ctx => ctx.db.get(threadId)))?.takenThrough).toBe(START - 10);
});
