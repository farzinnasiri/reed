import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceActiveContext, isActiveContextEmpty, stickyKitNames, type ActiveContext } from '../reed-engine/active-context';
import { REED_SKILLS } from '../reed-engine/agents/skills';
import { KITS, kitForSkill, kitOf, kitsForTurn, routeKits, ToolKits, type KitRoute } from '../reed-engine/agents/tool-kits';

const route = (message: string, extra: Partial<KitRoute> = {}) => [...routeKits({ surface: 'chat', message, hasImages: false, openSkills: [], sticky: [], ...extra })];

test('every kit tool belongs to exactly one kit, and every skill a kit names is shipped', () => {
  const names = Object.values(KITS).flatMap(kit => kit.tools);
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.ok(kitOf(name));
  const skills = new Set(REED_SKILLS.map(skill => skill.name));
  for (const skill of ['planning-a-block', 'hybrid-week', 'commitments-and-challenges', 'getting-back-on-track']) {
    assert.ok(skills.has(skill), skill);
    assert.ok(kitForSkill(skill));
  }
});

test('a plain message loads no kit; plain cues load the one they call for', () => {
  for (const message of ['hey', 'How did my week go?', 'What\'s my best bench ever?', 'Why did my knee go?', 'wakeboarded 2 hours saturday, forearms are toast']) assert.deepEqual(route(message), [], message);
  assert.deepEqual(route('Help me plan my week with BJJ.'), ['planning']);
  assert.deepEqual(route('what should I train today?'), ['planning']);
  assert.deepEqual(route('Let\'s do 6 days a week again'), ['planning']);
  assert.deepEqual(route('Challenge me to something for December'), ['commitment']);
  assert.deepEqual(route('Walked again. That\'s 50 days straight now.'), ['commitment']);
  assert.deepEqual(route('I weighed 81.4 this morning'), ['cards']);
  assert.deepEqual(route('Can you push me harder?'), ['cards']);
  // "Yes" to an offer Reed made in his last message.
  assert.deepEqual(route('yes please', { lastReply: 'Want me to put a plan together for the next two weeks?' }), ['planning']);
  assert.deepEqual(route('yes please', { lastReply: 'Nice work today.' }), []);
});

test('photos, open skills and sticky kits load kits; a surface never gets a kit it lacks', () => {
  assert.deepEqual(route('Here', { hasImages: true }), ['cards']);
  assert.deepEqual(route('Morning', { openSkills: ['planning-a-block', 'pain-and-niggles'] }), ['planning']);
  assert.deepEqual(route('Morning', { sticky: ['background', 'nonsense'] }), ['background']);
  assert.deepEqual([...routeKits({ surface: 'workout', message: 'Plan my week and challenge me', hasImages: false, openSkills: [], sticky: ['planning'] })], ['workout']);
  assert.deepEqual([...routeKits({ surface: 'intake', message: 'my old programme', hasImages: false, openSkills: [], sticky: [] })], ['cards']);
});

test('tools in no kit are always visible; kit tools follow the core in a fixed kit order', () => {
  const kits = new ToolKits(['planning', 'commitment', 'cards', 'background'], ['cards']);
  const tools = ['propose_commitment', 'training_summary', 'show_widget', 'propose_plan', 'remember', 'record_bodyweight'].map(name => ({ name }));
  assert.deepEqual(kits.arrange(tools.filter(item => kits.visible(item.name))).map(item => item.name), ['training_summary', 'remember', 'show_widget', 'record_bodyweight']);
  assert.equal(kits.load('commitment', 'asked'), true);
  assert.equal(kits.load('commitment', 'asked'), false);
  assert.equal(kits.load('workout', 'called'), false, 'not on this surface');
  assert.equal(kits.load('planning', 'skill'), true);
  assert.deepEqual(kits.arrange(tools.filter(item => kits.visible(item.name))).map(item => item.name), ['training_summary', 'remember', 'propose_plan', 'propose_commitment', 'show_widget', 'record_bodyweight']);
  assert.deepEqual(kits.loadedMidTurn, ['commitment', 'planning']);
  assert.deepEqual([...kits.used], ['commitment'], 'a skill loads a kit without using it; a kit not on the surface is never used');
  assert.deepEqual(kits.unloaded, ['background']);
  assert.deepEqual(kitsForTurn({ surface: 'workout', message: 'hi', hasImages: false, openSkills: [], sticky: [] }).always, ['workout']);
});

const NOW = Date.UTC(2026, 11, 8, 12);
const KIT_NAMES = new Set(Object.keys(KITS));
const advance = (previous: ActiveContext | null, usedKits: string[] = [], now = NOW, topicChanged = false) =>
  advanceActiveContext(previous, { readSkills: [], skills: REED_SKILLS, usedKits, validKitNames: KIT_NAMES, update: topicChanged ? { topicChanged } : undefined, now });

test('a used kit stays loaded for three turns, is refreshed by use, and goes on a topic change or a long silence', () => {
  let ctx = advance(null, ['planning', 'nonsense']);
  assert.deepEqual(ctx.kits, [{ name: 'planning', turnsLeft: 3 }]);
  assert.equal(isActiveContextEmpty(ctx), false, 'a kit alone is worth keeping');
  ctx = advance(ctx, ['cards'], NOW + 1);
  assert.deepEqual(ctx.kits, [{ name: 'cards', turnsLeft: 3 }, { name: 'planning', turnsLeft: 2 }]);
  ctx = advance(ctx, ['planning'], NOW + 2);
  assert.deepEqual(ctx.kits, [{ name: 'planning', turnsLeft: 3 }, { name: 'cards', turnsLeft: 2 }]);
  assert.deepEqual(stickyKitNames(ctx, NOW + 3), ['planning', 'cards']);
  assert.deepEqual(stickyKitNames(ctx, NOW + 49 * 60 * 60 * 1000), []);
  assert.equal(advance(ctx, [], NOW + 3, true).kits, undefined, 'a topic change clears them');
  let decayed: ActiveContext = ctx;
  for (let turn = 0; turn < 3; turn += 1) decayed = advance(decayed, [], NOW + 10 + turn);
  assert.equal(decayed.kits, undefined, 'none left: the field is left out, as before kits');
});
