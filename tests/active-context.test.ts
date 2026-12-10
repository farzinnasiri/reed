import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVE_CONTEXT_TTL_MS, advanceActiveContext, isActiveContextEmpty, renderActiveContext, type ActiveContext } from '../reed-engine/active-context';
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
const VALID = new Set(SKILLS.map(skill => skill.name));

const advance = (previous: ActiveContext | null, readSkills: string[] = [], update?: Parameters<typeof advanceActiveContext>[1]['update'], now = NOW) =>
  advanceActiveContext(previous, { readSkills, update, validSkillNames: VALID, now });

test('a skill stays mounted for three turns after it is read, then drops', () => {
  let ctx = advance(null, ['pain-and-niggles']);
  assert.deepEqual(ctx.mountedSkills, [{ name: 'pain-and-niggles', turnsLeft: 3 }]);
  ctx = advance(ctx, [], undefined, NOW + MIN);
  assert.equal(ctx.mountedSkills[0].turnsLeft, 2);
  ctx = advance(ctx, [], undefined, NOW + 2 * MIN);
  assert.equal(ctx.mountedSkills[0].turnsLeft, 1);
  ctx = advance(ctx, [], undefined, NOW + 3 * MIN);
  assert.deepEqual(ctx.mountedSkills, []);
  assert.ok(isActiveContextEmpty(ctx));
});

test('reading a mounted skill again refreshes it, and at most three are kept, most recent first', () => {
  let ctx = advance(null, ['pain-and-niggles']);
  ctx = advance(ctx, ['planning-a-block']);
  ctx = advance(ctx, ['pain-and-niggles']);
  assert.deepEqual(ctx.mountedSkills, [{ name: 'pain-and-niggles', turnsLeft: 3 }, { name: 'planning-a-block', turnsLeft: 2 }]);
  ctx = advance(ctx, ['hybrid-week', 'load-and-recovery']);
  assert.deepEqual(ctx.mountedSkills.map(skill => skill.name), ['load-and-recovery', 'hybrid-week', 'pain-and-niggles']);
});

test('unknown skills are never mounted, and dropSkills unmounts', () => {
  let ctx = advance(null, ['made-up', 'pain-and-niggles', 'planning-a-block']);
  assert.deepEqual(ctx.mountedSkills.map(skill => skill.name), ['planning-a-block', 'pain-and-niggles']);
  ctx = advance(ctx, [], { dropSkills: ['pain-and-niggles'] });
  assert.deepEqual(ctx.mountedSkills.map(skill => skill.name), ['planning-a-block']);
});

test('a topic change drops the old skills, questions and settled points, but keeps what was read this turn', () => {
  let ctx = advance(null, ['pain-and-niggles'], { topic: 'Sore left knee', established: ['Hurts on stairs'], openQuestions: ['Swelling?'] });
  ctx = advance(ctx, ['planning-a-block'], { topicChanged: true, topic: 'Ski trip block' });
  assert.deepEqual(ctx, { topic: 'Ski trip block', mountedSkills: [{ name: 'planning-a-block', turnsLeft: 3 }], established: [], openQuestions: [], updatedAt: NOW });

  const withNew = advance(ctx, [], { topicChanged: true, established: ['Leaves on Jan 10'] });
  assert.equal(withNew.topic, null);
  assert.deepEqual(withNew.established, ['Leaves on Jan 10']);
  assert.deepEqual(withNew.mountedSkills, []);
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
  assert.equal(renderActiveContext(old, SKILLS, later), '');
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

test('the rendered context shows the scratchpad and the full body of each mounted skill', () => {
  const ctx = advance(null, ['pain-and-niggles'], { topic: 'Sore left knee', established: ['Hurts on stairs'], openQuestions: ['Any swelling?'] });
  const text = renderActiveContext(ctx, SKILLS, NOW);
  assert.match(text, /^# Active conversation context\n/);
  assert.match(text, /Topic: Sore left knee/);
  assert.match(text, /Established so far:\n- Hurts on stairs/);
  assert.match(text, /Still to clarify:\n- Any swelling\?/);
  assert.match(text, /## Skill already open: pain-and-niggles\n.*no need to call read_skill/);
  assert.match(text, /Ask where it hurts, then how it moves\./);
  assert.equal(renderActiveContext(null, SKILLS, NOW), '');
  assert.equal(renderActiveContext({ topic: null, mountedSkills: [], established: [], openQuestions: [], updatedAt: NOW }, SKILLS, NOW), '');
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

  const skill = REED_SKILLS[0];
  const active = withMoment({ ...context, activeContext: { topic: 'Knee', mountedSkills: [{ name: skill.name, turnsLeft: 2 }], established: [], openQuestions: [], updatedAt: NOW } }, 'Hi');
  assert.match(active, /^# Active conversation context\n/);
  assert.ok(active.endsWith(plain), 'the moment and the message follow unchanged');
  assert.ok(active.includes(skill.content.trim()));
});

test('a scripted eval conversation carries the active context from one turn to the next', () => {
  const kept = advance(null, ['pain-and-niggles'], { topic: 'Knee' });
  const next = continueContext(context, [], NOW + MIN, { activeContext: kept });
  assert.equal(next.activeContext, kept);
  assert.equal(continueContext(next, [], NOW + 2 * MIN, {}).activeContext, kept, 'a turn that saved nothing leaves it as it was');
  assert.equal(continueContext(next, [], NOW + 2 * MIN, { activeContext: advance(kept, [], { topicChanged: true }) }).activeContext, null, 'an empty one clears it');
});
