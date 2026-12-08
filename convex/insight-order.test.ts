/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

async function profile() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    authUserId: 'test|owner', email: 'owner@example.test', updatedAt: 1,
  }));
  return { profileId, t };
}

test('a late insight cannot overwrite a newer one, and a failure cannot undo a success', async () => {
  const { profileId, t } = await profile();
  await t.mutation(internal.profileInsight.markStale, { profileId, reason: 'session_ended' });
  await t.mutation(internal.profileInsight.saveGenerated, {
    content: 'Current.', generation: 1, modelName: 'test', profileId, sourceChangedAt: 10, sourceFingerprint: 'a',
  });
  await t.mutation(internal.profileInsight.saveFailed, { error: 'late', generation: 1, profileId });
  let row = await t.run(ctx => ctx.db.query('profileInsights').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(row).toMatchObject({ content: 'Current.', status: 'active' });

  await t.mutation(internal.profileInsight.markStale, { profileId, reason: 'profile_updated' });
  await t.mutation(internal.profileInsight.saveGenerated, {
    content: 'Stale generation.', generation: 1, modelName: 'test', profileId, sourceChangedAt: 11, sourceFingerprint: 'old',
  });
  row = await t.run(ctx => ctx.db.query('profileInsights').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(row).toMatchObject({ content: 'Current.', generation: 2, status: 'stale' });

  await t.mutation(internal.profileInsight.saveFailed, { error: 'model down', generation: 2, profileId });
  await t.mutation(internal.profileInsight.saveGenerated, {
    content: 'Recovered.', generation: 2, modelName: 'test', profileId, sourceChangedAt: 12, sourceFingerprint: 'b',
  });
  row = await t.run(ctx => ctx.db.query('profileInsights').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(row).toMatchObject({ content: 'Recovered.', status: 'active' });
  await t.mutation(internal.profileInsight.saveFailed, { error: 'after success', generation: 2, profileId });
  row = await t.run(ctx => ctx.db.query('profileInsights').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(row?.status).toBe('active');
});

test('an older coaching reflection does not rewrite a newer one, and its failure does not either', async () => {
  const { profileId, t } = await profile();
  await t.run(ctx => ctx.db.insert('reedCoachingMemoryStates', {
    lastReconciledAt: 100, lastSourceFingerprint: 'current', lastSourceThroughAt: 100, lastStatus: 'completed', profileId,
  }));
  const reflection = (sourceThroughAt: number, mentalModel: string, status: 'active' | 'archived') => ({
    profileId, mentalModel, sourceFingerprint: `fp-${sourceThroughAt}`, sourceThroughAt,
    journeys: [{ key: 'strength', title: 'Strength', status, strength: 1, confidence: 1, summary: mentalModel }], notesToSave: [], notesToRetire: [],
  });
  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(50, 'Old model', 'archived'));
  expect(await t.run(ctx => ctx.db.query('journeys').collect())).toEqual([]);
  expect(await t.run(ctx => ctx.db.query('personModels').collect())).toEqual([]);

  await t.mutation(internal.reedCoachingMemory.saveReconciliationFailure, {
    error: 'late', failedAt: 100, profileId, sourceFingerprint: 'current', sourceThroughAt: 100,
  });
  let state = await t.run(ctx => ctx.db.query('reedCoachingMemoryStates').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(state).toMatchObject({ lastSourceThroughAt: 100, lastStatus: 'completed' });

  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(200, 'Newer.', 'active'));
  state = await t.run(ctx => ctx.db.query('reedCoachingMemoryStates').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(state).toMatchObject({ lastSourceThroughAt: 200, lastStatus: 'completed' });
  const model = await t.run(ctx => ctx.db.query('personModels').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique());
  expect(model?.summary).toBe('Newer.');
  expect((await t.run(ctx => ctx.db.query('journeys').collect())).map(journey => [journey.slug, journey.status])).toEqual([['strength', 'leading']]);
});
