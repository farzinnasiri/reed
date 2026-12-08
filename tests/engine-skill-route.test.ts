import assert from 'node:assert/strict';
import test from 'node:test';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { REED_SKILLS } from '../reed-engine/agents/skills';
import { routeSkill } from '../reed-engine/agents/skill-route';
import { withCacheBreakpoint } from '../reed-engine/agents/voice';

const ALL = new Set(REED_SKILLS.map(skill => skill.name));

test('every routed skill exists', () => {
  for (const message of ['my knee hurts', 'I fell off the wagon', 'my bench has plateaued', 'challenge me', 'snowboarding trip', 'bouldering', 'bjj tonight', 'half marathon', 'handstand practice', 'trekking in June']) {
    const skill = routeSkill(message, ALL);
    assert.ok(skill && ALL.has(skill), `${message} → ${skill}`);
  }
});

test('their words open the one skill they plainly call for; pain comes first', () => {
  assert.equal(routeSkill('My knee hurts a bit after the half marathon', ALL), 'pain-and-niggles');
  assert.equal(routeSkill('I have missed two weeks, back after the flu', ALL), 'getting-back-on-track');
  assert.equal(routeSkill('Why is my squat stuck at 100?', ALL), 'finding-the-bottleneck');
  assert.equal(routeSkill('Going bouldering tomorrow', ALL), 'sport-climbing');
  for (const message of ['Morning!', 'How many sets did I do last week?', 'Log 80 kg', 'Thanks, sounds good']) assert.equal(routeSkill(message, ALL), null, message);
});

test('a skill already open, or one not shipped, is not routed', () => {
  assert.equal(routeSkill('my shoulder is sore', ALL, new Set(['pain-and-niggles'])), null);
  assert.equal(routeSkill('my shoulder is sore', new Set(['sport-climbing'])), null);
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
