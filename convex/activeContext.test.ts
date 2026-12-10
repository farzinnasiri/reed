/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import schema from './schema';
import { internal } from './_generated/api';
const modules = import.meta.glob('./**/*.ts');

// The conversation's scratchpad lives on the thread: a reply saves it, the next reply loads it,
// an empty one clears it, and a reply that carries none leaves it alone.

const NO_EFFECTS = { notes: [], retire: [], jobs: [] };
const SCRATCHPAD = { topic: 'Sore left knee', mountedSkills: [{ name: 'pain-and-niggles', turnsLeft: 3 }], established: ['Hurts on stairs'], openQuestions: ['Any swelling?'], updatedAt: 10 };

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    return { profileId, threadId };
  });
  let at = 10;
  const reply = async (effects: Record<string, unknown>) => {
    at += 10;
    const { userMessageId, assistantMessageId } = await t.run(async ctx => ({
      userMessageId: await ctx.db.insert('reedMessages', { profileId: ids.profileId, threadId: ids.threadId, role: 'user', source: 'typed', content: 'Knee.', status: 'sent', createdAt: at }),
      assistantMessageId: await ctx.db.insert('reedMessages', { profileId: ids.profileId, threadId: ids.threadId, role: 'assistant', source: 'system', content: '', status: 'pending', createdAt: at + 1 }),
    }));
    await t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId, threadId: ids.threadId, userMessageId, attempt: 1, content: 'Okay.', completedAt: at + 2, effects: { ...NO_EFFECTS, ...effects } });
    return { userMessageId, assistantMessageId };
  };
  const thread = () => t.run(ctx => ctx.db.get(ids.threadId));
  return { t, ...ids, reply, thread };
}

test('a reply saves the active context on the thread and the next turn loads it', async () => {
  const f = await fixture();
  await f.reply({ activeContext: SCRATCHPAD });
  expect((await f.thread())?.activeContext).toEqual(SCRATCHPAD);

  const next = await f.t.run(async ctx => ({
    userMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'user', source: 'typed', content: 'No swelling.', status: 'sent', createdAt: 100 }),
    assistantMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'assistant', source: 'system', content: '', status: 'pending', createdAt: 101 }),
  }));
  const loaded = await f.t.query(internal.reed.loadAssistantContext, { assistantMessageId: next.assistantMessageId, clientNow: 102, priorLastMessageAt: 22, recentTurnCount: 6, reentryState: 'hot', threadId: f.threadId, userMessageId: next.userMessageId });
  expect(loaded.thread.activeContext).toEqual(SCRATCHPAD);
});

test('a reply without an active context leaves it, and an empty one clears it', async () => {
  const f = await fixture();
  await f.reply({ activeContext: SCRATCHPAD });
  await f.reply({});
  expect((await f.thread())?.activeContext).toEqual(SCRATCHPAD);
  await f.reply({ activeContext: { topic: null, mountedSkills: [], established: [], openQuestions: [], updatedAt: 40 } });
  expect((await f.thread())?.activeContext).toBeUndefined();
});

test('the tool kits Reed used are kept with the scratchpad, and a scratchpad with only kits is not cleared', async () => {
  const f = await fixture();
  const withKits = { ...SCRATCHPAD, kits: [{ name: 'planning', turnsLeft: 3 }] };
  await f.reply({ activeContext: withKits });
  expect((await f.thread())?.activeContext).toEqual(withKits);
  const kitsOnly = { topic: null, mountedSkills: [], kits: [{ name: 'planning', turnsLeft: 2 }], established: [], openQuestions: [], updatedAt: 50 };
  await f.reply({ activeContext: kitsOnly });
  expect((await f.thread())?.activeContext).toEqual(kitsOnly);
});

test('the scratchpad saves skills that stay while the conversation is hot, and the one-time routes', async () => {
  const f = await fixture();
  const current = { topic: null, mountedSkills: [{ name: 'pain-and-niggles' }], routedOnce: ['load-and-recovery'], established: [], openQuestions: [], updatedAt: 30 };
  await f.reply({ activeContext: current });
  expect((await f.thread())?.activeContext).toEqual(current);
});
