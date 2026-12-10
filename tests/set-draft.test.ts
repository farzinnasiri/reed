import assert from 'node:assert/strict';
import test from 'node:test';
import { draftSetMetrics, parseDecimal, parseSetDraft } from '../domains/workout/set-draft';
import { summarizeSets } from '../domains/workout/set-summary';

test('a typed decimal may use a comma', () => {
  assert.equal(parseDecimal('5,2'), 5.2);
  assert.equal(parseDecimal(' 5.2 '), 5.2);
  assert.equal(parseDecimal(''), null);
  assert.equal(parseDecimal('abc'), null);
});

test('a set survives being turned into text and back', () => {
  const load = { load: 62.5, reps: 8, rpe: 8.5 };
  assert.deepEqual(parseSetDraft('standard_load', draftSetMetrics('standard_load', load)), load);
  const tennis = { duration: 5430, rpe: 7 };
  const draft = draftSetMetrics('cardio_manual_duration_rpe', tennis);
  assert.equal(draft['duration:minutes'], '90');
  assert.equal(draft['duration:seconds'], '30');
  assert.deepEqual(parseSetDraft('cardio_manual_duration_rpe', draft), tennis);
});

test('typed values are brought back into range', () => {
  assert.deepEqual(parseSetDraft('standard_load', { load: '62,5', reps: '', rpe: '40' }), { load: 62.5, reps: 0, rpe: 10 });
});

test('sets read as one line without effort', () => {
  const set = (load: number, rpe: number) => ({ metrics: { load, reps: 8, rpe }, recipeKey: 'standard_load' as const });
  assert.equal(summarizeSets([set(62.5, 7), set(62.5, 9), set(60, 9)]), '62.5 kg × 8 (2 sets), 60 kg × 8');
});
