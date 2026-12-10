import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVE_CONTEXT_TTL_MS, advanceActiveContext, CONVERSATION_HOT_MS, isActiveContextEmpty, renderActiveContext, SKILL_TOKEN_BUDGET, type ActiveContext, type OpenSkill } from '../reed-engine/active-context';
import { REED_SKILLS } from '../reed-engine/agents/skills';
import { renderMoment, withMoment } from '../reed-engine/prompts/context';
import type { TurnContext } from '../reed-engine';
import { continueContext } from '../evals/ports';

const NOW = Date.UTC(2026, 11, 8, 12);
const MIN = 60_000;
const SKILLS = [
  { name: 'pain-and-niggles', description: 'Pain.', content: '---\nname: pain-and-niggles\n---\nAsk where it hurts, then how it moves.' },
  { name: 'planning-a-block', description: 'Blocks.', content: 'Plan the block backwards from the date.' },
  { name: 'hybrid-week', description: 'Hybrid.', content: 'Balance the sports.' },
  { name: 'load-and-recovery', description: 'Load.', content: 'Watch the load.' },
];

const advance = (previous: ActiveContext | null, readSkills: string[] = [], update?: Parameters<typeof advanceActiveContext>[1]['update'], now = NOW, opened: OpenSkill[] = []) =>
  advanceActiveContext(previous, { opened, readSkills, update, skills: SKILLS, now });
/** One turn later: the skills still mounted are open as hot, as planTurnSkills would open them. */
const next = (previous: ActiveContext, now: number, readSkills: string[] = [], extra: OpenSkill[] = [], update?: Parameters<typeof advanceActiveContext>[1]['update']) =>
  advance(previous, readSkills, update, now, [...extra, ...(now - previous.updatedAt <= CONVERSATION_HOT_MS ? previous.mountedSkills.map(skill => ({ name: skill.name, why: 'hot' as const })) : [])]);
const names = (ctx: ActiveContext) => ctx.mountedSkills.map(skill => skill.name);

test('a skill read stays mounted for as long as the conversation is hot, and drops once it cools', () => {
  let ctx = advance(null, ['pain-and-niggles'], { topic: 'Knee' });
  assert.deepEqual(ctx.mountedSkills, [{ name: 'pain-and-niggles' }]);
  for (let turn = 1; turn <= 8; turn += 1) ctx = next(ctx, NOW + turn * 10 * MIN);
  assert.deepEqual(names(ctx), ['pain-and-niggles'], 'eight turns ten minutes apart: still open');
  ctx = next(ctx, ctx.updatedAt + CONVERSATION_HOT_MS + 1);
  assert.deepEqual(ctx.mountedSkills, [], 'more than an hour later the conversation has cooled');
  assert.equal(ctx.topic, 'Knee', 'the scratchpad itself lasts longer');
});

test('most recently relevant first, at most three, and the least recently relevant drops', () => {
  let ctx = advance(null, ['pain-and-niggles']);
  ctx = next(ctx, NOW + MIN, ['planning-a-block']);
  ctx = next(ctx, NOW + 2 * MIN, ['pain-and-niggles']);
  assert.deepEqual(names(ctx), ['pain-and-niggles', 'planning-a-block']);
  ctx = next(ctx, NOW + 3 * MIN, ['hybrid-week', 'load-and-recovery']);
  assert.deepEqual(names(ctx), ['load-and-recovery', 'hybrid-week', 'pain-and-niggles']);
});

test('the token budget keeps an oversized skill from crowding out the rest', () => {
  const huge = { name: 'huge', description: 'Huge.', content: 'x'.repeat(SKILL_TOKEN_BUDGET * 4) };
  const skills = [...SKILLS, huge];
  const ctx = advanceActiveContext(null, { readSkills: ['huge', 'pain-and-niggles'], skills, now: NOW });
  assert.deepEqual(names(ctx), ['pain-and-niggles'], 'read last, so most recent: the huge one no longer fits');
  const alone = advanceActiveContext(null, { readSkills: ['huge'], skills, now: NOW });
  assert.deepEqual(names(alone), ['huge'], 'the first always fits');
});

test('a routed skill stays only if the thinker read it or the router matched it again in this hot conversation', () => {
  const routed = (name: string): OpenSkill => ({ name, why: 'routed' });
  let ctx = advance(null, [], undefined, NOW, [routed('load-and-recovery')]);
  assert.deepEqual(ctx.mountedSkills, [], 'one match is a hint');
  assert.deepEqual(ctx.routedOnce, ['load-and-recovery']);
  assert.ok(!isActiveContextEmpty(ctx), 'kept so a second match can count');
  ctx = next(ctx, NOW + 5 * MIN, [], [routed('load-and-recovery')]);
  assert.deepEqual(names(ctx), ['load-and-recovery'], 'matched twice: it stays');
  assert.equal(ctx.routedOnce, undefined);

  const read = advance(null, ['pain-and-niggles'], undefined, NOW, [routed('pain-and-niggles')]);
  assert.deepEqual(names(read), ['pain-and-niggles'], 'read: it stays');

  const once = advance(null, [], undefined, NOW, [routed('load-and-recovery')]);
  const cooled = next(once, NOW + CONVERSATION_HOT_MS + 1, [], [routed('load-and-recovery')]);
  assert.deepEqual(cooled.mountedSkills, [], 'a match in an earlier conversation does not count');
  assert.deepEqual(cooled.routedOnce, ['load-and-recovery']);
});

test('a skill opened for a question or commitment stays while the conversation is hot', () => {
  let ctx = advance(null, [], undefined, NOW, [{ name: 'pain-and-niggles', why: 'question', about: 'left-knee' }]);
  assert.deepEqual(names(ctx), ['pain-and-niggles']);
  ctx = next(ctx, NOW + 5 * MIN);
  assert.deepEqual(names(ctx), ['pain-and-niggles']);
});

test('unknown skills are never mounted, and dropSkills unmounts', () => {
  let ctx = advance(null, ['made-up', 'pain-and-niggles', 'planning-a-block']);
  assert.deepEqual(names(ctx), ['planning-a-block', 'pain-and-niggles']);
  ctx = next(ctx, NOW + MIN, [], [], { dropSkills: ['pain-and-niggles'] });
  assert.deepEqual(names(ctx), ['planning-a-block']);
});

test('a topic change drops the old skills, questions and settled points, but keeps what this message opened or the thinker read', () => {
  let ctx = advance(null, ['pain-and-niggles'], { topic: 'Sore left knee', established: ['Hurts on stairs'], openQuestions: ['Swelling?'] });
  ctx = next(ctx, NOW, ['planning-a-block'], [], { topicChanged: true, topic: 'Ski trip block' });
  assert.deepEqual(ctx, { topic: 'Ski trip block', mountedSkills: [{ name: 'planning-a-block' }], established: [], openQuestions: [], updatedAt: NOW });

  const withNew = next(ctx, NOW, [], [{ name: 'hybrid-week', why: 'commitment', about: 'Ski legs' }], { topicChanged: true, established: ['Leaves on Jan 10'] });
  assert.equal(withNew.topic, null);
  assert.deepEqual(withNew.established, ['Leaves on Jan 10']);
  assert.deepEqual(names(withNew), ['hybrid-week']);
});

test('a scratchpad saved before skills stayed while hot still loads', () => {
  // As the thread validator still allows it (convex/reedEngineValues.ts).
  const stored = { topic: 'Knee', mountedSkills: [{ name: 'pain-and-niggles', turnsLeft: 1 }], established: [], openQuestions: [], updatedAt: NOW };
  const legacy: ActiveContext = stored;
  const ctx = next(legacy, NOW + MIN);
  assert.deepEqual(ctx.mountedSkills, [{ name: 'pain-and-niggles' }], 'turnsLeft is no longer written, and no longer counts down');
});

test('without a topic change the scratchpad carries over, and lists that are given replace the old ones', () => {
  let ctx = advance(null, [], { topic: 'Ski trip', established: ['Leaves Jan 10'], openQuestions: ['Which resort?', 'Lessons?'] });
  ctx = advance(ctx, [], { openQuestions: ['Lessons?'] });
  assert.equal(ctx.topic, 'Ski trip');
  assert.deepEqual(ctx.established, ['Leaves Jan 10']);
  assert.deepEqual(ctx.openQuestions, ['Lessons?']);
  ctx = advance(ctx, [], { topic: null });
  assert.equal(ctx.topic, null);
});

test('a gap of more than 48 hours starts fresh', () => {
  const old = advance(null, ['pain-and-niggles'], { topic: 'Knee', established: ['Hurts on stairs'] });
  const later = NOW + ACTIVE_CONTEXT_TTL_MS + 1;
  assert.equal(renderActiveContext(old, later), '');
  const next = advance(old, [], undefined, later);
  assert.ok(isActiveContextEmpty(next));
  assert.ok(!isActiveContextEmpty(advance(old, [], undefined, NOW + ACTIVE_CONTEXT_TTL_MS)));
});

test('lists are trimmed, deduplicated and bounded', () => {
  const long = 'x'.repeat(300);
  const ctx = advance(null, [], {
    topic: `  ${'t'.repeat(200)} `,
    established: ['  a  ', 'A', 'b', 'c', 'd', 'e', 'f', 'g', long, ''],
    openQuestions: ['one?', 'two?', 'three?', 'four?'],
  });
  assert.equal(ctx.topic!.length, 80);
  assert.deepEqual(ctx.established, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(ctx.openQuestions, ['one?', 'two?', 'three?']);
  const bounded = advance(null, [], { established: [long] });
  assert.equal(bounded.established[0].length, 140);
  assert.ok(bounded.established[0].endsWith('…'));
});

test('the rendered context shows the scratchpad; the skills are rendered with the moment', () => {
  const ctx = advance(null, ['pain-and-niggles'], { topic: 'Sore left knee', established: ['Hurts on stairs'], openQuestions: ['Any swelling?'] });
  const text = renderActiveContext(ctx, NOW);
  assert.match(text, /^# Active conversation context\n/);
  assert.match(text, /Topic: Sore left knee/);
  assert.match(text, /Established so far:\n- Hurts on stairs/);
  assert.match(text, /Still to clarify:\n- Any swelling\?/);
  assert.doesNotMatch(text, /Skill/);
  assert.equal(renderActiveContext(null, NOW), '');
  assert.equal(renderActiveContext({ topic: null, mountedSkills: [{ name: 'pain-and-niggles' }], established: [], openQuestions: [], updatedAt: NOW }, NOW), '');
});

const context: TurnContext = {
  now: NOW,
  person: { displayName: 'Sam', timeZone: 'UTC', trainingProfile: null },
  memory: { mentalModel: null, mentalModelUpdatedOn: null, mentalModelRevisions: 0, journeys: [], notes: [], pastNoteCount: 0, journal: [] },
  momentum: [],
  state: [],
  agreement: { push: 1, language: 'clean', depth: 1, warmth: 1, checkIns: 1, ownWords: null, setByPerson: false },
  appState: 'Chat open.',
  timeline: [],
  reentry: 'hot',
  lastMessageAt: NOW - MIN,
  recentMessages: [],
  olderReactions: [],
  workoutContext: null,
  images: [],
  widgetChoices: { sessions: [], presets: [] },
};

test('the last message is unchanged when there is no active context, and leads with it when there is', () => {
  const plain = `${renderMoment(context)}\n\n# Their message\nHi`;
  assert.equal(withMoment(context, 'Hi'), plain);
  assert.equal(withMoment({ ...context, activeContext: null }, 'Hi'), plain);
  assert.equal(withMoment({ ...context, activeContext: { topic: null, mountedSkills: [], established: [], openQuestions: [], updatedAt: NOW } }, 'Hi'), plain);

  const [skill, other, third, fourth] = REED_SKILLS;
  const active = withMoment({ ...context, activeContext: { topic: 'Knee', mountedSkills: [{ name: skill.name }], established: [], openQuestions: [], updatedAt: NOW } }, 'Hi', 'Their message', [
    { name: skill.name, why: 'hot' },
    { name: other.name, why: 'routed' },
    { name: third.name, why: 'question', about: 'left-knee' },
    { name: fourth.name, why: 'commitment', about: 'Ski legs' },
  ]);
  assert.match(active, /^# Active conversation context\n/);
  assert.ok(active.endsWith(plain), 'the moment and the message follow unchanged');
  for (const doc of [skill, other, third, fourth]) assert.ok(active.includes(doc.content.trim()));
  assert.match(active, new RegExp(`## Skill still open: ${skill.name}\n`));
  assert.match(active, new RegExp(`## Skill opened for this message: ${other.name}\n.*It is a hint`));
  assert.match(active, new RegExp(`## Skill open for your question \\[left-knee\\]: ${third.name}\n`));
  assert.match(active, new RegExp(`## Skill open for their commitment "Ski legs": ${fourth.name}\n`));
  assert.ok(active.indexOf('# Active conversation context') < active.indexOf(skill.name), 'the scratchpad, then the skills');
});

test('a scripted eval conversation carries the active context and the questions from one turn to the next', () => {
  const kept = advance(null, ['pain-and-niggles'], { topic: 'Knee' });
  const following = continueContext(context, [], NOW + MIN, { activeContext: kept });
  assert.equal(following.activeContext, kept);
  assert.equal(continueContext(following, [], NOW + 2 * MIN, {}).activeContext, kept, 'a turn that saved nothing leaves it as it was');
  assert.equal(continueContext(following, [], NOW + 2 * MIN, { activeContext: advance(kept, [], { topicChanged: true }) }).activeContext, null, 'an empty one clears it');

  const asked = continueContext(context, [], NOW + MIN, { questions: [{ key: 'left-knee', ask: 'Why does the left knee hurt in squats?', about: 'health', explanations: [{ key: 'ankles', text: 'Stiff ankles push the knee forward', confidence: 'guessing' }], skills: ['pain-and-niggles'] }] });
  assert.equal(asked.memory.questions?.[0].key, 'left-knee');
  assert.deepEqual(asked.memory.questions?.[0].skills, ['pain-and-niggles']);
  assert.equal(asked.memory.questions?.[0].explanations[0].key, 'ankles');
  const updated = continueContext(asked, [], NOW + 2 * MIN, { questions: [{ key: 'left-knee', explanations: [{ key: 'ankles', ruledOut: 'Ankle drills changed nothing' }], skills: ['load-and-recovery'] }] });
  assert.deepEqual(updated.memory.questions?.[0].skills, ['load-and-recovery', 'pain-and-niggles']);
  assert.equal(updated.memory.questions?.[0].ruledOut[0].key, 'ankles');
  const closed = continueContext(updated, [], NOW + 3 * MIN, { questions: [{ key: 'left-knee', close: { conclusion: 'It was load.' } }] });
  assert.deepEqual(closed.memory.questions, []);
});
