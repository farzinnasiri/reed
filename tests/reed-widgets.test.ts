import assert from 'node:assert/strict';
import { cleanReply } from '../reed-engine/agents/voice';
import test from 'node:test';
import {
  sanitizeReedPresentation, sanitizeReedReplies, sanitizeReedWidget,
} from '../convex/reedWidgets';

const facts = {
  profileId: 'viewer', session: { _id: 'session', profileId: 'viewer', status: 'ended' },
  enabledPresetKeys: ['walk', 'cycle', 'mobility', 'stretching', 'run', 'pull_ups', 'push_ups'],
};

test('session widget requires an existing, owned, ended session', () => {
  const widget = { kind: 'session_summary', sessionId: 'session' };
  assert.deepEqual(sanitizeReedWidget(widget, facts), widget);
  assert.equal(sanitizeReedWidget(widget, { ...facts, session: null }), undefined);
  assert.equal(sanitizeReedWidget(widget, { ...facts, session: { ...facts.session, profileId: 'other' } }), undefined);
  assert.equal(sanitizeReedWidget(widget, { ...facts, session: { ...facts.session, status: 'active' } }), undefined);
  assert.equal(sanitizeReedWidget({ ...widget, sessionId: 'other' }, facts), undefined);
  assert.equal(sanitizeReedWidget({ kind: 'session_summary', sessionId: 42 }, facts), undefined);
});

test('quick-log widgets retain enabled keys, dedupe and cap at six after filtering', () => {
  assert.deepEqual(sanitizeReedWidget({ kind: 'quick_log', presetKeys: [
    'disabled', 2, 'walk', 'walk', 'cycle', 'mobility', 'stretching', 'run', 'pull_ups', 'push_ups',
  ] }, facts), { kind: 'quick_log', presetKeys: ['walk', 'cycle', 'mobility', 'stretching', 'run', 'pull_ups'] });
  for (const presetKeys of [[], ['disabled'], null, 'walk']) {
    assert.equal(sanitizeReedWidget({ kind: 'quick_log', presetKeys }, facts), undefined);
  }
  assert.equal(sanitizeReedWidget({ kind: 'quick_log', presetKeys: ['walk'] }, { ...facts, enabledPresetKeys: [] }), undefined);
});

test('widget catalog strips copied data and rejects unsupported kinds or multiple widgets', () => {
  assert.deepEqual(sanitizeReedWidget({ kind: 'weigh_in', lastKg: 85, style: 'blue' }, facts), { kind: 'weigh_in' });
  for (const value of [undefined, null, 'weigh_in', {}, { kind: 'plan' }, [{ kind: 'weigh_in' }]]) {
    assert.equal(sanitizeReedWidget(value, facts), undefined);
  }
});

test('reply chips trim, drop invalid/long items, dedupe case-insensitively and cap at three', () => {
  assert.deepEqual(sanitizeReedReplies([' ', null, ' Yes ', 'YES', 'a'.repeat(25), 'No', 'Later', 'Never']), ['Yes', 'No', 'Later']);
  assert.deepEqual(sanitizeReedReplies(['a'.repeat(24)]), ['a'.repeat(24)]);
  assert.equal(sanitizeReedReplies(['🙂', 'Log 🙂']), undefined);
  assert.deepEqual(sanitizeReedReplies(['Later.', 'LATER!', 'Plan Friday?', 'Log weight…']), ['Later', 'Plan Friday?', 'Log weight']);
  for (const value of [undefined, null, 'Yes', [], [' ', 'a'.repeat(25)]]) {
    assert.equal(sanitizeReedReplies(value), undefined);
  }
});

test('useful reply chips can follow statements and never change reply text', () => {
  const response = 'Do you want to focus on strength?';
  const value = { widget: { kind: 'session_summary', sessionId: 'foreign' }, replies: [' Yes ', 'No'] };
  assert.deepEqual(sanitizeReedPresentation(value, facts, response), { replies: ['Yes', 'No'] });
  assert.deepEqual(sanitizeReedPresentation(value, facts, 'Focus on strength.'), { replies: ['Yes', 'No'] });
  assert.deepEqual(sanitizeReedPresentation({ widget: { kind: 'weigh_in' }, replies: ['Yes'] }, facts, 'Ready？'), {
    widget: { kind: 'weigh_in' }, replies: ['Yes'],
  });
});

test('presentation from the engine keeps a valid widget and replies', () => {
  const response = 'Your session is ready.\nWould you like recovery next?';
  assert.deepEqual(sanitizeReedPresentation({ widget: { kind: 'session_summary', sessionId: 'session' }, replies: ['Yes', 'No'] }, facts, response), {
    widget: { kind: 'session_summary', sessionId: 'session' }, replies: ['Yes', 'No'],
  });
});

test('voice output is cleaned of wrappers and legacy envelopes', () => {
  assert.equal(cleanReply('```\nFenced reply\n```'), 'Fenced reply');
  assert.equal(cleanReply('Reed: Plain reply'), 'Plain reply');
  assert.equal(cleanReply('Two things — sleep and load.'), 'Two things, sleep and load.');
  assert.equal(cleanReply('{"response":"Old envelope"}'), 'Old envelope');
  assert.equal(cleanReply('Plain text reply'), 'Plain text reply');
});

test('unsupported widgets and malformed replies are dropped', () => {
  assert.deepEqual(sanitizeReedPresentation({ widget: { kind: 'unsupported' }, replies: 'invalid' }, facts, 'A useful reply?'), {});
});


test('Reed markdown: paragraphs, lists, headings and inline styles, and a preview that knows it was cut', async () => {
  const { parseMarkdown, previewBlocks, markdownToPlain } = await import('../components/reed/markdown');
  const blocks = parseMarkdown('## The week\nYou trained **three** times, *mostly* evenings.\n\n- Monday: legs\n- Tuesday: pull\n\n1. Rest\n2. Swim easy');
  assert.deepEqual(blocks.map(block => block.kind), ['heading', 'paragraph', 'list', 'list']);
  assert.deepEqual(blocks[1].kind === 'paragraph' && blocks[1].inline, [{ text: 'You trained ' }, { text: 'three', bold: true }, { text: ' times, ' }, { text: 'mostly', italic: true }, { text: ' evenings.' }]);
  assert.equal(blocks[3].kind === 'list' && blocks[3].ordered, true);
  assert.equal(markdownToPlain('**Bold** and snake_case_name'), 'Bold and snake_case_name');
  const preview = previewBlocks('First paragraph is short.\n\nSecond paragraph is much longer than the budget allows here.', 30);
  assert.equal(preview.blocks.length, 1);
  assert.equal(preview.cut, true);
  assert.equal(previewBlocks('Short.', 30).cut, false);
});
