import assert from 'node:assert/strict';
import test from 'node:test';
import { canStartHomeDraft } from '../components/reed/home-draft';
import { sessionFigures } from '../components/reed/widgets/session-figures';

test('a shortcut can only start a recovered, empty draft with no photo, quote or reference', () => {
  const ready = { loaded: true, status: 'idle' as const };
  assert.equal(canStartHomeDraft('', 0, false, ready), true);
  assert.equal(canStartHomeDraft('\n', 0, false, ready), false);
  assert.equal(canStartHomeDraft('', 1, false, ready), false);
  assert.equal(canStartHomeDraft('', 0, true, ready), false);
  assert.equal(canStartHomeDraft('', 0, false, { ...ready, loaded: false }), false);
  assert.equal(canStartHomeDraft('', 0, false, { ...ready, storageError: 'retry' }), false);
  for (const status of ['listening', 'transcribing', 'failed'] as const) {
    assert.equal(canStartHomeDraft('', 0, false, { ...ready, status }), false);
  }
});

test('session cards use actual work, excluding warm-up laps and empty lifting statistics', () => {
  const ride = { countUnit: 'laps', sets: [
    { warmup: true, metrics: { laps: 2 } }, { warmup: false, metrics: { laps: 8 } },
  ] };
  assert.deepEqual(sessionFigures([ride], 1, 0, 0), [{ label: 'laps', value: 8 }]);
  assert.deepEqual(sessionFigures([ride, { ...ride, countUnit: 'runs' }], 3, 0, 0), [{ label: 'sets', value: 3 }]);
  assert.deepEqual(sessionFigures([], 3, 24, 0), [{ label: 'sets', value: 3 }, { label: 'reps', value: 24 }]);
});
