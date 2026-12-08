import assert from 'node:assert/strict';
import test from 'node:test';
import { selectNearestGoal } from '../convex/homePulse';

type Goal = Parameters<typeof selectNearestGoal>[0][number];
const goal = (key: string, current: number, total: number, patch: Partial<Goal> = {}): Goal => ({
  key, kind: 'commitment', title: key, status: 'active', current, goal: total, unit: 'weeks hit', ...patch,
});

test('the pulse ring shows the open goal closest to done', () => {
  assert.deepEqual(selectNearestGoal([goal('weekly', 1, 4), goal('swim', 30, 40, { unit: 'km' })]), { key: 'swim', label: 'swim', current: 30, goal: 40, unit: 'km' });
  assert.equal(selectNearestGoal([goal('zero', 0, 1)]), null);
  assert.equal(selectNearestGoal([]), null);
});

test('reached or ended journey numbers and closed commitments are not on the ring', () => {
  const bench = goal('journey:gym', 92.5, 100, { kind: 'journey', status: 'open', unit: 'kg' });
  assert.equal(selectNearestGoal([bench, goal('done', 4, 4, { status: 'completed' })])?.key, 'journey:gym');
  assert.equal(selectNearestGoal([{ ...bench, status: 'reached' }, { ...bench, key: 'old', status: 'ended' }]), null);
});
