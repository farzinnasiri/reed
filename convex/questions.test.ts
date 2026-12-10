/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { QuestionDraft } from '../reed-engine/questions';

const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NOW = Date.parse('2026-11-11T12:00:00Z');
const NO_EFFECTS = { notes: [], retire: [], jobs: [] };

async function fixture() {
  // The clock is set before anything commits (convex-test never reads at or before the last commit).
  vi.setSystemTime(NOW);
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', timeZone: 'Europe/Rome', updatedAt: 1 }));
  return { t, profileId };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const apply = (f: Fixture, questions: QuestionDraft[], extra: Partial<{ notes: unknown[]; retire: unknown[] }> = {}) =>
  f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, ...extra, questions } as never });
const memory = (f: Fixture) => f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: Date.now() });
const belief = (f: Fixture, key: string) => f.t.run(ctx => ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', f.profileId).eq('key', key)).first());
const question = (f: Fixture, key: string) => f.t.run(ctx => ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', f.profileId).eq('key', key)).first());

const OPEN_KNEE: QuestionDraft = {
  key: 'left-knee-squat',
  ask: 'Why does the left knee hurt in deep squats?',
  about: 'health',
  explanations: [
    { key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing', test: 'Heel-elevated squats for a week' },
    { key: 'too-much-volume', text: 'Too much squat volume lately', confidence: 'fairly_sure', evidence: 'For: volume up in October' },
  ],
};

test('an open question keeps its explanations as beliefs that are not notes, and shows in memory', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE]);
  expect(await question(f, 'left-knee-squat')).toMatchObject({ status: 'open', about: 'health', openedOn: '2026-11-11', question: 'Why does the left knee hurt in deep squats?' });
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({
    status: 'hypothesis', questionKey: 'left-knee-squat', scope: 'health', kind: 'health', source: 'inferred', confidence: 'guessing', whatWouldChangeIt: 'Heel-elevated squats for a week', asOf: '2026-11-11',
  });

  const loaded = await memory(f);
  expect(loaded.notes).toEqual([]);
  expect(loaded.pastNoteCount).toBe(0);
  expect(loaded.questions).toEqual([{
    key: 'left-knee-squat',
    question: 'Why does the left knee hurt in deep squats?',
    about: 'health',
    openedOn: '2026-11-11',
    explanations: [
      { key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing', test: 'Heel-elevated squats for a week' },
      { key: 'too-much-volume', text: 'Too much squat volume lately', confidence: 'fairly_sure', evidence: 'For: volume up in October' },
    ],
    ruledOut: [],
  }]);
});

test('ruled out stays with its reason; remember and forget cannot touch an explanation', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE]);
  vi.setSystemTime(NOW + 14 * 86_400_000);
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', ruledOut: 'Two weeks easier: no change' }] }], {
    notes: [{ key: 'left-knee-squat--ankle-mobility', kind: 'health', text: 'Overwritten as a note', confidence: 0.6, source: 'inferred' }],
    retire: [{ key: 'left-knee-squat--ankle-mobility', reason: 'gone' }],
  });
  expect(await belief(f, 'left-knee-squat--too-much-volume')).toMatchObject({ status: 'ruled_out', retiredReason: 'Two weeks easier: no change', asOf: '2026-11-25' });
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ status: 'hypothesis', statement: 'Stiff ankles push the knee forward at depth' });
  const loaded = await memory(f);
  expect(loaded.questions?.[0].ruledOut).toEqual([{ key: 'too-much-volume', text: 'Too much squat volume lately', why: 'Two weeks easier: no change' }]);
  expect(loaded.questions?.[0].explanations.map(item => item.key)).toEqual(['ankle-mobility']);
});

test('closing turns the explanation that held into a note; recall finds the question and what was ruled out', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE, { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', ruledOut: 'Two weeks easier: no change' }] }]);
  vi.setSystemTime(NOW + 21 * 86_400_000);
  await apply(f, [{ key: 'left-knee-squat', close: { conclusion: 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.', held: 'ankle-mobility' } }]);

  expect(await question(f, 'left-knee-squat')).toMatchObject({ status: 'closed', conclusion: 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.' });
  const held = await belief(f, 'left-knee-squat--ankle-mobility');
  expect(held).toMatchObject({ status: 'active', kind: 'health', statement: 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.' });
  expect(held?.whatWouldChangeIt).toBeUndefined();
  const loaded = await memory(f);
  expect(loaded.questions).toBeUndefined();
  expect(loaded.notes.map(note => [note.key, note.kind])).toEqual([['left-knee-squat--ankle-mobility', 'health']]);

  // Now an ordinary note: remember can update it.
  await apply(f, [], { notes: [{ key: 'left-knee-squat--ankle-mobility', kind: 'health', text: 'Ankle mobility was the knee issue; keeps the heel wedge.', confidence: 0.9, source: 'user' }] });
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ statement: 'Ankle mobility was the knee issue; keeps the heel wedge.', status: 'active' });

  const recalled = await f.t.query(internal.reedEngineData.recall, { profileId: f.profileId, query: 'knee squat volume' });
  expect(recalled.questions).toEqual([{ key: 'left-knee-squat', question: 'Why does the left knee hurt in deep squats?', status: 'closed', openedOn: '2026-11-11', conclusion: 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.' }]);
  expect(recalled.ruledOut).toEqual([{ question: 'left-knee-squat', text: 'Too much squat volume lately', why: 'Two weeks easier: no change', asOf: '2026-11-11' }]);
});

test('a change that does not fit is skipped whole, and at most five questions are open', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE]);
  // Rules out something that isn't there: nothing in the change is saved, not even the valid part.
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'confident' }, { key: 'shoes', ruledOut: 'Same shoes all year' }] }]);
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ confidence: 'guessing' });
  expect(await belief(f, 'left-knee-squat--shoes')).toBeNull();

  await apply(f, [1, 2, 3, 4, 5].map(index => ({ key: `question-${index}`, ask: `Question number ${index}?` })));
  const open = await f.t.run(ctx => ctx.db.query('questions').withIndex('by_profile_id_and_status', q => q.eq('profileId', f.profileId).eq('status', 'open')).take(10));
  expect(open.map(row => row.key)).toEqual(['left-knee-squat', 'question-1', 'question-2', 'question-3', 'question-4']);

  // A key already used by a note is never taken over.
  await f.t.run(async ctx => {
    await ctx.db.insert('beliefs', { profileId: f.profileId as Id<'profiles'>, key: 'question-1--sleep', scope: 'person', statement: 'A note', confidence: 'confident', source: 'user', status: 'active', createdAt: 1, updatedAt: 1 });
  });
  await apply(f, [{ key: 'question-1', explanations: [{ key: 'sleep', text: 'Short sleep', confidence: 'guessing' }] }]);
  expect(await belief(f, 'question-1--sleep')).toMatchObject({ statement: 'A note', status: 'active' });
});

test('a question reopens with what it had ruled out', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE, { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', ruledOut: 'Two weeks easier: no change' }] }, { key: 'left-knee-squat', close: { conclusion: 'Went away on its own.' } }]);
  vi.setSystemTime(NOW + 40 * 86_400_000);
  await apply(f, [{ key: 'left-knee-squat', ask: 'Why is the left knee hurting again?' }]);
  const [reopened] = (await memory(f)).questions ?? [];
  expect(reopened).toMatchObject({ question: 'Why is the left knee hurting again?', openedOn: '2026-12-21' });
  expect(reopened.explanations.map(item => item.key)).toEqual(['ankle-mobility']);
  expect(reopened.ruledOut.map(item => item.key)).toEqual(['too-much-volume']);
  expect((await question(f, 'left-knee-squat'))?.conclusion).toBeUndefined();
});

test('deleting the account deletes the questions and their explanations', async () => {
  const f = await fixture();
  await apply(f, [OPEN_KNEE]);
  await f.t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect(await f.t.run(async ctx => [(await ctx.db.query('questions').take(10)).length, (await ctx.db.query('beliefs').take(10)).length])).toEqual([0, 0]);
});

test('a question remembers the skills it was worked on with, newest first, and memory shows them', async () => {
  const f = await fixture();
  await apply(f, [{ ...OPEN_KNEE, skills: ['pain-and-niggles'] }]);
  expect((await question(f, 'left-knee-squat'))?.skills).toEqual(['pain-and-niggles']);
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'fairly_sure' }], skills: ['mobility-and-movement-chain', 'pain-and-niggles'] }]);
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', evidence: 'Better with heels raised' }] }]);
  expect((await question(f, 'left-knee-squat'))?.skills).toEqual(['mobility-and-movement-chain', 'pain-and-niggles']);
  expect((await memory(f)).questions?.[0].skills).toEqual(['mobility-and-movement-chain', 'pain-and-niggles']);

  // A skipped change leaves them as they were.
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'shoes', ruledOut: 'Same shoes' }], skills: ['load-and-recovery'] }]);
  expect((await question(f, 'left-knee-squat'))?.skills).toEqual(['mobility-and-movement-chain', 'pain-and-niggles']);
});

test('a reflection opens and moves questions, and one over older evidence leaves them alone', async () => {
  const f = await fixture();
  const reflect = (sourceThroughAt: number, questions: QuestionDraft[]) => f.t.mutation(internal.reedEngineWrites.saveReflection, {
    profileId: f.profileId, mentalModel: null, sourceFingerprint: `fp-${sourceThroughAt}`, sourceThroughAt, journeys: null, notesToSave: [], notesToRetire: [], questions,
  });
  await reflect(20, [OPEN_KNEE]);
  expect(await question(f, 'left-knee-squat')).toMatchObject({ status: 'open' });
  await reflect(10, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heels raised hurt the same' }] }]);
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ status: 'hypothesis' });
  await reflect(30, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heels raised hurt the same' }] }]);
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ status: 'ruled_out', retiredReason: 'Heels raised hurt the same' });
});
