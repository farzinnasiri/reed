import assert from 'node:assert/strict';
import test from 'node:test';
import { createPanelHandoff } from '../components/workout/panel-handoff';
import { closeLiveOverlay, liveOverlayForView, type LiveOverlay } from '../components/workout/live-session-overlay';
import { insertedExerciseIds, isArmed, pressDelete } from '../components/workout/timeline-state';

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    timers: {
      set: (run: () => void) => { next += 1; pending.set(next, run); return next; },
      clear: (handle: unknown) => { pending.delete(handle as number); },
    },
    flush() { const runs = [...pending.values()]; pending.clear(); runs.forEach(run => run()); },
    get size() { return pending.size; },
  };
}

test('a panel choice runs once the panel has closed, and only the latest choice runs', () => {
  const clock = fakeTimers();
  const handoff = createPanelHandoff(550, clock.timers);
  const ran: string[] = [];
  handoff.after(() => ran.push('notes'));
  handoff.after(() => ran.push('finish'));
  assert.equal(clock.size, 1);
  assert.equal(handoff.isPending, true);
  clock.flush();
  assert.deepEqual(ran, ['finish']);
  assert.equal(handoff.isPending, false);
});

test('reopening the panel, or leaving the session, drops a choice that has not run yet', () => {
  const clock = fakeTimers();
  const handoff = createPanelHandoff(550, clock.timers);
  const ran: string[] = [];
  handoff.after(() => ran.push('duration editor'));
  // The panel opened again before it settled closed: the duration editor must not open over it.
  handoff.cancel();
  clock.flush();
  assert.deepEqual(ran, []);
  assert.equal(handoff.isPending, false);
});

test('one sheet at a time: a late close from a replaced sheet leaves the new one open', () => {
  let overlay: LiveOverlay<string> = { kind: 'notes' };
  overlay = { kind: 'finish' };
  overlay = closeLiveOverlay(overlay, 'notes');
  assert.deepEqual(overlay, { kind: 'finish' });
  overlay = closeLiveOverlay(overlay, 'finish');
  assert.equal(overlay, null);
});

test('leaving the active session closes its sheets, so Resume never reopens a stale Finish sheet', () => {
  const finish: LiveOverlay = { kind: 'finish' };
  const add: LiveOverlay = { kind: 'add' };
  const timing: LiveOverlay<{ part: string }> = { kind: 'timing', edit: { part: 'duration' } };
  assert.equal(liveOverlayForView('active', finish), finish);
  assert.equal(liveOverlayForView('active', timing), timing);
  assert.equal(liveOverlayForView('history', finish), null);
  assert.equal(liveOverlayForView('past-session', timing), null);
  // A draft has only the add-exercise sheet.
  assert.equal(liveOverlayForView('draft', add), add);
  assert.equal(liveOverlayForView('draft', finish), null);
  assert.equal(liveOverlayForView('history', null), null);
});

test('rows already on the timeline when it opens do not animate in; later additions do', () => {
  assert.deepEqual(insertedExerciseIds(null, ['a', 'b']), []);
  assert.deepEqual(insertedExerciseIds(['a', 'b'], ['a', 'b', 'c']), ['c']);
  assert.deepEqual(insertedExerciseIds(['a', 'b'], ['b', 'a']), []);
  assert.deepEqual(insertedExerciseIds(['a'], []), []);
});

test('only one timeline delete is armed at a time, across exercises and sets', () => {
  let armed = pressDelete(null, { kind: 'set', id: 's1' });
  assert.deepEqual(armed, { armed: { kind: 'set', id: 's1' }, confirm: false });
  // Arming the exercise's trash disarms the set's.
  armed = pressDelete(armed.armed, { kind: 'exercise', id: 'e1' });
  assert.equal(isArmed(armed.armed, 'set', 's1'), false);
  assert.equal(isArmed(armed.armed, 'exercise', 'e1'), true);
  // An exercise and a set never confirm each other, even with the same id.
  armed = pressDelete(armed.armed, { kind: 'set', id: 'e1' });
  assert.equal(armed.confirm, false);
  // The second tap on the same control confirms and disarms.
  armed = pressDelete(armed.armed, { kind: 'set', id: 'e1' });
  assert.deepEqual(armed, { armed: null, confirm: true });
});
