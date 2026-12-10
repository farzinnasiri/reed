import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createReplyModeStore, parseReplyMode, REPLY_MODE_KEY } from '../domains/reed/reply-mode';
import { replyStageLabel } from '../domains/reed/reply-flow';

// The composer's Fast/Thinking switch: a device-local choice that falls back to Fast, and the
// stage line that says honestly when a reply is thinking harder.

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
  };
}

test('a saved Thinking choice comes back; anything else is Fast', async () => {
  assert.equal(parseReplyMode('thinking'), 'thinking');
  for (const raw of [null, undefined, '', 'fast', 'THINKING', 'slow', 1]) assert.equal(parseReplyMode(raw), 'fast');

  const storage = memoryStorage({ [REPLY_MODE_KEY]: 'thinking' });
  const store = createReplyModeStore(storage);
  assert.equal(store.snapshot(), 'fast', 'Fast until storage answers');
  await store.hydrate();
  assert.equal(store.snapshot(), 'thinking');
});

test('switching persists and notifies; a later read of storage never overrides the person\'s choice', async () => {
  let release!: (value: string | null) => void;
  const storage = { values: new Map<string, string>(), getItem: () => new Promise<string | null>(resolve => { release = resolve; }), setItem: async (key: string, value: string) => { storage.values.set(key, value); } };
  const store = createReplyModeStore(storage);
  const heard: string[] = [];
  store.subscribe(() => heard.push(store.snapshot()));
  const hydrating = store.hydrate();
  await store.set('thinking');
  assert.equal(storage.values.get(REPLY_MODE_KEY), 'thinking');
  release('fast');
  await hydrating;
  assert.equal(store.snapshot(), 'thinking');
  await store.set('fast');
  assert.deepEqual(heard, ['thinking', 'fast']);
  assert.equal(storage.values.get(REPLY_MODE_KEY), 'fast');
});

test('storage that fails stays on Fast for reads and still switches for the session', async () => {
  const broken = { getItem: async () => { throw new Error('no storage'); }, setItem: async () => { throw new Error('no storage'); } };
  const store = createReplyModeStore(broken);
  await store.hydrate();
  assert.equal(store.snapshot(), 'fast');
  await store.set('thinking');
  assert.equal(store.snapshot(), 'thinking');

  const throwsAtOnce = { getItem: () => { throw new Error('sync'); }, setItem: () => { throw new Error('sync'); } };
  const other = createReplyModeStore(throwsAtOnce as never);
  await other.hydrate();
  assert.equal(other.snapshot(), 'fast');
  await other.set('thinking');
  assert.equal(other.snapshot(), 'thinking');
});

test('the stage line says when a reply is thinking it through', () => {
  assert.equal(replyStageLabel('reading'), 'Thinking');
  assert.equal(replyStageLabel('reading', null, true), 'Thinking it through');
  assert.equal(replyStageLabel('looking', '', true), 'Thinking it through');
  assert.equal(replyStageLabel('looking', 'Looking at your squat', true), 'Looking at your squat', 'a running tool still names itself');
  assert.equal(replyStageLabel('writing', null, true), 'Writing');
  assert.equal(replyStageLabel('received', null, true), 'Reading');
});

test('the composer offers the switch in the open editor, and every send carries the mode', () => {
  const composer = readFileSync('components/reed/reed-composer.tsx', 'utf8');
  assert.match(composer, /\{expanded \? <ReplyModeToggle \/> : null\}/);
  assert.match(composer, /accessibilityRole="switch"[\s\S]*accessibilityLabel="Thinking mode"[\s\S]*hapticValue=\{thinking\}/);
  const conversation = readFileSync('components/reed/use-reed-conversation.ts', 'utf8');
  assert.match(conversation, /replyMode: replyModeStore\.snapshot\(\)/);
  assert.match(conversation, /replyMode: attempt\.replyMode/);
});
