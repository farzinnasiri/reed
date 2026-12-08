/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import type { CommitmentDraft } from './commitmentValues';

const modules = import.meta.glob('./**/*.ts');
// Tuesday 8 December 2026, 10:00 in Rome.
const NOW = Date.parse('2026-12-08T09:00:00Z');

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

type T = ReturnType<typeof convexTest>;

async function addViewer(t: T, name: string, timeZone = 'Europe/Rome') {
  const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: `test|${name}`, email: `${name}@example.test`, timeZone, updatedAt: 1 }));
  const viewer = t.withIdentity({ subject: name, issuer: 'test', tokenIdentifier: `test|${name}`, email: `${name}@example.test` });
  return { profileId, viewer };
}

async function fixture(timeZone?: string) {
  const t = convexTest(schema, modules);
  return { t, ...(await addViewer(t, 'viewer', timeZone)) };
}

function draft(overrides: Partial<CommitmentDraft> = {}): CommitmentDraft {
  return {
    title: 'Handstand block',
    finishLine: '8 handstand sessions before the trip',
    dose: '10 minutes of wall holds',
    targetCount: 8,
    startsOn: '2026-12-08',
    endsOn: '2026-12-21',
    woop: { wish: 'Free handstand', obstacle: 'Late work nights', ifThen: 'If I get home after 8, then I do 5 minutes before dinner.' },
    leverUsed: 'deadline',
    ...overrides,
  };
}

async function row(t: T, id: Id<'commitments'>) {
  return await t.run(ctx => ctx.db.get(id));
}

/** A commitment stored as-is, bypassing validation (e.g. one that already ended). */
async function insertRaw(t: T, profileId: Id<'profiles'>, overrides: Record<string, unknown> = {}) {
  return await t.run(ctx => ctx.db.insert('commitments', {
    profileId, title: 'Old block', finishLine: 'Finish it', dose: 'A little', targetCount: 4, completedCount: 0,
    startsOn: '2026-11-20', endsOn: '2026-12-07', reserveSkips: 2, usedSkips: 0, status: 'active', log: [],
    createdAt: 1, updatedAt: 1, ...overrides,
  }));
}

test('create defaults to proposed with two reserve skips and cleaned text', async () => {
  const { t, viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ title: '  Handstand   block ', woop: { wish: '  ', ifThen: 'If tired, then 5 minutes.' } }) });
  expect(await row(t, id)).toMatchObject({ status: 'proposed', title: 'Handstand block', reserveSkips: 2, usedSkips: 0, completedCount: 0, log: [], woop: { ifThen: 'If tired, then 5 minutes.' } });
  expect((await row(t, id))?.woop?.wish).toBeUndefined();
});

test('create rejects bad bounds', async () => {
  const { viewer } = await fixture();
  const bad: Array<[Partial<CommitmentDraft>, RegExp]> = [
    [{ startsOn: '2026-02-30' }, /real dates/],
    [{ startsOn: '2026-12-22', endsOn: '2026-12-21' }, /start before it ends/],
    [{ startsOn: '2026-12-08', endsOn: '2027-03-08' }, /90 days or fewer/],
    [{ startsOn: '2026-12-01', endsOn: '2026-12-07' }, /already passed/],
    [{ startsOn: '2027-06-01', endsOn: '2027-06-10' }, /within the next 90 days/],
    [{ reserveSkips: 6 }, /Reserve skips must be a whole number from 0 to 5/],
    [{ reserveSkips: 1.5 }, /Reserve skips/],
    [{ targetCount: 0 }, /target must be a whole number/],
    [{ title: '   ' }, /needs a title/],
    [{ dose: '' }, /needs a dose/],
  ];
  for (const [overrides, message] of bad) {
    await expect(viewer.mutation(api.commitments.createCommitment, { draft: draft(overrides) })).rejects.toThrow(message);
  }
  // Exactly 90 days is allowed.
  await expect(viewer.mutation(api.commitments.createCommitment, { draft: draft({ startsOn: '2026-12-08', endsOn: '2027-03-07' }) })).resolves.toBeDefined();
});

test('at most two active: create and accept both enforce the cap; proposals are not capped', async () => {
  const { t, viewer } = await fixture();
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active', title: 'Salsa' }) });
  await expect(viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active', title: 'Third' }) })).rejects.toThrow(/Two commitments are already running/);
  const proposed = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ title: 'Third' }) });
  await expect(viewer.mutation(api.commitments.acceptCommitment, { commitmentId: proposed })).rejects.toThrow(/Two commitments are already running/);
  expect((await row(t, proposed))?.status).toBe('proposed');
});

test('an ended active commitment does not hold a slot: creating resolves it first', async () => {
  const { t, viewer, profileId } = await fixture();
  const ended = await insertRaw(t, profileId, { completedCount: 2 });
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active', title: 'Salsa' }) });
  expect(await row(t, ended)).toMatchObject({ status: 'partly', resolvedBy: 'auto', resolvedAt: NOW });
});

test('proposed → active on accept; accepting twice is a no-op; a closed one cannot be accepted', async () => {
  const { t, viewer, profileId } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft() });
  await viewer.mutation(api.commitments.acceptCommitment, { commitmentId: id });
  await viewer.mutation(api.commitments.acceptCommitment, { commitmentId: id });
  expect((await row(t, id))?.status).toBe('active');
  const released = await insertRaw(t, profileId, { status: 'released', endsOn: '2026-12-30' });
  await expect(viewer.mutation(api.commitments.acceptCommitment, { commitmentId: released })).rejects.toThrow(/already closed/);
  const stale = await insertRaw(t, profileId, { status: 'proposed' });
  await expect(viewer.mutation(api.commitments.acceptCommitment, { commitmentId: stale })).rejects.toThrow(/already passed/);
});

test('recordProgress counts the dose, logs the local day, and completes on target only when asked', async () => {
  const { t, viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active', targetCount: 3 }) });
  expect(await viewer.mutation(api.commitments.recordProgress, { commitmentId: id, note: ' felt solid ' })).toEqual({ completedCount: 1, status: 'active' });
  expect(await viewer.mutation(api.commitments.recordProgress, { commitmentId: id, delta: 2 })).toEqual({ completedCount: 3, status: 'active' });
  expect((await row(t, id))?.log).toEqual([{ on: '2026-12-08', kind: 'progress', count: 1, note: 'felt solid' }, { on: '2026-12-08', kind: 'progress', count: 2 }]);
  await expect(viewer.mutation(api.commitments.recordProgress, { commitmentId: id, delta: 0 })).rejects.toThrow(/Progress must be a whole number/);
  await expect(viewer.mutation(api.commitments.recordProgress, { commitmentId: id, delta: 21 })).rejects.toThrow(/Progress/);
  expect(await viewer.mutation(api.commitments.recordProgress, { commitmentId: id, completeIfTargetMet: true })).toEqual({ completedCount: 4, status: 'completed' });
  expect(await row(t, id)).toMatchObject({ status: 'completed', resolvedBy: 'person', resolvedAt: NOW, resolutionSummary: 'Finished "Handstand block": 4 of 3.' });
  await expect(viewer.mutation(api.commitments.recordProgress, { commitmentId: id })).rejects.toThrow(/not running/);
});

test('progress on a proposal is refused', async () => {
  const { viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft() });
  await expect(viewer.mutation(api.commitments.recordProgress, { commitmentId: id })).rejects.toThrow(/not running/);
});

test('reserve skips stop at the agreed number', async () => {
  const { t, viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active', reserveSkips: 1 }) });
  expect(await viewer.mutation(api.commitments.useReserveSkip, { commitmentId: id, note: 'travel day' })).toEqual({ usedSkips: 1, skipsLeft: 0 });
  await expect(viewer.mutation(api.commitments.useReserveSkip, { commitmentId: id })).rejects.toThrow(/No reserve skips left/);
  expect((await row(t, id))?.log).toEqual([{ on: '2026-12-08', kind: 'skip', count: 1, note: 'travel day' }]);
});

test('release is blame-free from proposed or active, and idempotent', async () => {
  const { t, viewer } = await fixture();
  const active = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await viewer.mutation(api.commitments.releaseCommitment, { commitmentId: active });
  await viewer.mutation(api.commitments.releaseCommitment, { commitmentId: active });
  expect(await row(t, active)).toMatchObject({ status: 'released', resolvedBy: 'person', resolutionSummary: '"Handstand block" was let go. Nothing owed.' });
  const proposed = await viewer.mutation(api.commitments.createCommitment, { draft: draft() });
  await viewer.mutation(api.commitments.releaseCommitment, { commitmentId: proposed, note: 'Season is over.' });
  expect(await row(t, proposed)).toMatchObject({ status: 'released', resolutionSummary: 'Season is over.' });
  // A release frees a slot.
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
});

test('completeCommitment closes an active one as completed or partly, with a proof', async () => {
  const { viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await viewer.mutation(api.commitments.recordProgress, { commitmentId: id, delta: 5 });
  await viewer.mutation(api.commitments.completeCommitment, { commitmentId: id, outcome: 'partly' });
  const shown = await viewer.query(api.commitments.getById, { commitmentId: id });
  expect(shown).toMatchObject({ status: 'partly', resolutionSummary: '"Handstand block" closed at 5 of 8. That work counts.', proof: { status: 'partly', completedCount: 5, targetCount: 8 }, lastCheckInOn: '2026-12-08' });
  await expect(viewer.mutation(api.commitments.completeCommitment, { commitmentId: id, outcome: 'completed' })).rejects.toThrow(/not running/);
});

test('listMine shows running, proposed and recent resolved commitments; a status filter narrows it', async () => {
  const { t, viewer, profileId } = await fixture();
  const active = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  const proposed = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ title: 'Salsa' }) });
  const done = await insertRaw(t, profileId, { status: 'completed', completedCount: 4, resolvedAt: NOW - 1000, resolutionSummary: 'Finished.' });
  const list = await viewer.query(api.commitments.listMine, {});
  expect(list.map(item => item._id)).toEqual([active, proposed, done]);
  expect(list[2]).toMatchObject({ proof: { headline: '4 of 4. Finish line crossed.' } });
  expect(list[0]?.proof).toBeNull();
  expect((await viewer.query(api.commitments.listMine, { status: 'proposed' })).map(item => item._id)).toEqual([proposed]);
});

test('another person cannot read or change my commitment', async () => {
  const { t, viewer } = await fixture();
  const id = await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  const other = (await addViewer(t, 'other')).viewer;
  expect(await other.query(api.commitments.getById, { commitmentId: id })).toBeNull();
  expect(await other.query(api.commitments.listMine, {})).toEqual([]);
  for (const call of [
    () => other.mutation(api.commitments.recordProgress, { commitmentId: id }),
    () => other.mutation(api.commitments.useReserveSkip, { commitmentId: id }),
    () => other.mutation(api.commitments.releaseCommitment, { commitmentId: id }),
    () => other.mutation(api.commitments.completeCommitment, { commitmentId: id, outcome: 'completed' }),
    () => other.mutation(api.commitments.acceptCommitment, { commitmentId: id }),
  ]) await expect(call()).rejects.toThrow(/That commitment is gone/);
  await expect(t.query(api.commitments.listMine, {})).rejects.toThrow(/Not authenticated/);
  expect((await row(t, id))?.status).toBe('active');
});

test('the resolver closes ended commitments on each owner\'s own calendar', async () => {
  const t = convexTest(schema, modules);
  const rome = await addViewer(t, 'rome', 'Europe/Rome');
  const la = await addViewer(t, 'la', 'America/Los_Angeles');
  // 23:30 UTC on 7 December: already 8 December in Rome, still the 7th in Los Angeles.
  const lateMonday = Date.parse('2026-12-07T23:30:00Z');
  const romeDone = await insertRaw(t, rome.profileId, { completedCount: 3, usedSkips: 1 });
  const romeQuiet = await insertRaw(t, rome.profileId, { title: 'Quiet one' });
  const romeProposal = await insertRaw(t, rome.profileId, { status: 'proposed', title: 'Never started' });
  const romeRunning = await insertRaw(t, rome.profileId, { endsOn: '2026-12-08' });
  const laEnded = await insertRaw(t, la.profileId, { completedCount: 1 });

  expect(await t.mutation(internal.commitments.resolveExpiredCommitments, { now: lateMonday })).toEqual({ resolved: 3 });
  expect(await row(t, romeDone)).toMatchObject({ status: 'completed', resolvedBy: 'auto', resolvedAt: lateMonday, resolutionSummary: 'Finished "Old block": 3 of 4, with 1 reserve skip used as planned.' });
  expect(await row(t, romeQuiet)).toMatchObject({ status: 'released', resolutionSummary: '"Quiet one" ended on 2026-12-07 and was let go. Nothing owed.' });
  expect(await row(t, romeProposal)).toMatchObject({ status: 'released', resolutionSummary: '"Never started" was never started and has been let go.' });
  expect((await row(t, romeRunning))?.status).toBe('active');
  expect((await row(t, laEnded))?.status).toBe('active');

  // The next day's run reaches Los Angeles.
  expect(await t.mutation(internal.commitments.resolveExpiredCommitments, { now: lateMonday + 9 * 60 * 60 * 1000 })).toEqual({ resolved: 1 });
  expect(await row(t, laEnded)).toMatchObject({ status: 'partly', resolutionSummary: '"Old block" closed at 1 of 4. That work counts.' });
  // Nothing left to do: a second run changes nothing.
  expect(await t.mutation(internal.commitments.resolveExpiredCommitments, { now: lateMonday + 9 * 60 * 60 * 1000 })).toEqual({ resolved: 0 });
});

test('deleting the account removes its commitments and leaves others alone', async () => {
  const { t, viewer, profileId } = await fixture();
  await viewer.mutation(api.commitments.createCommitment, { draft: draft({ status: 'active' }) });
  await insertRaw(t, profileId, { status: 'released' });
  const other = await addViewer(t, 'other');
  const kept = await other.viewer.mutation(api.commitments.createCommitment, { draft: draft() });
  await t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  const remaining = await t.run(ctx => ctx.db.query('commitments').take(10));
  expect(remaining.map(item => item._id)).toEqual([kept]);
});
