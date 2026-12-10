import assert from 'node:assert/strict';
import test from 'node:test';
import { CONVERSATION_HOT_MS, type ActiveContext } from '../reed-engine/active-context';
import type { CommitmentRecord } from '../reed-engine/commitments';
import { mergeQuestionSkills, type OpenQuestion } from '../reed-engine/questions';
import { contentWords, describeOpenSkills, planTurnSkills, situationSkills, skillsUsedThisTurn } from '../reed-engine/skill-lifecycle';

const NOW = Date.UTC(2026, 11, 10, 12);
const MIN = 60_000;
const doc = (name: string, size = 400) => ({ name, description: `${name}.`, content: 'x'.repeat(size) });
const SKILLS = ['pain-and-niggles', 'load-and-recovery', 'working-out-why', 'commitments-and-challenges', 'planning-a-block', 'sport-running', 'mobility-and-movement-chain'].map(name => doc(name));
const AVAILABLE = new Set(SKILLS.map(skill => skill.name));

const KNEE: OpenQuestion = {
  key: 'left-knee-squat',
  question: 'Why does the left knee hurt in deep squats?',
  about: 'health',
  openedOn: '2026-11-20',
  explanations: [{ key: 'ankles', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing' }],
  ruledOut: [{ key: 'load', text: 'Too much squat volume', why: 'Two easier weeks changed nothing' }],
  skills: ['pain-and-niggles', 'working-out-why'],
};
const COMMITMENT: CommitmentRecord = {
  title: 'Handstand habit',
  finishLine: '8 handstand sessions before the trip',
  dose: '10 minutes of wall holds',
  completedCount: 3,
  startsOn: '2026-12-01',
  endsOn: '2026-12-28',
  reserveSkips: 2,
  usedSkips: 0,
  status: 'active',
};
const memory = { questions: [KNEE], commitments: [COMMITMENT] };
const plan = (message: string, activeContext: ActiveContext | null = null, extra: Partial<Parameters<typeof planTurnSkills>[0]> = {}) =>
  planTurnSkills({ activeContext, message, memory, skills: SKILLS, now: NOW, route: true, ...extra });

test('content words skip greetings and filler, and match plurals and -ing forms', () => {
  assert.deepEqual([...contentWords('Hey! Morning, how was training today?')], []);
  assert.deepEqual([...contentWords('Squatting hurt my knees')].sort(), ['hurt', 'knee', 'squat']);
});

test('a message weeks later that touches an open question brings back the skills it was worked on with', () => {
  assert.deepEqual(situationSkills('Did deep squats today and the knee felt fine', memory, AVAILABLE), [
    { name: 'pain-and-niggles', why: 'question', about: 'left-knee-squat' },
    { name: 'working-out-why', why: 'question', about: 'left-knee-squat' },
  ]);
  assert.deepEqual(situationSkills('My ankles feel looser after the drills', memory, AVAILABLE).map(skill => skill.name), ['pain-and-niggles', 'working-out-why'], 'an explanation\'s words count too');
  assert.deepEqual(situationSkills('Did the extra volume from last month matter?', memory, AVAILABLE).map(skill => skill.name), ['pain-and-niggles', 'working-out-why'], 'and a ruled-out one\'s');
});

test('a question saved without skills routes its own words; a skill no longer shipped is skipped', () => {
  const bare = { ...KNEE, skills: undefined };
  assert.deepEqual(situationSkills('knee was fine today', { questions: [bare] }, AVAILABLE).map(skill => skill.name), ['pain-and-niggles', 'mobility-and-movement-chain'], 'the question\'s pain, its explanation\'s stiff ankles');
  const renamed = { ...KNEE, skills: ['retired-skill'] };
  assert.deepEqual(situationSkills('knee was fine today', { questions: [renamed] }, AVAILABLE).map(skill => skill.name), ['pain-and-niggles', 'mobility-and-movement-chain']);
});

test('an active commitment the message touches brings the commitments skill; a finished one does not', () => {
  assert.deepEqual(situationSkills('Got my wall holds in', memory, AVAILABLE), [{ name: 'commitments-and-challenges', why: 'commitment', about: 'Handstand habit' }]);
  assert.deepEqual(situationSkills('Got my wall holds in', { commitments: [{ ...COMMITMENT, status: 'completed' }] }, AVAILABLE), []);
});

test('an unrelated message opens nothing, whatever is open in memory', () => {
  for (const message of ['Morning!', 'Thanks, sounds good', 'How many sets did I do last week?', 'Log 80 kg']) assert.deepEqual(plan(message), [], message);
});

test('a turn opens what the message matches first, then the hot skills by recency, within the cap', () => {
  const hot: ActiveContext = { topic: 'Block', mountedSkills: [{ name: 'planning-a-block' }, { name: 'sport-running' }], established: [], openQuestions: [], updatedAt: NOW - 5 * MIN };
  assert.deepEqual(plan('Squats were heavy, knee felt fine', hot), [
    { name: 'pain-and-niggles', why: 'question', about: 'left-knee-squat' },
    { name: 'working-out-why', why: 'question', about: 'left-knee-squat' },
    { name: 'planning-a-block', why: 'hot' },
  ], 'three at most: the least recently relevant hot skill waits');
  assert.deepEqual(plan('What should Friday look like?', hot), [{ name: 'planning-a-block', why: 'hot' }, { name: 'sport-running', why: 'hot' }]);
  assert.deepEqual(plan('Running felt easy', hot).map(skill => `${skill.name}:${skill.why}`), ['sport-running:hot', 'planning-a-block:hot'], 'a hot skill matched again moves to the front and stays hot');
});

test('a cooled conversation keeps no hot skills, and intake opens only hot ones', () => {
  const cooled: ActiveContext = { topic: 'Block', mountedSkills: [{ name: 'planning-a-block' }], established: [], openQuestions: [], updatedAt: NOW - CONVERSATION_HOT_MS - 1 };
  assert.deepEqual(plan('What should Friday look like?', cooled), []);
  const hot = { ...cooled, updatedAt: NOW - MIN };
  assert.deepEqual(plan('My knee hurts. Here is my plan from the physio.', hot, { route: false }), [{ name: 'planning-a-block', why: 'hot' }]);
});

test('the token budget is shared across every way in', () => {
  const skills = SKILLS.map(skill => (skill.name === 'working-out-why' ? doc(skill.name, 12_000) : skill));
  assert.deepEqual(plan('Squats were heavy, knee felt fine', null, { skills }).map(skill => skill.name), ['pain-and-niggles']);
});

test('a question remembers what was read, then what was open, at most three; merging keeps the newest first', () => {
  assert.deepEqual(skillsUsedThisTurn(['load-and-recovery', 'pain-and-niggles'], [{ name: 'pain-and-niggles', why: 'routed' }, { name: 'sport-running', why: 'hot' }, { name: 'planning-a-block', why: 'hot' }]), ['pain-and-niggles', 'load-and-recovery', 'sport-running']);
  assert.deepEqual(mergeQuestionSkills(['mobility-and-movement-chain'], ['pain-and-niggles', 'working-out-why', 'load-and-recovery']), ['mobility-and-movement-chain', 'pain-and-niggles', 'working-out-why']);
  assert.deepEqual(mergeQuestionSkills(undefined, ['pain-and-niggles']), ['pain-and-niggles']);
  assert.equal(describeOpenSkills([{ name: 'a', why: 'hot' }, { name: 'b', why: 'question', about: 'k' }]), 'a:hot,b:question');
});
