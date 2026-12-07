/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { findExercise } from './reedTrainingContext';
import { loadRecentAppTimeline } from './reed';

const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NOW = Date.parse('2026-11-11T12:00:00Z');
const DAY = 86_400_000;
const NO_EFFECTS = { notes: [], retire: [], jobs: [] };

async function fixture() {
  vi.setSystemTime(NOW);
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', timeZone: 'Europe/Rome', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    return { profileId, threadId };
  });
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  return { t, viewer, ...ids };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** The owner's kind of history: notes in every state, journeys, revisions of Reed's picture, old summaries. */
async function seedLegacy({ t, profileId, threadId }: Fixture) {
  await t.run(async ctx => {
    const messageId = await ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'hi', status: 'sent', createdAt: 1 });
    const note = (key: string, fields: Record<string, unknown>) => ctx.db.insert('reedMemoryNotes', {
      profileId, key, kind: 'fact', text: key, confidence: 0.6, source: 'inferred', status: 'active', createdAt: 100, updatedAt: 200, ...fields,
    } as never);
    await note('wakeboarding-season', { kind: 'observation', text: 'Summer is wakeboarding season; gym drops to support.', evidence: 'June to August chat', asOf: '2026-08-20' });
    await note('pull-up-regression', { kind: 'health', text: 'Pull-ups fell from 12 to 7 over the summer.', confidence: 0.9, source: 'user' });
    await note('restart-plan', { kind: 'commitment', text: 'Restart three gym days a week from September.', dueOn: '2026-09-01', source: 'user', confidence: 0.9 });
    await note('likes-blunt', { kind: 'coaching_style', text: 'Wants it blunt.', editedByPerson: true, source: 'user', confidence: 0.9 });
    await note('old-shoulder', { kind: 'health', text: 'Shoulder niggle in spring.', status: 'past', retiredReason: 'Healed.' });
    await note('wrong-guess', { kind: 'preference', text: 'Prefers mornings.', status: 'retired', retiredBy: 'person', retiredReason: 'Removed by them in Settings' });
    await ctx.db.insert('reedCoachingJourneys', { profileId, title: 'Wakeboarding', slug: 'wakeboarding', status: 'active', strength: 0.9, confidence: 0.8, summary: 'Grip is the limiter on long sets.', lastEvidenceAt: 300, createdAt: 100, updatedAt: 300 });
    await ctx.db.insert('reedCoachingJourneys', { profileId, title: 'Gym strength', slug: 'gym-strength', status: 'background', strength: 0.6, confidence: 0.6, summary: 'Support work this season.', lastEvidenceAt: 250, createdAt: 100, updatedAt: 250 });
    for (const [at, content] of [[1_000, 'First picture.'], [2_000, 'Bursty, multi-sport, summer on the water.']] as const) {
      await ctx.db.insert('reedCoachMentalModels', { profileId, content, sourceFingerprint: 'fp', modelProvider: 'p', modelName: 'm', promptHash: 'h', createdAt: at, updatedAt: at });
    }
    await ctx.db.insert('coachingAgreements', { profileId, push: 2, language: 'casual', depth: 1, warmth: 1, checkIns: 1, ownWords: 'Call me out when I drift.', updatedAt: 1 });
    await ctx.db.insert('reedMemorySummaries', { threadId, profileId, content: 'Summer recap: wakeboarding most weekends.', sourceThroughMessageId: messageId, modelProvider: 'p', modelName: 'm', createdAt: 1_500 });
    await ctx.db.insert('reedCoachStates', { profileId, threadId, content: 'Coach state: restart plan agreed.', updatedThroughMessageId: messageId, modelProvider: 'p', modelName: 'm', promptHash: 'h', createdAt: 1_600, updatedAt: 1_600 });
    await ctx.db.insert('profileInsights', { profileId, content: 'Insight: consistency dips in August.', status: 'active', sourceFingerprint: 'fp', sourceChangedAt: 1, generatedAt: 1_700, modelName: 'm' });
  });
}

const belief = (t: Fixture['t'], profileId: Id<'profiles'>, key: string) =>
  t.run(ctx => ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', key)).first());
const count = (t: Fixture['t'], table: 'beliefs' | 'journeys' | 'personModels' | 'reedMemoryNotes' | 'evidence') => t.run(async ctx => (await ctx.db.query(table).take(500)).length);

test('migration carries every legacy note, journey and picture across, and running it again changes nothing', async () => {
  const f = await fixture();
  await seedLegacy(f);
  const before = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });

  const first = await f.t.mutation(internal.memoryConsolidation.migrateProfile, { profileId: f.profileId });
  expect(first).toEqual({ beliefs: 9, journeys: 2, personModel: 'created' });
  expect(await f.t.mutation(internal.memoryConsolidation.migrateProfile, { profileId: f.profileId })).toEqual({ beliefs: 0, journeys: 0, personModel: 'existing' });
  expect([await count(f.t, 'beliefs'), await count(f.t, 'journeys'), await count(f.t, 'personModels')]).toEqual([9, 2, 1]);
  // Legacy rows are only read.
  expect(await count(f.t, 'reedMemoryNotes')).toBe(6);

  expect(await belief(f.t, f.profileId, 'restart-plan')).toMatchObject({ scope: 'person', kind: 'commitment', dueOn: '2026-09-01', source: 'user', confidence: 'confident', status: 'active' });
  expect(await belief(f.t, f.profileId, 'likes-blunt')).toMatchObject({ scope: 'lever', editedByPerson: true });
  expect(await belief(f.t, f.profileId, 'wakeboarding-season')).toMatchObject({ scope: 'training', evidenceSummary: 'June to August chat', asOf: '2026-08-20', confidence: 'fairly_sure', createdAt: 100, updatedAt: 200 });
  expect(await belief(f.t, f.profileId, 'wrong-guess')).toMatchObject({ status: 'retired', retiredBy: 'person' });
  expect(await belief(f.t, f.profileId, 'old-shoulder')).toMatchObject({ status: 'past', retiredReason: 'Healed.' });
  expect(await belief(f.t, f.profileId, 'legacy-conversation-summary')).toMatchObject({ status: 'past', source: 'migrated', statement: 'Summer recap: wakeboarding most weekends.' });
  expect(await belief(f.t, f.profileId, 'legacy-coach-state')).toMatchObject({ status: 'past', statement: 'Coach state: restart plan agreed.' });
  expect(await belief(f.t, f.profileId, 'legacy-profile-insight')).toMatchObject({ status: 'past', statement: 'Insight: consistency dips in August.' });

  const journeys = await f.t.run(ctx => ctx.db.query('journeys').take(5));
  expect(journeys.map(row => [row.slug, row.status, row.beliefLine])).toEqual(expect.arrayContaining([
    ['wakeboarding', 'leading', 'Grip is the limiter on long sets.'],
    ['gym-strength', 'supporting', 'Support work this season.'],
  ]));
  const person = await f.t.run(ctx => ctx.db.query('personModels').first());
  expect(person).toMatchObject({ summary: 'Bursty, multi-sport, summer on the water.', howToTalk: 'Call me out when I drift.', sourceRevision: 2, updatedAt: 2_000 });

  // What Reed carries every turn reads the same before and after.
  const after = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });
  const notes = (memory: typeof before) => memory.notes.map(note => [note.key, note.kind, note.text, note.source, note.dueOn, note.editedByPerson ?? false]).sort();
  expect(notes(after)).toEqual(notes(before));
  expect([after.mentalModel, after.mentalModelRevisions, after.mentalModelUpdatedOn]).toEqual([before.mentalModel, before.mentalModelRevisions, before.mentalModelUpdatedOn]);
  expect(after.journeys.map(journey => [journey.title, journey.summary])).toEqual(before.journeys.map(journey => [journey.title, journey.summary]));
  // Old summaries are history, found with recall.
  expect(after.pastNoteCount).toBe(4);
  const recalled = await f.t.query(internal.reedEngineData.recall, { profileId: f.profileId, query: 'wakeboarding' });
  expect(recalled.pastNotes.map(note => note.key)).toContain('legacy-conversation-summary');
});

test('migrateAllProfiles goes through every profile and can be re-run', async () => {
  const f = await fixture();
  await seedLegacy(f);
  await f.t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|empty', email: 'empty@example.test', updatedAt: 1 }));
  expect(await f.t.action(internal.memoryConsolidation.migrateAllProfiles, {})).toEqual({ profiles: 2, created: 2, beliefs: 9, journeys: 2, failed: [] });
  expect(await f.t.action(internal.memoryConsolidation.migrateAllProfiles, {})).toEqual({ profiles: 2, created: 0, beliefs: 0, journeys: 0, failed: [] });
});

test('a profile not yet migrated reads the legacy tables; its first memory write migrates it', async () => {
  const f = await fixture();
  await seedLegacy(f);
  const legacy = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });
  expect(legacy.notes.map(note => note.key).sort()).toEqual(['likes-blunt', 'pull-up-regression', 'restart-plan', 'wakeboarding-season']);
  expect(await count(f.t, 'personModels')).toBe(0);

  await f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, notes: [
    { key: 'grip', kind: 'observation', text: 'Grip gives out before the legs on long wakeboard sets.', confidence: 0.6, source: 'inferred' },
    // Removed by them before consolidation: an inference can't bring it back.
    { key: 'wrong-guess', kind: 'preference', text: 'Prefers mornings after all.', confidence: 0.6, source: 'inferred' },
  ] } });
  expect(await count(f.t, 'personModels')).toBe(1);
  expect(await belief(f.t, f.profileId, 'grip')).toMatchObject({ status: 'active', scope: 'training', confidence: 'fairly_sure' });
  expect(await belief(f.t, f.profileId, 'wrong-guess')).toMatchObject({ status: 'retired', statement: 'Prefers mornings.' });
  const memory = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });
  expect(memory.notes.map(note => note.key)).toContain('grip');
  expect(memory.notes.map(note => note.key)).toContain('pull-up-regression');
});

test('what the person confirms, edits or removes outranks what Reed infers', async () => {
  const f = await fixture();
  await f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, notes: [
    { key: 'gym-is-support', kind: 'observation', text: 'Gym is support work this season.', confidence: 0.6, source: 'inferred' },
    { key: 'salsa-nights', kind: 'fact', text: 'Dances salsa on Thursdays.', confidence: 0.6, source: 'inferred' },
  ] } });

  // A tap on "that's right" makes it theirs.
  await f.viewer.mutation(api.beliefs.confirmOrEditBelief, { key: 'gym-is-support' });
  expect(await belief(f.t, f.profileId, 'gym-is-support')).toMatchObject({ editedByPerson: true, confidence: 'confident', asOf: '2026-11-11' });
  await f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, notes: [{ key: 'gym-is-support', kind: 'observation', text: 'Gym is the main thing again.', confidence: 0.6, source: 'inferred' }] } });
  expect(await belief(f.t, f.profileId, 'gym-is-support')).toMatchObject({ statement: 'Gym is support work this season.' });

  // Their correction wins over reflection, which also can't retire it.
  await f.viewer.mutation(api.beliefs.confirmOrEditBelief, { key: 'salsa-nights', statement: 'Salsa on Thursdays and most Sundays.' });
  await f.t.mutation(internal.reedEngineWrites.saveReflection, {
    profileId: f.profileId, mentalModel: null, modelName: 'm', modelProvider: 'p', promptHash: 'h', sourceFingerprint: 'fp1', sourceThroughAt: 1, journeys: null,
    notesToSave: [{ key: 'salsa-nights', kind: 'fact', text: 'Stopped dancing.', evidence: 'quiet', confidence: 0.6 }],
    notesToRetire: [{ key: 'salsa-nights', reason: 'seems over' }],
  });
  expect(await belief(f.t, f.profileId, 'salsa-nights')).toMatchObject({ statement: 'Salsa on Thursdays and most Sundays.', status: 'active', source: 'user', editedByPerson: true });

  // Removed by them: stays removed until they say it again themselves.
  await f.viewer.mutation(api.beliefs.retireBelief, { key: 'salsa-nights' });
  await f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, notes: [{ key: 'salsa-nights', kind: 'fact', text: 'Dances salsa.', confidence: 0.6, source: 'inferred' }] } });
  expect(await belief(f.t, f.profileId, 'salsa-nights')).toMatchObject({ status: 'retired', retiredBy: 'person' });
  await f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, notes: [{ key: 'salsa-nights', kind: 'fact', text: 'Back to salsa, they said.', confidence: 0.9, source: 'user' }] } });
  expect(await belief(f.t, f.profileId, 'salsa-nights')).toMatchObject({ status: 'active', statement: 'Back to salsa, they said.' });

  const active = await f.viewer.query(api.beliefs.listActive, {});
  expect(active.map(row => [row.key, row.origin])).toEqual(expect.arrayContaining([['gym-is-support', 'you'], ['salsa-nights', 'told']]));
  expect((await f.viewer.query(api.beliefs.listActive, { scope: 'training' })).map(row => row.key)).toEqual(['gym-is-support']);
  const known = await f.viewer.query(api.reedEngineWrites.whatReedKnows, {});
  expect(known.current.map(row => row.key).sort()).toEqual(['gym-is-support', 'salsa-nights']);
});

async function replyWith(f: Fixture, effects: Record<string, unknown>, widget?: unknown) {
  const { userMessageId, assistantMessageId } = await f.t.run(async ctx => ({
    userMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'user', source: 'typed', content: 'Wakeboarded two hours on Saturday, forearms are fried.', status: 'sent', createdAt: NOW - 2 }),
    assistantMessageId: await ctx.db.insert('reedMessages', { profileId: f.profileId, threadId: f.threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 1, createdAt: NOW - 1 }),
  }));
  await f.t.mutation(internal.reed.completeAssistantMessage, { assistantMessageId, threadId: f.threadId, userMessageId, attempt: 1, content: 'Logged it.', completedAt: NOW, effects: { ...NO_EFFECTS, ...effects }, ...(widget ? { widget } : {}) });
  return { userMessageId, message: await f.t.run(ctx => ctx.db.get(assistantMessageId)) };
}

const wakeboarding = { title: 'Wakeboarding', activityType: 'Wakeboarding', observedDate: '2026-11-07', durationMinutes: 120, perceivedLoad: 'hard' as const, bodyRegions: ['Forearms', 'upper back', 'forearms'], summary: 'Two hours on the water; forearms fried.' };

test('an activity told in chat becomes evidence with a correctable card, and counts as an active day', async () => {
  const f = await fixture();
  const { userMessageId, message } = await replyWith(f, { activities: [wakeboarding, { ...wakeboarding, title: 'Tomorrow', observedDate: '2026-11-12' }] }, { kind: 'activity_evidence' });
  const rows = await f.t.run(ctx => ctx.db.query('evidence').take(5));
  // A day that hasn't happened is a plan, not evidence.
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: 'activity', title: 'Wakeboarding', activityType: 'wakeboarding', durationMinutes: 120, perceivedLoad: 'hard', bodyRegions: ['forearms', 'upper_back'], source: 'chat', confidence: 'stated', status: 'active', sourceMessageId: userMessageId });
  // Noon on Saturday in Rome.
  expect(rows[0].observedAt).toBe(Date.parse('2026-11-07T11:00:00Z'));
  expect(message?.widget).toEqual({ kind: 'activity_evidence', evidenceIds: [rows[0]._id] });

  const consistency = await f.t.query(internal.reedEngineData.runDataTool, { profileId: f.profileId, now: NOW, request: { tool: 'analyze', metric: 'consistency', range: { from: '2026-11-01', to: '2026-11-11' } } }) as { activeDays: number; lastActiveDay: string; otherActivities: string[] };
  expect([consistency.activeDays, consistency.lastActiveDay]).toEqual([1, '2026-11-07']);
  expect(consistency.otherActivities).toEqual(['2026-11-07, Wakeboarding, 120 min, hard load, worked forearms, upper_back']);
  const load = await f.t.query(internal.reedEngineData.runDataTool, { profileId: f.profileId, now: NOW, request: { tool: 'analyze', metric: 'weekly_load', range: { from: '2026-11-01', to: '2026-11-11' } } }) as { weeks: Array<{ sessions: number; minutes: number }> };
  expect(load.weeks).toEqual([expect.objectContaining({ sessions: 1, minutes: 120 })]);
  const summary = await f.t.query(internal.reedEngineData.runDataTool, { profileId: f.profileId, now: NOW, request: { tool: 'summarize', range: { from: '2026-11-01', to: '2026-11-11' } } }) as { otherActivities?: string[] };
  expect(summary.otherActivities).toHaveLength(1);
  const extras = await f.t.query(internal.reedEngineData.loadTurnExtras, { profileId: f.profileId, now: NOW });
  expect(extras.momentum.join(' ')).not.toMatch(/no training|nothing logged/i);

  // They correct it; the corrected record still counts. Removed, it doesn't.
  await f.viewer.mutation(api.evidence.updateEvidence, { evidenceId: rows[0]._id, durationMinutes: 90, perceivedLoad: 'moderate', observedDate: '2026-11-08', note: 'Only 90 minutes really.' });
  expect(await f.t.run(ctx => ctx.db.get(rows[0]._id))).toMatchObject({ status: 'corrected', durationMinutes: 90, perceivedLoad: 'moderate', correctedNote: 'Only 90 minutes really.' });
  const listed = await f.viewer.query(api.evidence.listRecent, {});
  expect(listed.map(row => [row.title, row.status, row.durationMinutes])).toEqual([['Wakeboarding', 'corrected', 90]]);
  const corrected = await f.t.query(internal.reedEngineData.runDataTool, { profileId: f.profileId, now: NOW, request: { tool: 'analyze', metric: 'consistency', range: { from: '2026-11-01', to: '2026-11-11' } } }) as { lastActiveDay: string };
  expect(corrected.lastActiveDay).toBe('2026-11-08');
  await expect(f.viewer.mutation(api.evidence.updateEvidence, { evidenceId: rows[0]._id, observedDate: '2026-12-01' })).rejects.toThrow(/already happened/);

  await f.viewer.mutation(api.evidence.removeEvidence, { evidenceId: rows[0]._id });
  const removed = await f.t.query(internal.reedEngineData.runDataTool, { profileId: f.profileId, now: NOW, request: { tool: 'analyze', metric: 'consistency', range: { from: '2026-11-01', to: '2026-11-11' } } }) as { activeDays: number };
  expect(removed.activeDays).toBe(0);
  expect(await f.viewer.query(api.evidence.listRecent, {})).toEqual([]);

  // Another person can't touch it.
  const stranger = f.t.withIdentity({ subject: 'other', issuer: 'test', tokenIdentifier: 'test|other', email: 'other@example.test' });
  await f.t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', updatedAt: 1 }));
  await expect(stranger.mutation(api.evidence.removeEvidence, { evidenceId: rows[0]._id })).rejects.toThrow(/gone/);
});

test('an activity card with nothing saved behind it is dropped', async () => {
  const f = await fixture();
  const { message } = await replyWith(f, { activities: [{ ...wakeboarding, observedDate: '2027-01-01' }] }, { kind: 'activity_evidence' });
  expect(message?.widget).toBeUndefined();
  expect(await count(f.t, 'evidence')).toBe(0);
});

const reflectionWith = (profileId: Id<'profiles'>, sourceThroughAt: number, journeys: Array<{ key: string; title: string; status: 'active' | 'background' | 'dormant' | 'archived'; summary: string }>, mentalModel: string | null = null) => ({
  profileId, mentalModel, modelName: 'm', modelProvider: 'p', promptHash: 'h', sourceFingerprint: `fp-${sourceThroughAt}`, sourceThroughAt,
  journeys: journeys.map(journey => ({ ...journey, strength: 0.8, confidence: 0.7 })), notesToSave: [], notesToRetire: [],
});

test('a shift in focus is a proposal the person confirms or dismisses in one tap; the Map shows it', async () => {
  const f = await fixture();
  await f.t.mutation(internal.memoryConsolidation.migrateProfile, { profileId: f.profileId });
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 10, [
    { key: 'gym', title: 'Gym strength', status: 'active', summary: 'Main focus.' },
    { key: 'wakeboarding', title: 'Wakeboarding', status: 'dormant', summary: 'Off season.' },
    { key: 'old-run', title: 'Half marathon', status: 'archived', summary: 'Done in 2025.' },
  ]));
  // New journeys take Reed's status.
  let map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(map.journeys.map(journey => [journey.slug, journey.status])).toEqual([['gym', 'leading'], ['wakeboarding', 'dormant']]);
  expect((await f.viewer.query(api.journeys.getMap, { now: NOW, includeArchived: true })).journeys).toHaveLength(3);

  // Summer: wakeboarding moves to the front. Reed proposes; nothing changes until they tap.
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 20, [
    { key: 'gym', title: 'Gym strength', status: 'background', summary: 'Support work now.' },
    { key: 'wakeboarding', title: 'Wakeboarding', status: 'active', summary: 'On the water every weekend; grip limits long sets.' },
  ]));
  map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(map.openProposals).toBe(2);
  expect(map.journeys.find(journey => journey.slug === 'wakeboarding')).toMatchObject({ status: 'dormant', proposedStatus: 'leading', beliefLine: 'On the water every weekend; grip limits long sets.' });
  const memory = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });
  expect(memory.journeys.find(journey => journey.key === 'wakeboarding')).toMatchObject({ status: 'dormant', proposedStatus: 'leading' });

  await f.viewer.mutation(api.journeys.confirmJourneyProposal, { slug: 'wakeboarding' });
  await f.viewer.mutation(api.journeys.dismissJourneyProposal, { slug: 'gym' });
  map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(map.journeys.map(journey => [journey.slug, journey.status, journey.proposedStatus, journey.editedByPerson]).sort()).toEqual([
    ['gym', 'leading', null, true],
    ['wakeboarding', 'leading', null, true],
  ]);

  // Their journeys keep their words and status; Reed can only propose.
  await f.viewer.mutation(api.journeys.updateJourneyBelief, { slug: 'wakeboarding', beliefLine: 'Grip is the limiter.', limiter: 'Grip endurance', trackingMetric: 'Dead hang seconds' });
  await f.viewer.mutation(api.journeys.setJourneyStatus, { slug: 'gym', status: 'supporting' });
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 30, [{ key: 'wakeboarding', title: 'Wakeboarding', status: 'dormant', summary: 'Season over.' }]));
  map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(map.journeys.find(journey => journey.slug === 'wakeboarding')).toMatchObject({ status: 'leading', proposedStatus: 'dormant', beliefLine: 'Grip is the limiter.', limiter: 'Grip endurance', trackingMetric: 'Dead hang seconds' });
  expect(map.journeys.find(journey => journey.slug === 'gym')).toMatchObject({ status: 'supporting', proposedStatus: null });

  // An older reflection landing late changes nothing.
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 5, [{ key: 'gym', title: 'Gym strength', status: 'archived', summary: 'Old.' }]));
  expect((await f.viewer.query(api.journeys.getMap, { now: NOW })).journeys.find(journey => journey.slug === 'gym')).toMatchObject({ proposedStatus: null });

  // Activities they told Reed about show on the thread they belong to.
  await replyWith(f, { activities: [wakeboarding] }, { kind: 'activity_evidence' });
  map = await f.viewer.query(api.journeys.getMap, { now: NOW });
  expect(map.recentActivityCount).toBe(1);
  expect(map.journeys.find(journey => journey.slug === 'wakeboarding')?.recentActivityCount).toBe(1);

  // And they can add one Reed hasn't picked up. Within a status, the most recently touched comes first.
  vi.setSystemTime(NOW + 60_000);
  expect(await f.viewer.mutation(api.journeys.createOrUpdateJourney, { title: 'Handstand', status: 'supporting', beliefLine: 'Stalled at 20 seconds.' })).toEqual({ slug: 'handstand' });
  expect((await f.viewer.query(api.journeys.getMap, { now: NOW })).journeys.map(journey => [journey.slug, journey.status])).toEqual([['wakeboarding', 'leading'], ['handstand', 'supporting'], ['gym', 'supporting']]);
});

test('the person model takes Reed\'s new picture until the person writes their own', async () => {
  const f = await fixture();
  await seedLegacy(f);
  await f.t.mutation(internal.memoryConsolidation.migrateProfile, { profileId: f.profileId });
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 10, [], 'Autumn: back in the gym.'));
  expect(await f.viewer.query(api.personModels.getMyPersonModel, {})).toMatchObject({ summary: 'Autumn: back in the gym.', revision: 3, editedByPerson: false });

  await f.viewer.mutation(api.personModels.updateMyPersonModel, { values: 'Being able to do it all at 50.', constraints: 'Left wrist hates heavy front squats.' });
  await f.t.mutation(internal.reedEngineWrites.saveReflection, reflectionWith(f.profileId, 20, [], 'Something else.'));
  expect(await f.viewer.query(api.personModels.getMyPersonModel, {})).toMatchObject({ summary: 'Autumn: back in the gym.', values: 'Being able to do it all at 50.', editedByPerson: true });
  const memory = await f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: NOW });
  expect(memory.inTheirWords).toMatchObject({ values: 'Being able to do it all at 50.', constraints: 'Left wrist hates heavy front squats.' });
});

test('deleting the account deletes evidence, beliefs, journeys and the person model', async () => {
  const f = await fixture();
  await seedLegacy(f);
  await replyWith(f, { activities: [wakeboarding] }, { kind: 'activity_evidence' });
  expect(await count(f.t, 'evidence')).toBe(1);
  await f.t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect([await count(f.t, 'evidence'), await count(f.t, 'beliefs'), await count(f.t, 'journeys'), await count(f.t, 'personModels')]).toEqual([0, 0, 0, 0]);
});

function catalogRow(name: string, extra: Record<string, unknown> = {}) {
  return {
    aliases: [] as string[], canonicalFamily: 'x', contextTags: [] as string[], equipment: [] as string[], exerciseClass: 'strength',
    exerciseId: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), isCardio: false, isHold: false, isSupportedInLiveSession: true,
    jointsEmphasized: [] as string[], mainMuscleGroups: [] as string[], movementPatterns: [] as string[], name, rawMetricRecipe: '',
    recipeKey: 'standard_load' as const, searchText: name.toLowerCase().replace(/-/g, ' '), secondaryMuscleGroups: [] as string[],
    skillTags: [] as string[], supportsLiveTracking: false, updatedAt: 1, usesBodyweight: false, ...extra,
  };
}

test('findExercise prefers the exact name, then an alias, then the same words, then what they log', async () => {
  const f = await fixture();
  const ids = await f.t.run(async ctx => {
    const insert = (name: string, extra?: Record<string, unknown>) => ctx.db.insert('exerciseCatalog', catalogRow(name, extra));
    // Longer names first, so search order alone would pick them.
    await insert('Wall Handstand Hold');
    await insert('Handstand Hold');
    await insert('Explosive Pull-Up');
    await insert('Pull-Up', { aliases: ['Chin-over-bar'] });
    await insert('Swim Laps');
    await insert('Swim');
    await insert('Barbell Bench Press');
    await insert('Incline Barbell Bench Press');
    await insert('Outdoor Run');
    await insert('Treadmill Run');
    const cossack = await insert('Weighted Cossack Squat');
    const back = await insert('Barbell Back Squat');
    return { cossack, back };
  });
  const resolve = (query: string, withProfile = false) => f.t.run(async ctx => (await findExercise(ctx, query, withProfile ? f.profileId : undefined))?.name ?? null);
  expect(await resolve('Handstand Hold')).toBe('Handstand Hold');
  expect(await resolve('handstand hold')).toBe('Handstand Hold');
  expect(await resolve('Pull-Up')).toBe('Pull-Up');
  expect(await resolve('pull up')).toBe('Pull-Up');
  expect(await resolve('pullup')).toBe('Pull-Up');
  expect(await resolve('chin-over-bar')).toBe('Pull-Up');
  expect(await resolve('Swim')).toBe('Swim');
  expect(await resolve('swim')).toBe('Swim');
  expect(await resolve('Barbell Bench Press')).toBe('Barbell Bench Press');
  expect(await resolve('Outdoor Run')).toBe('Outdoor Run');
  expect(await resolve('nothing like this')).toBeNull();

  // A bare word goes to the variant this person does, not the first search hit.
  await f.t.run(async ctx => {
    for (let index = 0; index < 3; index += 1) await ctx.db.insert('activityLogs', { profileId: f.profileId, exerciseCatalogId: ids.back, loggedAt: NOW - (index + 1) * DAY, metrics: { load: 100, reps: 5 }, recipeKey: 'standard_load', setNumber: index + 1, source: 'quick_log', warmup: false });
    await ctx.db.insert('activityLogs', { profileId: f.profileId, exerciseCatalogId: ids.cossack, loggedAt: NOW - 1_000, metrics: { load: 10, reps: 8 }, recipeKey: 'standard_load', setNumber: 1, source: 'quick_log', warmup: false });
  });
  expect(await resolve('squat', true)).toBe('Barbell Back Squat');
});

test('the timeline carries their note on recent workouts, trimmed', async () => {
  const f = await fixture();
  const long = `Ribs a bit sore on the left from rolling Tuesday. ${'More detail. '.repeat(30)}`;
  await f.t.run(async ctx => {
    await ctx.db.insert('liveSessions', { profileId: f.profileId, status: 'ended', startedAt: NOW - 2 * DAY, endedAt: NOW - 2 * DAY + 3_600_000, activeProcess: null, userNotes: 'Ribs a bit sore on the left from rolling Tuesday.' });
    await ctx.db.insert('liveSessions', { profileId: f.profileId, status: 'ended', startedAt: NOW - DAY, endedAt: NOW - DAY + 3_600_000, activeProcess: null, userNotes: long });
  });
  const timeline = await f.t.run(ctx => loadRecentAppTimeline(ctx, f.profileId, NOW));
  const ended = timeline.events.filter(event => event.summary.startsWith('Workout ended.'));
  expect(ended[0].summary).toContain('Their note: "Ribs a bit sore on the left from rolling Tuesday."');
  const trimmed = /Their note: "(.*)"$/.exec(ended[1].summary)?.[1] ?? '';
  expect(trimmed.length).toBe(160);
  expect(trimmed.endsWith('...')).toBe(true);
  // Only the end of a workout carries it.
  expect(timeline.events.filter(event => event.summary.includes('Their note'))).toHaveLength(2);
});
