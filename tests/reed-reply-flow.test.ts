import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { bubbleDelays, bubblePauseMs, markBubbles, planBubbleReveals, replyStageExpression, replyStageLabel, replyStageOf } from '../domains/reed/reply-flow';
import type { ReedMessage } from '../components/reed/reed.types';
import { platformModule } from './helpers/platform-module';

const PAUSE = { baseMs: 450, perWordMs: 35, minMs: 700, maxMs: 1600 };

type Row = Pick<ReedMessage, 'id' | 'serverId' | 'role' | 'status' | 'createdAt' | 'replyOf' | 'text'>;
const row = (id: string, createdAt: number, extra: Partial<Row> = {}): Row => ({ id, serverId: id, role: 'assistant', status: 'sent', createdAt, text: `${id} text`, ...extra });

test('stage labels are what the server reports, never an estimate', () => {
  assert.equal(replyStageOf({}), 'received');
  assert.equal(replyStageOf({ replyStage: 'looking' }), 'looking');
  assert.equal(replyStageLabel('received'), 'Reading');
  assert.equal(replyStageLabel('reading'), 'Thinking');
  assert.equal(replyStageLabel('looking', 'Looking at your weigh-ins'), 'Looking at your weigh-ins');
  assert.equal(replyStageLabel('looking', '  '), 'Looking into it');
  assert.equal(replyStageLabel('writing', 'Looking at your squat'), 'Writing', 'writing drops the tool label');
  assert.deepEqual((['received', 'reading', 'looking', 'writing'] as const).map(replyStageExpression), ['thinking', 'thinking', 'focused', 'typing']);
});

test('a split reply groups its later bubbles; its holding line stays a message of its own', () => {
  const rows = [
    row('u1', 100, { role: 'user', replyOf: undefined }),
    row('hold', 200, { replyOf: 'r1' }),
    row('u2', 250, { role: 'user' }),
    row('r1', 300, { text: 'Squat is moving.' }),
    row('b2', 301, { replyOf: 'r1', text: 'Go easy on that knee.' }),
    row('b3', 302, { replyOf: 'r1', text: 'Friday?' }),
  ];
  const marks = markBubbles(rows);
  assert.equal(marks.has('hold'), false, 'the holding line came before the reply ended');
  assert.deepEqual(marks.get('r1'), { continues: false, continued: true });
  assert.deepEqual(marks.get('b2'), { continues: true, continued: true });
  assert.deepEqual(marks.get('b3'), { continues: true, continued: false, replyText: 'Squat is moving.\n\nGo easy on that knee.\n\nFriday?' });
});

test('while the reply is still pending, a row naming it is its holding line', () => {
  const marks = markBubbles([row('r1', 100, { status: 'pending', text: '' }), row('hold', 200, { replyOf: 'r1' })]);
  assert.equal(marks.size, 0);
});

test('a single-bubble reply carries no marks', () => {
  assert.equal(markBubbles([row('u1', 100, { role: 'user' }), row('r1', 200)]).size, 0);
});

test('the pause before a bubble grows with its length and stays within bounds', () => {
  assert.equal(bubblePauseMs('ok', PAUSE), 700, 'never shorter than the minimum');
  assert.equal(bubblePauseMs(Array.from({ length: 10 }, () => 'word').join(' '), PAUSE), 800);
  assert.equal(bubblePauseMs(Array.from({ length: 200 }, () => 'word').join(' '), PAUSE), 1600, 'capped');
  assert.deepEqual(bubbleDelays(['ok', Array.from({ length: 10 }, () => 'word').join(' ')], PAUSE), [700, 1500], 'delays add up from the first bubble');
  // Three bubbles never hold the last back by more than two capped pauses.
  const long = Array.from({ length: 300 }, () => 'word').join(' ');
  assert.ok(bubbleDelays([long, long], PAUSE).at(-1)! <= 2 * PAUSE.maxMs);
});

test('only bubbles that just arrived wait; history and already seen rows show at once', () => {
  const rows = [row('r1', 300), row('b2', 301, { replyOf: 'r1', text: 'two words' }), row('b3', 302, { replyOf: 'r1', text: 'three more words' })];
  const marks = markBubbles(rows);
  assert.deepEqual(planBubbleReveals(rows, marks, new Set(['r1']), PAUSE), [{ id: 'b2', delayMs: 700 }, { id: 'b3', delayMs: 1400 }]);
  assert.deepEqual(planBubbleReveals(rows, marks, new Set(['r1', 'b2', 'b3']), PAUSE), []);
});

test('the pacing hook holds later bubbles back, one at a time, and never paces history', async (t) => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { useBubblePacing } = platformModule<typeof import('../components/reed/thread/use-bubble-pacing')>('components/reed/thread/use-bubble-pacing.ts', {
    '@/design/motion': { reedMotion: { reply: { bubblePause: PAUSE } } },
  });
  const message = (id: string, createdAt: number, extra: Partial<ReedMessage> = {}): ReedMessage => ({ id, serverId: id, role: 'assistant', source: 'typed', status: 'sent', createdAt, text: 'a few words here', ...extra });
  let input = { messages: [message('old', 10), message('oldB', 11, { replyOf: 'old', continuesReply: true })], ready: false };
  let output!: { visible: ReedMessage[]; holding: boolean };
  function Paced() { output = useBubblePacing(input.messages, input.ready); return null; }
  const root = createRoot(document.getElementById('root')!);
  const render = async () => act(async () => root.render(createElement(Paced)));
  const ids = () => output.visible.map(item => item.id);

  await render();
  input = { ...input, ready: true };
  await render();
  assert.deepEqual(ids(), ['old', 'oldB'], 'bubbles in the first page are history');
  assert.equal(output.holding, false);

  const pending = message('r1', 100, { status: 'pending', text: '' });
  input = { ...input, messages: [...input.messages, pending] };
  await render();
  const sent = { ...pending, status: 'sent' as const, createdAt: 200, text: 'Squat is moving.', replyContinued: true };
  input = { ...input, messages: [...input.messages.slice(0, 2), sent, message('b2', 201, { replyOf: 'r1', continuesReply: true, replyContinued: true }), message('b3', 202, { replyOf: 'r1', continuesReply: true })] };
  await render();
  assert.deepEqual(ids(), ['old', 'oldB', 'r1'], 'the first bubble shows at once');
  assert.equal(output.holding, true, 'Reed is still writing');
  await act(async () => t.mock.timers.tick(700));
  assert.deepEqual(ids(), ['old', 'oldB', 'r1', 'b2']);
  await act(async () => t.mock.timers.tick(700));
  assert.deepEqual(ids(), ['old', 'oldB', 'r1', 'b2', 'b3']);
  assert.equal(output.holding, false);
  await act(async () => root.unmount());
});
