/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { internal } from './_generated/api';

// The state summary as the engine receives it: gathered from real tables by readState, through
// both the reply path (loadTurnExtras) and the quiet path (loadPersonContext, which evals use).

const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NOW = Date.parse('2026-11-11T12:00:00Z');
const DAY = 86_400_000;

const squat = {
  aliases: [] as string[], canonicalFamily: 'squat', contextTags: [] as string[], equipment: ['barbell'], exerciseClass: 'strength', exerciseId: 'back-squat',
  isCardio: false, isHold: false, isSupportedInLiveSession: true, jointsEmphasized: [] as string[], mainMuscleGroups: ['quads', 'glute max'], movementPatterns: [] as string[],
  name: 'Barbell Back Squat', rawMetricRecipe: '', recipeKey: 'standard_load' as const, searchText: 'barbell back squat', secondaryMuscleGroups: [] as string[], skillTags: [] as string[],
  supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false,
};

async function fixture() {
  vi.setSystemTime(NOW);
  const t = convexTest(schema, modules);
  const profileId = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', timeZone: 'Europe/Rome', updatedAt: 1 });
    const exerciseCatalogId = await ctx.db.insert('exerciseCatalog', squat);
    const workout = async (daysBack: number, note?: string) => {
      const startedAt = NOW - daysBack * DAY - 3 * 3_600_000;
      const sessionId = await ctx.db.insert('liveSessions', { profileId, status: 'ended', startedAt, endedAt: startedAt + 50 * 60_000, activeProcess: null, ...(note ? { userNotes: note } : {}) });
      for (let set = 1; set <= 10; set += 1) {
        await ctx.db.insert('activityLogs', { profileId, sessionId, exerciseCatalogId, loggedAt: startedAt + set * 60_000, metrics: { load: 100, reps: 5 }, recipeKey: 'standard_load', setNumber: set, source: 'live_session', warmup: false });
      }
    };
    // Their usual: a workout every third day, then four recent ones with notes.
    for (let back = 80; back >= 20; back -= 3) await workout(back);
    await workout(13, 'Knee sore after the last set of squats.');
    await workout(11, 'Slept badly.');
    await workout(9);
    await workout(5, 'Tired but fine.');
    await ctx.db.insert('evidence', { profileId, kind: 'activity', title: 'Climbing', summary: 'Bouldering for two hours.', observedAt: NOW - 2 * DAY, durationMinutes: 120, perceivedLoad: 'hard', bodyRegions: ['forearms'], source: 'chat', confidence: 'stated', status: 'active', createdAt: NOW, updatedAt: NOW });
    for (const [back, kg] of [[28, 80], [21, 79], [14, 78], [7, 77], [0, 76]] as const) {
      await ctx.db.insert('bodyMeasurements', { profileId, metricKey: 'body_weight', observedAt: NOW - back * DAY - 3_600_000, source: 'manual', unit: 'kg', value: kg });
    }
    return profileId;
  });
  return { t, profileId };
}

test('the turn context carries load against their usual, told activities, notes the timeline does not show, and bodyweight', async () => {
  const { t, profileId } = await fixture();
  const extras = await t.query(internal.reedEngineData.loadTurnExtras, { profileId, now: NOW });
  expect(extras.state).toEqual([
    // One workout of ten sets this week, against eight a fortnight (24 sets a week) before.
    'The last 7 days were light, about 42% of their usual week by working sets: they are already doing less.',
    'Last 7 days: 2 sessions (1 told in chat), 10 working sets, 2 h 50 min.',
    'Last 28 days: 8 sessions (1 told in chat), 70 working sets, 7 h 50 min. That is 18 working sets a week, about their usual 24 working sets a week in the 8 weeks before.',
    'Told you about lately: 2026-11-09, Climbing, 120 min, hard load, forearms.',
    // The three newest workouts' notes are in the app timeline already.
    'Their workout notes lately: 2026-10-29 "Knee sore after the last set of squats.".',
    'Bodyweight 76 kg on 2026-11-11, down about 1 kg a week over 4 weeks (5 weigh-ins); a fast drop, more than 1% of bodyweight a week.',
  ]);
  expect(extras.momentum[0]).toBe('Last trained 2 days ago, on Monday.');

  const person = await t.query(internal.reedEngineData.loadPersonContext, { profileId, now: NOW });
  expect(person.state).toEqual(extras.state);
});

test('a workout in progress counts as today, before its first set', async () => {
  const { t, profileId } = await fixture();
  const later = NOW + 20 * DAY;
  vi.setSystemTime(later);
  const resting = await t.query(internal.reedEngineData.loadTurnExtras, { profileId, now: later });
  expect(resting.state[0]).toMatch(/^Already resting: nothing logged or mentioned for 22 days/);
  await t.run(ctx => ctx.db.insert('liveSessions', { profileId, status: 'active', startedAt: later - 60_000, activeProcess: null }));
  const training = await t.query(internal.reedEngineData.loadTurnExtras, { profileId, now: later });
  expect(training.state.join(' ')).not.toMatch(/resting/);
  expect(training.momentum[0]).toBe('Trained today.');
});
