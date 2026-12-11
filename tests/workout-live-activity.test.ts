import assert from 'node:assert/strict';
import test from 'node:test';
import type { LiveWorkoutView } from '../domains/workout/live-workout';
import { getLiveCardioElapsedSeconds } from '../domains/workout/liveCardio';
import {
  savedWorkoutActivityProps,
  workoutActivityProps,
  workoutActivityStaleDate,
} from '../lib/live-activity/workout-activity';

const NOW = 1_800_000_000_000;
const theme = { accent: '#3d66f2', accentInk: '#aec2ff', faces: 'file:///group/faces-v1', now: NOW };

function workout(overrides: Partial<{ activeCard: object; restRuntime: object | null }>) {
  return {
    session: { startedAt: NOW - 20 * 60_000 },
    timeline: [
      { sessionExerciseId: 'bench', setCount: 2 },
      { sessionExerciseId: 'row', setCount: 0 },
    ],
    activeCard: { capture: null, liveCardio: null, rest: null },
    restRuntime: null,
    ...overrides,
  } as unknown as LiveWorkoutView;
}

const rest = (fields: object) => ({
  sessionExerciseId: 'bench',
  exerciseName: 'Bench press',
  nextSetNumber: 3,
  previousSetSummary: '8 × 42.5 kg',
  durationSeconds: 90,
  ...fields,
});

test('no live session means no activity', () => {
  assert.equal(workoutActivityProps(null, theme), null);
});

test('a running rest drains the ring to the same deadline as the rest alert', () => {
  const startedAt = NOW - 6_000;
  const props = workoutActivityProps(workout({ restRuntime: rest({ isRunning: true, startedAt, remainingSeconds: 90 }) }), theme)!;
  assert.equal(props.phase, 'rest');
  assert.equal(props.face, 'setComplete');
  assert.equal(props.detail, 'Rest · 8 × 42.5 kg');
  assert.equal(props.restUntil, startedAt + 90_000);
  assert.equal(props.restFrom, startedAt);
  assert.equal(props.setNext, 3);
  assert.equal(props.setsDone, 2);
  assert.equal(props.sessionSets, 2);
  // The extension redraws "Rest complete" at the deadline without the app.
  assert.equal(workoutActivityStaleDate(props)?.getTime(), startedAt + 90_000);
});

test('a rest that was extended keeps its ring proportional to the new length', () => {
  // +15s on a 90s rest: the session stores 105s from a later restart point.
  const startedAt = NOW - 10_000;
  const props = workoutActivityProps(workout({ restRuntime: rest({ isRunning: true, startedAt, remainingSeconds: 80, durationSeconds: 105 }) }), theme)!;
  assert.equal(props.restUntil! - props.restFrom!, 105_000);
  assert.equal(props.restUntil, startedAt + 80_000);
});

test('a rest that has run out reads as the next set, in the alert\'s words', () => {
  const props = workoutActivityProps(workout({ restRuntime: rest({ isRunning: true, startedAt: NOW - 120_000, remainingSeconds: 90 }) }), theme)!;
  assert.equal(props.phase, 'restOver');
  assert.equal(props.face, 'ready');
  assert.equal(props.detail, 'Rest complete · 8 × 42.5 kg');
  assert.equal(workoutActivityStaleDate(props), undefined);
});

test('a paused rest holds its remaining time and has no deadline', () => {
  const props = workoutActivityProps(workout({ restRuntime: rest({ isRunning: false, startedAt: null, remainingSeconds: 52 }) }), theme)!;
  assert.equal(props.phase, 'restPaused');
  assert.equal(props.restLeftSeconds, 52);
  assert.equal(props.restTotalSeconds, 90);
  assert.equal(props.restUntil, null);
  assert.equal(workoutActivityStaleDate(props), undefined);
});

test('rest outranks the exercise that is open, because it is the only clock with a deadline', () => {
  const props = workoutActivityProps(workout({
    restRuntime: rest({ isRunning: true, startedAt: NOW, remainingSeconds: 60 }),
    activeCard: { capture: { exerciseName: 'Row', currentSetNumber: 1, previousSetSummary: null, sessionExerciseId: 'row' }, liveCardio: null, rest: null },
  }), theme)!;
  assert.equal(props.phase, 'rest');
  assert.equal(props.exercise, 'Bench press');
});

test('a running run counts up from the same origin as the cardio card', () => {
  const card = { exerciseName: 'Treadmill run', isRunning: true, lastResumedAt: NOW - 120_000, elapsedSeconds: 600,
    trackedFields: [{ key: 'distance', unit: 'km', defaultValue: 0 }], trackedMetrics: { distance: 3.2 } };
  const props = workoutActivityProps(workout({ activeCard: { capture: null, liveCardio: card, rest: null } }), theme)!;
  assert.equal(props.phase, 'run');
  assert.equal(props.face, 'focused');
  assert.equal(props.detail, '3.20 km');
  const later = NOW + 30_000;
  assert.equal(Math.floor((later - props.runFrom!) / 1000), getLiveCardioElapsedSeconds(card, later));
});

test('a paused run shows its held time and what was entered', () => {
  const card = { exerciseName: 'Stairs', isRunning: false, lastResumedAt: null, elapsedSeconds: 842,
    trackedFields: [{ key: 'floors', unit: 'floors', defaultValue: 0 }], trackedMetrics: { floors: 12 } };
  const props = workoutActivityProps(workout({ activeCard: { capture: null, liveCardio: card, rest: null } }), theme)!;
  assert.equal(props.phase, 'runPaused');
  assert.equal(props.runSeconds, 842);
  assert.equal(props.detail, 'Paused · 12 floors');
});

test('an open exercise shows the set to do next', () => {
  const props = workoutActivityProps(workout({
    activeCard: { capture: { exerciseName: 'Bench press', currentSetNumber: 3, previousSetSummary: '8 × 42.5 kg', sessionExerciseId: 'bench' }, liveCardio: null, rest: null },
  }), theme)!;
  assert.deepEqual([props.phase, props.face, props.setNext, props.setsDone, props.detail], ['set', 'ready', 3, 2, 'Last · 8 × 42.5 kg']);
});

test('finishing ends on Reed\'s face for the session and its length', () => {
  const live = workoutActivityProps(workout({}), theme)!;
  assert.equal(live.phase, 'open');
  const saved = savedWorkoutActivityProps(live, { minutes: 52, record: false });
  assert.deepEqual([saved.phase, saved.face, saved.exercise, saved.detail], ['saved', 'happy', 'Workout saved', '52 min · 2 sets']);
  assert.equal(savedWorkoutActivityProps(live, { minutes: 52, record: true }).face, 'proud');
});
