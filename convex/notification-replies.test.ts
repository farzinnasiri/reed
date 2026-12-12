/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

// Answering Reed from a notification: the key in a push posts one message, and his answer comes
// back as a push whatever the hour.

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-11-06T15:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const NO_EFFECTS = { notes: [], retire: [], jobs: [] };

type Push = { body: string; categoryId?: string; data: Record<string, string>; title: string };
let pushes: Push[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('CONVEX_SITE_URL', 'https://reed.example');
  pushes = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const sent = JSON.parse(init.body) as Push[];
    pushes.push(...sent);
    return Response.json({ data: sent.map((_, index) => ({ id: `ticket-${index}`, status: 'ok' })) });
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function phone() {
  const t = convexTest(schema, modules);
  const { profileId, deviceId, reedMessageId } = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1 });
    const deviceId = await ctx.db.insert('notificationDevices', {
      authUserId: 'test|owner', clientInstallId: 'phone', enabled: true, expoPushToken: 'ExponentPushToken[abc]',
      lastRegisteredAt: NOW, lastSeenAt: NOW, platform: 'ios', profileId,
    });
    const threadId = await ctx.db.insert('reedThreads', { createdAt: 1, profileId, status: 'active', updatedAt: 1 });
    const reedMessageId = await ctx.db.insert('reedMessages', {
      content: 'How is the shoulder?', createdAt: NOW - 1, profileId, role: 'assistant', source: 'background_coach', status: 'sent', threadId,
    });
    return { profileId, deviceId, reedMessageId };
  });
  const push = async (data: Record<string, string>) => {
    await t.mutation(internal.notificationIntents.enqueueIntent, {
      body: 'How is the shoulder?', createdBy: 'test', data, dedupeKey: `push:${pushes.length}`, kind: 'coach_catchup', priority: 'normal',
      profileId, scheduledFor: Date.now(), title: 'Reed',
    });
    await t.action(internal.notificationDelivery.sendDueIntents, {});
    return pushes.at(-1)!;
  };
  const reply = (body: unknown) => t.fetch('/notification-reply', { body: JSON.stringify(body), method: 'POST' });
  const messages = () => t.run(ctx => ctx.db.query('reedMessages').withIndex('by_profile_id_and_client_nonce', q => q.eq('profileId', profileId)).collect());
  const written = async () => (await messages()).filter(({ role }) => role === 'user');
  const pending = async () => (await messages()).find(({ status }) => status === 'pending');
  const answer = async (content: string) => {
    const row = (await pending())!;
    return await t.mutation(internal.reed.completeAssistantMessage, {
      assistantMessageId: row._id, attempt: 1, completedAt: Date.now(), content, effects: NO_EFFECTS, threadId: row.threadId,
    });
  };
  return { t, profileId, deviceId, reedMessageId, push, reply, written, pending, answer };
}

test('a message from Reed can be answered from its notification, once', async () => {
  const f = await phone();
  const { categoryId, data } = await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });
  expect(categoryId).toBe('reed_message');
  expect(data).toMatchObject({ profileId: f.profileId, replyUrl: 'https://reed.example/notification-reply', screen: 'reed' });

  expect((await f.reply({ key: data.replyKey, text: ' Better today. ' })).status).toBe(204);
  // The phone did not hear back and sends it again.
  expect((await f.reply({ key: data.replyKey, text: ' Better today. ' })).status).toBe(204);

  expect(await f.written()).toMatchObject([{ clientNonce: `notification:${data.replyId}`, content: 'Better today.', status: 'sent', quote: { messageId: f.reedMessageId, role: 'assistant' } }]);
  expect(await f.pending()).toBeDefined();
  // The key itself is not kept.
  const intent = await f.t.run(ctx => ctx.db.get(data.replyId as Id<'notificationIntents'>));
  expect(JSON.stringify(intent)).not.toContain(data.replyKey);
});

test('a notification that is not a message cannot be answered', async () => {
  const f = await phone();
  const { categoryId, data } = await f.push({ screen: 'workout' });
  expect(categoryId).toBeUndefined();
  expect(data.replyKey).toBeUndefined();
});

test('a wrong key, an old one, or a signed-out phone posts nothing', async () => {
  const f = await phone();
  const { data } = await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });

  expect((await f.reply({ key: 'guess', text: 'Hello' })).status).toBe(404);
  expect((await f.reply({ key: data.replyKey, text: '   ' })).status).toBe(400);
  expect((await f.reply({ key: data.replyKey, text: 'x'.repeat(8001) })).status).toBe(400);
  expect((await f.reply('nonsense')).status).toBe(400);

  await f.t.run(ctx => ctx.db.patch(f.deviceId, { enabled: false }));
  expect((await f.reply({ key: data.replyKey, text: 'Hello' })).status).toBe(404);
  await f.t.run(ctx => ctx.db.patch(f.deviceId, { enabled: true }));

  vi.setSystemTime(NOW + 8 * DAY);
  expect((await f.reply({ key: data.replyKey, text: 'Hello' })).status).toBe(404);
  expect(await f.written()).toEqual([]);
});

test('his answer comes back as a notification: in quiet hours, at once, and answerable', async () => {
  const f = await phone();
  const { data } = await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });
  await f.t.run(async ctx => {
    const preferences = await ctx.db.query('notificationPreferences').withIndex('by_profile_id', q => q.eq('profileId', f.profileId)).unique();
    await ctx.db.patch(preferences!._id, { maxPerDay: 1, quietHoursEnd: '23:59', quietHoursStart: '00:00' });
  });
  await f.reply({ key: data.replyKey, text: 'Better today.' });
  vi.setSystemTime(NOW + 10_000);
  await f.answer('**Good.** Press *today*, light.');
  await f.t.action(internal.notificationDelivery.sendDueIntents, {});

  expect(pushes).toHaveLength(2);
  expect(pushes[1]).toMatchObject({ body: 'Good. Press today, light.', categoryId: 'reed_message', title: 'Reed' });
  vi.setSystemTime(NOW + 20_000);
  expect((await f.reply({ key: pushes[1]!.data.replyKey, text: 'On it.' })).status).toBe(204);
  expect((await f.written()).map(({ content }) => content).sort()).toEqual(['Better today.', 'On it.']);
});

test('an answer does not use up what Reed may send on his own', async () => {
  const f = await phone();
  const { data } = await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });
  await f.reply({ key: data.replyKey, text: 'Better today.' });
  vi.setSystemTime(NOW + 3 * 60 * 60 * 1000);
  await f.answer('Good.');
  await f.t.action(internal.notificationDelivery.sendDueIntents, {});
  expect(pushes).toHaveLength(2);

  vi.setSystemTime(NOW + 3 * 60 * 60 * 1000 + 60_000);
  await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });
  expect(pushes).toHaveLength(3);
});

test('a reply that failed says so; one to a message typed in the app stays quiet', async () => {
  const f = await phone();
  const { data } = await f.push({ reedMessageId: f.reedMessageId, screen: 'reed' });
  await f.reply({ key: data.replyKey, text: 'Better today.' });
  const row = (await f.pending())!;
  vi.setSystemTime(NOW + 10_000);
  await f.t.mutation(internal.reed.failAssistantMessage, { assistantMessageId: row._id, attempt: 1, error: 'boom', failedAt: NOW + 10_000 });
  await f.t.action(internal.notificationDelivery.sendDueIntents, {});
  expect(pushes.at(-1)?.body).toBe('I couldn\'t answer that just now. Open the chat to try again.');

  const inApp = await f.t.run(async ctx => {
    await ctx.db.insert('reedMessages', { clientNonce: 'typed-1', content: 'Hi', createdAt: NOW + 20_000, profileId: f.profileId, role: 'user', source: 'typed', status: 'sent', threadId: row.threadId });
    return await ctx.db.insert('reedMessages', { attempt: 1, content: '', createdAt: NOW + 20_001, profileId: f.profileId, role: 'assistant', source: 'system', status: 'pending', threadId: row.threadId });
  });
  vi.setSystemTime(NOW + 30_000);
  expect(inApp).toBe((await f.pending())?._id);
  await f.answer('Hi.');
  await f.t.action(internal.notificationDelivery.sendDueIntents, {});
  expect(pushes).toHaveLength(2);
});
