/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import { toEngineMessage } from './reed';

// Answering one message directly (swipe to reply): the quote is kept on the reply, and Reed reads
// it with their words, in the turn that answers it and in later history.

const START = 1_000_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); });
afterEach(() => vi.useRealTimers());

async function fixture() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1 }));
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  const threadId = await t.run(ctx => ctx.db.insert('reedThreads', { createdAt: 1, profileId, status: 'active', updatedAt: 1 }));
  const reedSaid = await t.run(ctx => ctx.db.insert('reedMessages', {
    content: 'Try **3x5 at 80 kg** on Thursday,\nthen deload.', createdAt: START - 60_000, profileId, role: 'assistant', source: 'system', status: 'sent', threadId,
  }));
  return { t, viewer, profileId, threadId, reedSaid };
}
const modules = import.meta.glob('./**/*.ts');

test('a reply keeps the message it answers, and Reed reads them together', async () => {
  const f = await fixture();
  const sent = await f.viewer.mutation(api.reed.sendMessage, { content: 'Can it be Friday?', source: 'typed', quoteId: f.reedSaid });
  const row = await f.t.run(ctx => ctx.db.get(sent.userMessageId));
  expect(row?.quote).toEqual({ messageId: f.reedSaid, role: 'assistant', excerpt: 'Try **3x5 at 80 kg** on Thursday, then deload.' });
  expect(row?.content).toBe('Can it be Friday?');

  const batch = await f.t.mutation(internal.reedReplies.beginReply, { assistantMessageId: sent.assistantMessageId!, attempt: 1 });
  expect(batch?.messages[0]?.content).toBe('(replying to your message: "Try **3x5 at 80 kg** on Thursday, then deload.")\nCan it be Friday?');
  expect(toEngineMessage(row!).content).toContain('(replying to your message:');

  // The thread shows the quote with the message.
  const listed = await f.viewer.query(api.reed.listMessages, {});
  expect(JSON.stringify(listed)).toContain('"quote"');
});

test('a quote that cannot be shown is dropped, never the message', async () => {
  const f = await fixture();
  const other = await f.t.run(async ctx => {
    const otherProfile = await ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 });
    const otherThread = await ctx.db.insert('reedThreads', { createdAt: 1, profileId: otherProfile, status: 'active', updatedAt: 1 });
    return await ctx.db.insert('reedMessages', { content: 'Private.', createdAt: 1, profileId: otherProfile, role: 'assistant', source: 'system', status: 'sent', threadId: otherThread });
  });
  const sent = await f.viewer.mutation(api.reed.sendMessage, { content: 'What about this?', source: 'typed', quoteId: other });
  const row = await f.t.run(ctx => ctx.db.get(sent.userMessageId));
  expect(row?.content).toBe('What about this?');
  expect(row?.quote).toBeUndefined();
});
