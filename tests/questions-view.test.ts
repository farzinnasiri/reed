import assert from 'node:assert/strict';
import test from 'node:test';
import { experimentLine, sureLabel, testLine } from '../domains/reed/questions-view';

// The Map's words for what Reed is figuring out: plain, never a diagnosis.

test('how sure Reed is reads as plain words', () => {
  assert.deepEqual((['guessing', 'fairly_sure', 'confident'] as const).map(sureLabel), ['A guess', 'Likely', 'Very likely']);
});

test('the check reads on after its label, keeping capitals that matter', () => {
  assert.equal(testLine('Heel-elevated squats for a week'), 'To check: heel-elevated squats for a week.');
  assert.equal(testLine('ACL test with a physio.'), 'To check: ACL test with a physio.');
});

test('an experiment line says where it stands: waiting on them, running, or done and waiting for Reed to ask', () => {
  const base = { title: 'Ankle mobility block', endsOn: '2026-12-21' };
  assert.equal(experimentLine({ ...base, status: 'proposed', progress: 'not started' }), 'Testing it with "Ankle mobility block", once you start it.');
  assert.equal(experimentLine({ ...base, status: 'active', progress: '6 of 14' }), 'Testing it now: "Ankle mobility block", 6 of 14, until 21 Dec.');
  assert.equal(experimentLine({ ...base, status: 'ended', progress: '"Ankle mobility block" closed at 11 of 14. That work counts.' }), 'Tested. "Ankle mobility block" closed at 11 of 14. That work counts. Reed will ask you how it went.');
});
