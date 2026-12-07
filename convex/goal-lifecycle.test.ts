/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

function target(profileId: Id<'profiles'>, status: 'active' | 'archived' | 'missed') {
  return {
    createdAt: 1,
    endsAt: 10_000,
    previewText: 'Train',
    profileId,
    progressSummary: { current: 0, currentLabel: '0', required: 1, requiredLabel: '1' },
    rule: { cadence: 'total' as const, exerciseCatalogId: null, metricKind: 'trainingDays' as const, threshold: 1, thresholdUnit: 'days' as const },
    startsAt: 1,
    status,
    title: 'Train',
    updatedAt: 1,
    ...(status === 'archived' ? { archivedAt: 50 } : {}),
  };
}

test('completing an archived goal does not put it back on the list', async () => {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1,
  }));
  const viewer = t.withIdentity({ email: 'owner@example.test', tokenIdentifier: 'test|owner' });
  const targetId = await t.run(ctx => ctx.db.insert('trainingTargets', target(profileId, 'archived')));

  const completed = await viewer.mutation(api.trainingTargets.completeManually, { targetId });
  expect(completed?.status).toBe('archived');
  expect(completed?.archivedAt).toBe(50);
  const visible = await viewer.query(api.trainingTargets.list, {});
  expect(visible.map(row => row._id)).not.toContain(targetId);

  await viewer.mutation(api.trainingTargets.archive, { targetId });
  expect((await t.run(ctx => ctx.db.get(targetId)))?.archivedAt).toBe(50);
});

test('a missed goal stays missed when recomputed', async () => {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1,
  }));
  const viewer = t.withIdentity({ email: 'owner@example.test', tokenIdentifier: 'test|owner' });
  const targetId = await t.run(ctx => ctx.db.insert('trainingTargets', target(profileId, 'missed')));
  const result = await viewer.mutation(api.trainingTargets.recompute, { targetId });
  expect(result?.status).toBe('missed');
});
