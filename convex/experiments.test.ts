/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { insertProposedCommitmentForReply } from './commitments';
import type { CommitmentDraft } from './commitmentValues';
import { REMOVED_BY_THEM, type QuestionDraft } from '../reed-engine/questions';

// Experiments (a commitment that tests one explanation of an open question) from proposal to the
// result Reed has to reckon with, and the person's corrections on the Map.

const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Tuesday 8 December 2026, 10:00 in Rome.
const NOW = Date.parse('2026-12-08T09:00:00Z');
const MINUTE = 60_000;
const NO_EFFECTS = { notes: [], retire: [], jobs: [] };

async function fixture() {
  // The clock is set before anything commits (convex-test never reads at or before the last commit).
  vi.setSystemTime(NOW - 10 * MINUTE);
  const t = convexTest(schema, modules);
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', timeZone: 'Europe/Rome', updatedAt: 1 }));
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  return { t, profileId, viewer };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** Moves the clock forward (never back: convex-test ignores an earlier time inside handlers). */
const at = (time: number) => vi.setSystemTime(time);
const apply = (f: Fixture, questions: QuestionDraft[]) => f.t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId: f.profileId, effects: { ...NO_EFFECTS, questions } as never });
const memory = (f: Fixture) => f.t.query(internal.reedEngineData.loadMemory, { profileId: f.profileId, now: Date.now() });
const belief = (f: Fixture, key: string) => f.t.run(ctx => ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', f.profileId).eq('key', key)).first());
const question = (f: Fixture, key: string) => f.t.run(ctx => ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', f.profileId).eq('key', key)).first());
const scheduled = (f: Fixture) => f.t.run(async ctx => (await ctx.db.system.query('_scheduled_functions').take(20)).map(job => ({ name: job.name, args: job.args[0], at: job.scheduledTime })));

const OPEN_KNEE: QuestionDraft = {
  key: 'left-knee-squat',
  ask: 'Why does the left knee hurt in deep squats?',
  about: 'health',
  explanations: [
    { key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing', test: 'Heel-elevated squats for a week' },
    { key: 'too-much-volume', text: 'Too much squat volume lately', confidence: 'fairly_sure' },
  ],
};

const ANKLES: CommitmentDraft = {
  title: 'Ankle mobility block',
  finishLine: '14 days of ankle work, then re-test the deep squat',
  dose: '5 minutes of ankle rocks',
  targetCount: 14,
  startsOn: '2026-12-08',
  endsOn: '2026-12-21',
  experiment: { question: 'left-knee-squat', explanation: 'ankle-mobility', check: 'Ask whether the deep squat still hurts' },
};

const propose = (f: Fixture, draft: CommitmentDraft = ANKLES) => f.t.run(ctx => insertProposedCommitmentForReply(ctx, f.profileId, draft, { now: Date.now() }));

test('an experiment runs on its question, ends into a result Reed is woken for, and stays until he updates the explanation', async () => {
  const f = await fixture();
  at(NOW);
  await apply(f, [OPEN_KNEE]);

  // Proposed with the reply: the question shows it, the card says what it tests.
  at(NOW + MINUTE);
  const id = (await propose(f))!;
  expect((await f.t.run(ctx => ctx.db.get(id)))?.experiment).toEqual(ANKLES.experiment);
  expect((await memory(f)).questions?.[0].experiments).toEqual([
    { explanation: 'ankle-mobility', title: 'Ankle mobility block', status: 'proposed', startsOn: '2026-12-08', endsOn: '2026-12-21', progress: 'not started', check: 'Ask whether the deep squat still hurts' },
  ]);
  expect((await f.viewer.query(api.commitments.getById, { commitmentId: id }))?.experiment).toEqual({ explanation: 'Stiff ankles push the knee forward at depth', check: 'Ask whether the deep squat still hurts' });

  // They start it and do most of it: the question shows it being tested, with its progress.
  at(NOW + 2 * MINUTE);
  await f.viewer.mutation(api.commitments.acceptCommitment, { commitmentId: id });
  at(NOW + 3 * MINUTE);
  await f.viewer.mutation(api.commitments.recordProgress, { commitmentId: id, delta: 11 });
  const running = await memory(f);
  expect(running.questions?.[0].experiments).toMatchObject([{ status: 'active', progress: '11 of 14' }]);
  expect(running.commitments?.[0].experiment).toEqual(ANKLES.experiment);

  // The daily resolver closes it in the night (02:00 in Rome): Reed is woken at the end of quiet hours.
  const night = Date.parse('2026-12-22T01:00:00Z');
  at(night);
  expect(await f.t.mutation(internal.commitments.resolveExpiredCommitments, { now: night })).toEqual({ resolved: 1 });
  expect(await f.t.run(ctx => ctx.db.get(id))).toMatchObject({ status: 'partly', resolvedBy: 'auto' });
  expect(await scheduled(f)).toEqual([{ name: 'speakingGateAgent:onTrigger', args: { profileId: f.profileId, trigger: 'experiment_ended' }, at: Date.parse('2026-12-22T06:30:00Z') }]);

  // Whether or not the gate lets him speak first, the result waits on the question.
  at(night + MINUTE);
  const ended = (await memory(f)).questions?.[0];
  expect(ended?.experiments).toMatchObject([{ explanation: 'ankle-mobility', status: 'ended', progress: '"Ankle mobility block" closed at 11 of 14. That work counts.' }]);

  // The gate accepts the trigger at a waking hour.
  at(Date.parse('2026-12-22T06:30:00Z'));
  expect(await f.t.mutation(internal.speakingGate.admit, { profileId: f.profileId, trigger: 'experiment_ended', now: Date.now() })).toEqual({ allow: true, reason: 'allowed' });

  // He brings it up and updates the explanation with track_question: the result has been reckoned with.
  at(Date.parse('2026-12-22T18:00:00Z'));
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'fairly_sure', evidence: 'Did 11 of 14 days; deep squat pain-free since' }] }]);
  expect((await memory(f)).questions?.[0].experiments).toBeUndefined();
});

test('a proposed experiment that never ran leaves no result: turned down or expired, it loses its link', async () => {
  const f = await fixture();
  at(NOW);
  await apply(f, [OPEN_KNEE]);
  at(NOW + MINUTE);
  const declined = (await propose(f))!;
  const ignored = (await propose(f, { ...ANKLES, title: 'Volume test', endsOn: '2026-12-10', experiment: { question: 'left-knee-squat', explanation: 'too-much-volume', check: 'Does the knee calm down' } }))!;

  at(NOW + 2 * MINUTE);
  await f.viewer.mutation(api.commitments.releaseCommitment, { commitmentId: declined });
  const night = Date.parse('2026-12-11T01:00:00Z');
  at(night);
  await f.t.mutation(internal.commitments.resolveExpiredCommitments, { now: night });

  const rows = await f.t.run(async ctx => [await ctx.db.get(declined), await ctx.db.get(ignored)]);
  expect(rows.map(row => [row?.status, row?.experiment])).toEqual([['released', undefined], ['released', undefined]]);
  expect(await scheduled(f)).toEqual([]);
  expect((await memory(f)).questions?.[0].experiments).toBeUndefined();
});

test('the link is dropped when the explanation moved on before the reply was saved', async () => {
  const f = await fixture();
  at(NOW);
  await apply(f, [OPEN_KNEE, { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heel lift changed nothing' }] }]);
  at(NOW + MINUTE);
  const id = (await propose(f))!;
  const row = await f.t.run(ctx => ctx.db.get(id));
  expect(row).toMatchObject({ status: 'proposed', title: 'Ankle mobility block' });
  expect(row?.experiment).toBeUndefined();
});

test('the person sees what Reed is working out, and their corrections stick', async () => {
  const f = await fixture();
  at(NOW);
  await apply(f, [OPEN_KNEE, { key: 'tired-legs', ask: 'Why do the legs feel flat on long runs?', about: 'training', explanations: [{ key: 'under-fuelled', text: 'Not eating enough before long runs', confidence: 'guessing' }] }]);
  at(NOW + MINUTE);
  await propose(f);

  const shown = await f.viewer.query(api.questions.listMine, { now: Date.now() });
  expect(shown.open.map(item => [item.key, item.explanations.map(explanation => explanation.key), item.experiments?.map(experiment => experiment.status)])).toEqual([
    ['left-knee-squat', ['ankle-mobility', 'too-much-volume'], ['proposed']],
    ['tired-legs', ['under-fuelled'], undefined],
  ]);
  expect(shown.settled).toEqual([]);

  // "Not this": ruled out by them, and Reed can't bring it back.
  at(NOW + 2 * MINUTE);
  await f.viewer.mutation(api.questions.ruleOutExplanation, { question: 'left-knee-squat', explanation: 'too-much-volume' });
  expect(await belief(f, 'left-knee-squat--too-much-volume')).toMatchObject({ status: 'ruled_out', retiredBy: 'person', editedByPerson: true, retiredReason: 'They ruled it out.' });
  at(NOW + 3 * MINUTE);
  await apply(f, [{ key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', confidence: 'confident' }] }]);
  expect(await belief(f, 'left-knee-squat--too-much-volume')).toMatchObject({ status: 'ruled_out' });
  expect((await memory(f)).questions?.[0].ruledOut).toEqual([{ key: 'too-much-volume', text: 'Too much squat volume lately', why: 'They ruled it out.', byThem: true }]);

  // "This was it": the question closes, the explanation becomes their note, and Reed can't reopen it.
  at(NOW + 4 * MINUTE);
  await f.viewer.mutation(api.questions.confirmExplanation, { question: 'left-knee-squat', explanation: 'ankle-mobility' });
  expect(await question(f, 'left-knee-squat')).toMatchObject({ status: 'closed', editedByPerson: true, conclusion: 'Stiff ankles push the knee forward at depth' });
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ status: 'active', source: 'user', confidence: 'confident', editedByPerson: true });
  at(NOW + 5 * MINUTE);
  await apply(f, [{ key: 'left-knee-squat', ask: 'Is it the knee again?' }]);
  expect(await question(f, 'left-knee-squat')).toMatchObject({ status: 'closed' });

  // Taking a question off the list closes it without a receipt; recall still says what happened.
  at(NOW + 6 * MINUTE);
  await f.viewer.mutation(api.questions.removeQuestion, { question: 'tired-legs' });
  expect(await question(f, 'tired-legs')).toMatchObject({ status: 'closed', editedByPerson: true, conclusion: REMOVED_BY_THEM });

  const after = await f.viewer.query(api.questions.listMine, { now: Date.now() });
  expect(after).toEqual({ open: [], settled: [{ key: 'left-knee-squat', question: 'Why does the left knee hurt in deep squats?', conclusion: 'Stiff ankles push the knee forward at depth' }] });
  await expect(f.viewer.mutation(api.questions.removeQuestion, { question: 'tired-legs' })).rejects.toThrow('That question is already settled.');
});

test('one person cannot see or correct another person\'s questions', async () => {
  const f = await fixture();
  at(NOW);
  await apply(f, [OPEN_KNEE]);
  await f.t.run(ctx => ctx.db.insert('profiles', { authUserId: 'test|other', email: 'other@example.test', timeZone: 'Europe/Rome', updatedAt: 1 }));
  const other = f.t.withIdentity({ subject: 'other', issuer: 'test', tokenIdentifier: 'test|other', email: 'other@example.test' });
  at(NOW + MINUTE);
  expect(await other.query(api.questions.listMine, { now: Date.now() })).toEqual({ open: [], settled: [] });
  await expect(other.mutation(api.questions.ruleOutExplanation, { question: 'left-knee-squat', explanation: 'ankle-mobility' })).rejects.toThrow('That question is already settled.');
  expect(await belief(f, 'left-knee-squat--ankle-mobility')).toMatchObject({ status: 'hypothesis' });
});
