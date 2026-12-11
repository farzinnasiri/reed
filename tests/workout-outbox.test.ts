import assert from 'node:assert/strict';
import test from 'node:test';
import type { Id } from '../convex/_generated/dataModel';
import { WorkoutOutbox, type PendingOp } from '../components/workout/workout-outbox';
import type { ExerciseId, LiveWorkout } from '../domains/workout/live-workout';
import { applyWorkoutOp, type WorkoutOp } from '../domains/workout/live-workout-ops';

const press = { exerciseCatalogId: 'press' as Id<'exerciseCatalog'>, exerciseName: 'Press', imageUrl: null, mainMuscleGroups: ['pecs'], recipeKey: 'standard_load' as const, secondaryMuscleGroups: [] };
const add: WorkoutOp = { name: 'addExercises', args: { clientIds: ['e1'], exerciseCatalogIds: ['press'] }, seeds: [press] };
const log = (clientId: string): WorkoutOp => ({ name: 'logSet', args: { clientId, metrics: { load: 60, reps: 8, rpe: 8 }, sessionExerciseId: 'e1' as ExerciseId, warmup: false } });

/** A backend that can lose its connection, and the phone's storage, which outlives the app. */
function world() {
  const state = { disk: null as string | null, down: false, lost: [] as string[], received: [] as PendingOp[], refuse: '' };
  let release: () => void = () => {};
  const online = () => new Promise<void>(resolve => { release = resolve; });
  let waiting = online();
  let deviceCount = 0;
  let clock = 1_000_000;
  return {
    state,
    reconnect() { state.down = false; release(); waiting = online(); },
    open() {
      deviceCount += 1;
      return new WorkoutOutbox({
        deviceId: `run-${deviceCount}`,
        isRefused: error => error instanceof Error && error.message === 'refused',
        now: () => (clock += 1_000),
        onLost: op => state.lost.push(op.name),
        pause: () => Promise.resolve(),
        send: async pending => {
          if (state.down) await waiting;
          if (pending.op.name === state.refuse) throw new Error('refused');
          state.received.push(pending);
        },
        storage: { read: async () => state.disk, write: async value => { state.disk = value; } },
      });
    },
  };
}

const settle = () => new Promise(resolve => { setTimeout(resolve, 5); });
const setIds = (outbox: WorkoutOutbox) => outbox.getState().workout?.sets.map(set => set.id);

/** The backend's copy once it has applied everything it received. */
function applied(received: PendingOp[]) {
  const synced: Record<string, number> = {};
  let workout: LiveWorkout | null = null;
  for (const { op, sync } of received) {
    workout = applyWorkoutOp(workout, op, sync.at);
    synced[sync.deviceId] = sync.seq;
  }
  return { synced, workout };
}

test('without signal, sets show at once and reach the backend in order when it returns', async () => {
  const w = world();
  const outbox = w.open();
  await outbox.load();
  outbox.receive({ synced: {}, workout: null });
  outbox.setOpen(true);
  w.state.down = true;
  outbox.dispatch(add);
  outbox.dispatch(log('s1'));
  outbox.dispatch(log('s2'));
  await settle();
  assert.deepEqual(setIds(outbox), ['s1', 's2']);
  assert.notEqual(outbox.getState().oldestAt, null);
  assert.equal(w.state.received.length, 0);

  w.reconnect();
  await settle();
  assert.deepEqual(w.state.received.map(({ op }) => op.name), ['addExercises', 'logSet', 'logSet']);
  outbox.receive(applied(w.state.received));
  assert.equal(outbox.getState().oldestAt, null);
  assert.deepEqual(setIds(outbox), ['s1', 's2']);
});

test('what was not sent before Reed closed is there and sent after it reopens', async () => {
  const w = world();
  const first = w.open();
  await first.load();
  w.state.down = true;
  first.setOpen(true);
  first.dispatch(add);
  first.dispatch(log('s1'));
  await settle();

  w.state.received = [];
  w.state.down = false;
  const second = w.open();
  await second.load();
  assert.deepEqual(setIds(second), ['s1']);
  second.setOpen(true);
  second.dispatch(log('s2'));
  await settle();
  assert.deepEqual(w.state.received.map(({ sync }) => `${sync.deviceId}:${sync.seq}`), ['run-1:1', 'run-1:2', 'run-2:1']);
});

test('a change the backend refuses is dropped and reported; the next one still goes', async () => {
  const w = world();
  w.state.refuse = 'updateSessionNotes';
  const outbox = w.open();
  await outbox.load();
  outbox.setOpen(true);
  outbox.dispatch(add);
  outbox.dispatch({ name: 'updateSessionNotes', args: { notes: 'x' } });
  outbox.dispatch(log('s1'));
  await settle();
  assert.deepEqual(w.state.lost, ['updateSessionNotes']);
  assert.deepEqual(w.state.received.map(({ op }) => op.name), ['addExercises', 'logSet']);
  assert.equal(outbox.getState().workout?.session.userNotes, '');
});

test('a change that changes nothing is not sent', async () => {
  const w = world();
  const outbox = w.open();
  await outbox.load();
  outbox.setOpen(true);
  outbox.dispatch(add);
  outbox.dispatch({ name: 'endRest', args: {} });
  await settle();
  assert.deepEqual(w.state.received.map(({ op }) => op.name), ['addExercises']);
});

test('a finished workout leaves the screen before it is saved, and an exercise made offline waits with it', async () => {
  const w = world();
  w.state.down = true;
  const outbox = w.open();
  await outbox.load();
  outbox.setOpen(true);
  outbox.dispatch({ name: 'saveOwnExercise', args: { exerciseId: 'own-1', kind: 'weight', muscle: 'traps', name: 'Zercher Shrug' } });
  outbox.dispatch(add);
  outbox.dispatch(log('s1'));
  outbox.dispatch({ name: 'finishSession', args: {} });
  const state = outbox.getState();
  assert.equal(state.workout, null);
  assert.equal(state.finishing, true);
  assert.deepEqual(state.ownExerciseOps.map(op => op.args.exerciseId), ['own-1']);
});
