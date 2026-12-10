import assert from 'node:assert/strict';
import test from 'node:test';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { REED_SKILLS } from '../reed-engine/agents/skills';
import { routeSkills } from '../reed-engine/agents/skill-route';
import { withCacheBreakpoint } from '../reed-engine/agents/voice';

const ALL = new Set(REED_SKILLS.map(skill => skill.name));

test('every routed skill exists', () => {
  for (const message of ['my knee hurts', 'I fell off the wagon', 'my bench has plateaued', 'challenge me', 'snowboarding trip', 'bouldering', 'bjj tonight', 'half marathon', 'handstand practice', 'trekking in June', 'legs are so sore']) {
    const [skill] = routeSkills(message, ALL);
    assert.ok(skill && ALL.has(skill), `${message} → ${skill}`);
  }
});

const WITH_NEW = ALL;
const first = (message: string, available: ReadonlySet<string> = ALL) => routeSkills(message, available)[0] ?? null;

test('their words open the skill they plainly call for; real pain comes first', () => {
  assert.equal(first('My knee hurts a bit after the half marathon'), 'pain-and-niggles');
  assert.equal(first('I have missed two weeks, back after the flu'), 'getting-back-on-track');
  assert.equal(first('Why is my squat stuck at 100?'), 'working-out-why');
  assert.equal(first('Going bouldering tomorrow'), 'sport-climbing');
  for (const message of ['Morning!', 'How many sets did I do last week?', 'Log 80 kg', 'Thanks, sounds good', "I'm back!"]) assert.deepEqual(routeSkills(message, WITH_NEW), [], message);
});

test('sore after a hard session is recovery, a sore joint is pain', () => {
  assert.deepEqual(routeSkills('Legs are so sore after yesterday\'s squats', ALL), ['load-and-recovery']);
  assert.deepEqual(routeSkills('DOMS is brutal today', ALL), ['load-and-recovery']);
  assert.deepEqual(routeSkills('My left knee is sore', ALL), ['pain-and-niggles']);
  assert.deepEqual(routeSkills('sore shoulder after bench', ALL), ['pain-and-niggles']);
  assert.deepEqual(routeSkills('I have a sore throat, should I train?', ALL), []);
  assert.deepEqual(routeSkills('My forearms ache after climbing', ALL), ['pain-and-niggles', 'sport-climbing'], 'an ache is still pain, as before');
});

test('a stall, recurring pain or fatigue with no clear cause opens working out why', () => {
  assert.deepEqual(routeSkills('My knee keeps hurting every time I squat', ALL), ['pain-and-niggles', 'working-out-why']);
  assert.deepEqual(routeSkills('I have been so tired for weeks and I sleep fine', ALL), ['working-out-why']);
  assert.deepEqual(routeSkills('Feeling flat and no energy in BJJ lately', ALL), ['working-out-why', 'sport-martial-arts']);
  assert.deepEqual(routeSkills('a bit tired today', ALL), []);
  assert.deepEqual(routeSkills("Elbow's no better. Two weeks without pull-ups and it still aches", ALL), ['pain-and-niggles', 'working-out-why']);
});

test('eating, mobility and habits open their skills', () => {
  assert.equal(first('Should I eat more protein on a cut?', WITH_NEW), 'fuel-and-recovery-basics');
  assert.equal(first('I crash in the afternoon, is it my iron?', WITH_NEW), 'fuel-and-recovery-basics');
  assert.equal(first("Can't get deep in my squat, ankles feel stiff", WITH_NEW), 'mobility-and-movement-chain');
  assert.equal(first('My hamstring flexibility is awful', WITH_NEW), 'mobility-and-movement-chain');
  assert.equal(first('I keep skipping my morning sessions', WITH_NEW), 'building-habits');
  assert.equal(first("I can't stick to a routine", WITH_NEW), 'building-habits');
});

test('at most two skills, when the message plainly needs both', () => {
  assert.deepEqual(routeSkills('My knee hurts and my ankles are so stiff I can\'t get deep', WITH_NEW), ['pain-and-niggles', 'mobility-and-movement-chain']);
  assert.equal(routeSkills('knee hurts, stuck on squats, stiff ankles, eating badly, running a marathon', WITH_NEW).length, 2);
});

test('a skill already open, or one not shipped, is not routed again', () => {
  assert.deepEqual(routeSkills('my shoulder is sore', ALL, new Set(['pain-and-niggles'])), []);
  assert.deepEqual(routeSkills('my shoulder is sore', new Set(['sport-climbing'])), []);
  // The open one still counts toward the two.
  assert.deepEqual(routeSkills('knee hurts every time I squat, stiff ankles', WITH_NEW, new Set(['pain-and-niggles'])), ['working-out-why']);
});

test('the voice cache breakpoint marks the end of the stable prefix only', () => {
  const marked = withCacheBreakpoint([new SystemMessage('soul'), new HumanMessage('hi'), new AIMessage('hey')]);
  assert.equal(marked[0].content, 'soul');
  assert.equal(marked[1].content, 'hi');
  assert.ok(AIMessage.isInstance(marked[2]));
  assert.deepEqual(marked[2].content, [{ type: 'text', text: 'hey', cache_control: { type: 'ephemeral' } }]);
  const alone = withCacheBreakpoint([new SystemMessage('soul')]);
  assert.ok(SystemMessage.isInstance(alone[0]));
  assert.deepEqual(alone[0].content, [{ type: 'text', text: 'soul', cache_control: { type: 'ephemeral' } }]);
});
