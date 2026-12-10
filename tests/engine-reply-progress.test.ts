import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { acceptHoldingLine, HOLDING_LINE_AFTER_MS } from '../reed-engine/agents/holding';
import { splitBubbles } from '../reed-engine/agents/voice';
import { activityLabel } from '../reed-engine/turns/activity';
import { ReplyProgress, renderTheirMessages } from '../reed-engine/turns/reply-progress';
import { noopTracer } from '../reed-engine/tracing/tracer';
import type { TurnPort } from '../reed-engine';

class OneLine extends BaseChatModel {
  seen: BaseMessage[][] = [];
  constructor(private readonly line: string) { super({}); }
  _llmType() { return 'scripted'; }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.seen.push(messages);
    return { generations: [{ text: this.line, message: new AIMessage(this.line) }] };
  }
}

function port(options: { accept?: boolean } = {}) {
  const sent: string[] = [];
  const value: TurnPort = {
    setActivity: async () => undefined,
    takeAdded: async () => [],
    startWriting: async () => [],
    sendHoldingLine: async text => { sent.push(text); return options.accept ?? true; },
    escalate: async () => undefined,
  };
  return { port: value, sent };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('a reply that runs long sends one holding line, written from their message and what Reed is doing', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const model = new OneLine('pulling up your squat sessions, one sec');
    const { port: watched, sent } = port();
    const progress = new ReplyProgress(watched, 'UTC');
    progress.onToolStart('exercise_history', { exercise: 'Back Squat' });
    progress.startHoldingTimer({ message: () => 'How is my squat?', language: 'clean', models: { primary: { model: 'scripted', instance: model } }, tracer: noopTracer() });
    mock.timers.tick(HOLDING_LINE_AFTER_MS - 1);
    assert.equal(model.seen.length, 0);
    mock.timers.tick(1);
    for (let index = 0; index < 5; index += 1) await flush();
    await progress.startWriting();
    await progress.settleHolding();
    assert.deepEqual(sent, ['pulling up your squat sessions, one sec']);
    assert.equal(progress.holdingLine, 'pulling up your squat sessions, one sec');
    const prompt = model.seen[0].map(message => String(message.content)).join('\n');
    assert.match(prompt, /How is my squat\?/);
    assert.match(prompt, /looking at your back squat/);
    assert.match(prompt, /Keep it clean/);
  } finally {
    mock.timers.reset();
  }
});

test('no holding line when thinking ends first, or when the server says it is too late', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const quick = new OneLine('on it');
    const first = port();
    const progress = new ReplyProgress(first.port, 'UTC');
    progress.startHoldingTimer({ message: () => 'Hi', language: 'casual', models: { primary: { model: 'scripted', instance: quick } }, tracer: noopTracer() });
    await progress.startWriting();
    await progress.settleHolding();
    mock.timers.tick(HOLDING_LINE_AFTER_MS * 2);
    assert.equal(quick.seen.length, 0);
    assert.deepEqual(first.sent, []);

    const late = port({ accept: false });
    const refused = new ReplyProgress(late.port, 'UTC');
    refused.startHoldingTimer({ message: () => 'Hi', language: 'casual', models: { primary: { model: 'scripted', instance: new OneLine('on it') } }, tracer: noopTracer() });
    mock.timers.tick(HOLDING_LINE_AFTER_MS);
    for (let index = 0; index < 5; index += 1) await flush();
    await refused.settleHolding();
    assert.equal(late.sent.length, 1);
    assert.equal(refused.holdingLine, null, 'the voice is not told about a line that never went out');
  } finally {
    mock.timers.reset();
  }
});

test('a holding line that asks, rambles or wraps is not sent', () => {
  const runs = 'Looking at your outdoor run';
  assert.equal(acceptHoldingLine('"give me a sec, checking your runs"', runs), 'give me a sec, checking your runs');
  assert.equal(acceptHoldingLine('want me to check your runs?', runs), null);
  assert.equal(acceptHoldingLine('one sec\nchecking', runs), null);
  assert.equal(acceptHoldingLine('x'.repeat(130), runs), null);
  assert.equal(acceptHoldingLine('checking — one sec', runs), 'checking, one sec');
});

test('a holding line never names work that is not running', () => {
  // The live failure: nothing was looking at his setup, so the line was a fiction.
  assert.equal(acceptHoldingLine('Give me a sec, looking at your squat setup now.', null), null);
  assert.equal(acceptHoldingLine('Give me a sec, looking at your squat setup now.', 'Looking at your back squat'), null, 'a setup check is not a look at squat history');
  assert.equal(acceptHoldingLine('pulling up your squat sessions, one sec', 'Thinking it through'), null);
  assert.equal(acceptHoldingLine('pulling up your squat sessions, one sec', 'Looking at your back squat'), 'pulling up your squat sessions, one sec');
  assert.equal(acceptHoldingLine('looking at your photo again, one sec', 'Looking at your photo again'), 'looking at your photo again, one sec');
  assert.equal(acceptHoldingLine('give me a sec to think this one through', null), 'give me a sec to think this one through');
  assert.equal(acceptHoldingLine('one sec, thinking about your knee', 'Thinking it through'), 'one sec, thinking about your knee');
});

test('with nothing running, the holding line is told Reed is only thinking, and a lookup claim is dropped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const model = new OneLine('looking at your squat setup now');
    const { port: watched, sent } = port();
    const progress = new ReplyProgress(watched, 'UTC');
    progress.startHoldingTimer({ message: () => 'Knee hurts at the bottom of my squat', language: 'casual', models: { primary: { model: 'scripted', instance: model } }, tracer: noopTracer() });
    mock.timers.tick(HOLDING_LINE_AFTER_MS);
    for (let index = 0; index < 5; index += 1) await flush();
    await progress.startWriting();
    await progress.settleHolding();
    const prompt = model.seen[0].map(message => String(message.content)).join('\n');
    assert.match(prompt, /thinking it over \(nothing is being looked up\)/);
    assert.match(prompt, /Never name work that is not happening/);
    assert.deepEqual(sent, []);
    assert.equal(progress.holdingLine, null);
  } finally {
    mock.timers.reset();
  }
});

test('labels name what the running tool is doing, and recording tools keep the last label', () => {
  assert.equal(activityLabel('exercise_history', { exercise: 'Romanian Deadlift' }), 'Looking at your romanian deadlift');
  assert.equal(activityLabel('task', { subagent_type: 'analyst' }), 'Digging into your history');
  assert.equal(activityLabel('remember', {}), null);
  assert.equal(activityLabel('show_widget', {}), null);
});

test('bubbles split on a line of dashes, at most three, nothing lost', () => {
  assert.deepEqual(splitBubbles('One.'), ['One.']);
  assert.deepEqual(splitBubbles('One.\n---\nTwo.\n\n---\nThree.'), ['One.', 'Two.', 'Three.']);
  assert.deepEqual(splitBubbles('A\n---\nB\n---\nC\n---\nD'), ['A', 'B', 'C\n\nD']);
  assert.deepEqual(splitBubbles('---\nOnly.\n---'), ['Only.']);
  assert.deepEqual(splitBubbles('Not a break: 5---10 reps.'), ['Not a break: 5---10 reps.']);
});

test('a burst reads as one message with times; one message reads as itself', () => {
  assert.equal(renderTheirMessages([{ content: 'Hi', at: Date.UTC(2026, 0, 1, 9) }], 'UTC'), 'Hi');
  assert.equal(renderTheirMessages([{ content: 'Hi', at: Date.UTC(2026, 0, 1, 9) }, { content: 'Quick one', at: Date.UTC(2026, 0, 1, 9, 1) }], 'UTC'), 'They sent these one after another:\n[09:00] Hi\n[09:01] Quick one');
});

test('a holding line never calls their training his own', () => {
  assert.equal(acceptHoldingLine('let me look over my training', 'Looking through your training'), null);
  assert.equal(acceptHoldingLine('my brain is on it, one sec', null), 'my brain is on it, one sec');
});
