import assert from 'node:assert/strict';
import test from 'node:test';
import { isThinkingPrelude } from '../domains/reed/message-semantics';

test('a reply completed after twenty seconds is a reply, not a hidden thinking prelude', () => {
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'sent', createdAt: 1000, completedAt: 21000 }), false);
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'sent', createdAt: 1000, completedAt: 1000 }), true);
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'pending', createdAt: 1000 }), false);
});

test('a reply that moved to where it ended, its holding line and its later bubbles all show', () => {
  // Replies move to createdAt === completedAt when sent; they always carry the attempt they ran as.
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'sent', createdAt: 21000, completedAt: 21000, attempt: 1 }), false);
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'sent', createdAt: 9000, completedAt: 9000, replyOf: 'reply-id' }), false);
  assert.equal(isThinkingPrelude({ role: 'assistant', source: 'system', status: 'sent', createdAt: 21001, completedAt: 21001, replyOf: 'reply-id' }), false);
});
