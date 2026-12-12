import assert from 'node:assert/strict';
import test from 'node:test';
import { homeExpression } from '../components/reed/presence/home-expression';
import type { ReedMessage } from '../components/reed/reed.types';

const chat = { today: false, note: null, reading: false };
const reply: ReedMessage = { id: 'a', createdAt: 2, role: 'assistant', status: 'sent', text: 'Eight laps.', source: 'typed' };
const user: ReedMessage = { ...reply, id: 'u', role: 'user', reaction: '👏', createdAt: 1 };

test('only Reed’s reaction to this turn can give a neutral reply a pleased face', () => {
  assert.equal(homeExpression('resting', chat, [user, reply], false), 'happy');
  assert.equal(homeExpression('resting', chat, [user, reply, { ...reply, reaction: '👏' }], false), 'listening');
  assert.equal(homeExpression('resting', { ...chat, reading: true }, [user, reply], false), 'listening');
});

test('hold a difficult reply after delivery and keep technical delays separate', () => {
  const hard = { ...reply, text: 'That sounds really tough.' };
  for (const state of ['speaking', 'waitingOnYou', 'resting'] as const) {
    assert.equal(homeExpression(state, chat, [user, hard], false), 'concerned');
  }
  assert.equal(homeExpression('thinking', chat, [hard], true), 'focused');
  assert.equal(homeExpression('concerned', chat, [user], false), 'listening');
  assert.equal(homeExpression('resting', { ...chat, today: true, note: { ...reply, text: 'No pain. How did it feel?' } }, [hard], false), 'curious');
});
