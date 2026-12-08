/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
// 2026-12-08 23:30 in Los Angeles is already 2026-12-09 07:30 UTC.
const NOW = Date.parse('2026-12-09T07:30:00Z');
const DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

test('ready plans expire after their local day, or a week after they were written when unscheduled', async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|owner', email: 'owner@example.test', timeZone: 'America/Los_Angeles', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { createdAt: 1, profileId, status: 'active', updatedAt: 1 });
    const sourceMessageId = await ctx.db.insert('reedMessages', { content: 'Plan', createdAt: 1, profileId, role: 'assistant', source: 'typed', status: 'sent', threadId });
    const plan = (title: string, fields: { scheduledForAt?: number; updatedAt: number; status?: 'ready' | 'started' }) => ctx.db.insert('plannedSessions', {
      createdAt: fields.updatedAt, creator: 'reed', exercises: [], profileId, revision: 1, sourceMessageId, status: fields.status ?? 'ready', title, ...fields,
    });
    return {
      // 7 Dec local: passed.
      yesterday: await plan('Yesterday', { scheduledForAt: Date.parse('2026-12-07T18:00:00Z'), updatedAt: NOW - 3 * DAY }),
      // 8 Dec 09:00 local, which is still today in Los Angeles although UTC has moved on.
      today: await plan('Today', { scheduledForAt: Date.parse('2026-12-08T17:00:00Z'), updatedAt: NOW - DAY }),
      future: await plan('Friday', { scheduledForAt: NOW + 2 * DAY, updatedAt: NOW - 10 * DAY }),
      staleUnscheduled: await plan('Whenever', { updatedAt: NOW - 8 * DAY }),
      freshUnscheduled: await plan('Soon', { updatedAt: NOW - 2 * DAY }),
      started: await plan('Started', { scheduledForAt: Date.parse('2026-12-01T18:00:00Z'), updatedAt: NOW - 9 * DAY, status: 'started' }),
    };
  });

  expect(await t.mutation(internal.plannedSessions.expireStalePlans, {})).toEqual({ expired: 2 });
  const status = await t.run(async ctx => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([key, id]) => [key, (await ctx.db.get(id))?.status]))));
  expect(status).toEqual({ yesterday: 'expired', today: 'ready', future: 'ready', staleUnscheduled: 'expired', freshUnscheduled: 'ready', started: 'started' });
  // Running again changes nothing.
  expect(await t.mutation(internal.plannedSessions.expireStalePlans, {})).toEqual({ expired: 0 });

  // An expired plan still shows its card, and cannot be started.
  const viewer = t.withIdentity({ email: 'owner@example.test', tokenIdentifier: 'test|owner' });
  expect(await viewer.query(api.plannedSessions.getPlannedSession, { plannedSessionId: ids.yesterday })).toMatchObject({ status: 'expired' });
  await expect(viewer.mutation(api.plannedSessions.startPlannedSession, { plannedSessionId: ids.yesterday, expectedRevision: 1 })).rejects.toThrow(/expired/);
  expect((await viewer.query(api.plannedSessions.listPlannedSessions, {})).map(plan => plan.title).sort()).toEqual(['Friday', 'Soon', 'Today']);
});
