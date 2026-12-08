import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  buildProofSummary,
  canUseReserveSkip,
  daysBetween,
  evaluateCommitmentResolution,
  evaluateProposalExpiry,
  formatCommitmentsForPrompt,
  isIsoDay,
  MAX_ACTIVE_COMMITMENTS,
  MAX_COMMITMENT_DAYS,
  MAX_RESERVE_SKIPS,
  summarizeResolution,
  targetMet,
  type CommitmentRecord,
} from '../reed-engine/commitments';

const TODAY = '2026-12-08';
const GUILT = /fail|miss|behind|streak|should have|catch up|only /i;

function commitment(overrides: Partial<CommitmentRecord> = {}): CommitmentRecord {
  return {
    title: 'Handstand block',
    finishLine: '8 handstand sessions before the trip',
    dose: '10 minutes of wall holds',
    targetCount: 8,
    completedCount: 0,
    startsOn: '2026-11-20',
    endsOn: '2026-12-07',
    reserveSkips: 2,
    usedSkips: 0,
    status: 'active',
    ...overrides,
  };
}

test('bounds are the agreed ones', () => {
  assert.equal(MAX_ACTIVE_COMMITMENTS, 2);
  assert.equal(MAX_RESERVE_SKIPS, 5);
  assert.equal(MAX_COMMITMENT_DAYS, 90);
});

test('day helpers reject impossible dates and count whole days', () => {
  assert.equal(isIsoDay('2026-02-29'), false);
  assert.equal(isIsoDay('2028-02-29'), true);
  assert.equal(isIsoDay('2026-1-01'), false);
  assert.equal(daysBetween('2026-12-01', '2026-12-08'), 7);
  assert.equal(daysBetween('2026-12-08', '2026-12-01'), -7);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  // Across a DST change: still whole days.
  assert.equal(daysBetween('2026-03-01', '2026-04-01'), 31);
});

test('nothing resolves on or before the end date, or when not active', () => {
  assert.equal(evaluateCommitmentResolution(commitment({ endsOn: TODAY }), TODAY), null);
  assert.equal(evaluateCommitmentResolution(commitment({ endsOn: '2026-12-20' }), TODAY), null);
  for (const status of ['proposed', 'completed', 'partly', 'released'] as const) {
    assert.equal(evaluateCommitmentResolution(commitment({ status, completedCount: 8 }), TODAY), null);
  }
});

test('with a target: met is completed, some is partly, none is released', () => {
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 8 }), TODAY)?.status, 'completed');
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 10 }), TODAY)?.status, 'completed');
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 3 }), TODAY)?.status, 'partly');
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 0 }), TODAY)?.status, 'released');
});

test('reserve skips count toward the target once real work exists', () => {
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 6, usedSkips: 2 }), TODAY)?.status, 'completed');
  assert.equal(evaluateCommitmentResolution(commitment({ completedCount: 5, usedSkips: 2 }), TODAY)?.status, 'partly');
  assert.equal(targetMet(commitment({ completedCount: 0, usedSkips: 8 })), false);
  assert.equal(evaluateCommitmentResolution(commitment({ targetCount: 2, completedCount: 0, usedSkips: 2 }), TODAY)?.status, 'released');
});

test('without a target: anything done is completed, nothing is released', () => {
  assert.equal(evaluateCommitmentResolution(commitment({ targetCount: undefined, completedCount: 1 }), TODAY)?.status, 'completed');
  assert.equal(evaluateCommitmentResolution(commitment({ targetCount: undefined, completedCount: 0 }), TODAY)?.status, 'released');
});

test('summaries are calm and carry no guilt', () => {
  const cases = [
    commitment({ completedCount: 8 }),
    commitment({ completedCount: 6, usedSkips: 2 }),
    commitment({ completedCount: 3 }),
    commitment({ completedCount: 0 }),
    commitment({ targetCount: undefined, completedCount: 4 }),
  ];
  for (const item of cases) {
    const result = evaluateCommitmentResolution(item, TODAY)!;
    assert.doesNotMatch(result.summary, GUILT, result.summary);
    assert.ok(result.summary.length < 200);
  }
  assert.match(evaluateCommitmentResolution(commitment({ completedCount: 3 }), TODAY)!.summary, /3 of 8\. That work counts\./);
  assert.match(evaluateCommitmentResolution(commitment({ completedCount: 0 }), TODAY)!.summary, /let go\. Nothing owed\./);
  assert.match(summarizeResolution(commitment(), 'released', 'person'), /^"Handstand block" was let go/);
});

test('a proposal nobody accepted is released after its end date', () => {
  assert.equal(evaluateProposalExpiry(commitment({ status: 'proposed' }), TODAY)?.status, 'released');
  assert.equal(evaluateProposalExpiry(commitment({ status: 'proposed', endsOn: TODAY }), TODAY), null);
  assert.equal(evaluateProposalExpiry(commitment({ status: 'active' }), TODAY), null);
});

test('reserve skips are available only while active and unspent', () => {
  assert.equal(canUseReserveSkip(commitment({ usedSkips: 1 })), true);
  assert.equal(canUseReserveSkip(commitment({ usedSkips: 2 })), false);
  assert.equal(canUseReserveSkip(commitment({ reserveSkips: 0 })), false);
  assert.equal(canUseReserveSkip(commitment({ status: 'proposed' })), false);
  assert.equal(canUseReserveSkip(commitment({ status: 'completed' })), false);
});

test('the proof card exists only for finished or partly finished work', () => {
  for (const status of ['proposed', 'active', 'released'] as const) assert.equal(buildProofSummary(commitment({ status })), null);
  const done = buildProofSummary(commitment({ status: 'completed', completedCount: 7, usedSkips: 1 }))!;
  assert.deepEqual(
    { status: done.status, completedCount: done.completedCount, targetCount: done.targetCount, usedSkips: done.usedSkips, reserveSkips: done.reserveSkips, startsOn: done.startsOn, endsOn: done.endsOn },
    { status: 'completed', completedCount: 7, targetCount: 8, usedSkips: 1, reserveSkips: 2, startsOn: '2026-11-20', endsOn: '2026-12-07' },
  );
  assert.equal(done.headline, '7 of 8. Finish line crossed.');
  assert.match(done.note, /1 reserve skip used, which is what they are for/);
  const partly = buildProofSummary(commitment({ status: 'partly', completedCount: 3 }))!;
  assert.equal(partly.headline, '3 of 8 in 18 days.');
  assert.doesNotMatch(`${partly.headline} ${partly.note}`, GUILT);
  const open = buildProofSummary(commitment({ status: 'completed', targetCount: undefined, completedCount: 1 }))!;
  assert.equal(open.targetCount, null);
  assert.equal(open.headline, '1 session. Done.');
});

test('the prompt block shows running commitments with progress, skips left, end and the if-then plan', () => {
  const text = formatCommitmentsForPrompt([
    commitment({ endsOn: '2026-12-20', completedCount: 3, usedSkips: 1, leverUsed: 'deadline', woop: { obstacle: 'late work nights', ifThen: 'If I get home after 8, then I do 5 minutes before dinner.' } }),
    commitment({ title: 'Salsa twice a week', status: 'proposed', targetCount: undefined, startsOn: '2027-01-01', endsOn: '2027-01-31' }),
  ], TODAY);
  assert.match(text, /Active: Handstand block\. .*Progress 3 of 8; 1 reserve skip left; ends 2026-12-20 \(12 days left\); lever: deadline\./);
  assert.match(text, /If-then: If I get home after 8/);
  assert.match(text, /Obstacle they named: late work nights/);
  assert.match(text, /Proposed, not accepted yet: Salsa twice a week/);
});

test('an active commitment past its end shows as wrapping up; one ending today says so', () => {
  assert.match(formatCommitmentsForPrompt([commitment()], TODAY), /ended 2026-12-07, wrapping up/);
  assert.match(formatCommitmentsForPrompt([commitment({ endsOn: TODAY })], TODAY), /ends today/);
});

test('recently resolved commitments appear for two weeks, with a blame-free reminder for released ones', () => {
  const resolvedAt = (day: string) => Date.parse(`${day}T09:00:00Z`);
  const text = formatCommitmentsForPrompt([
    commitment({ status: 'released', resolutionSummary: '"Handstand block" ended on 2026-12-07 and was let go. Nothing owed.', resolvedAt: resolvedAt('2026-12-08'), leverUsed: 'accountability' }),
    commitment({ title: 'Old block', status: 'completed', resolutionSummary: 'Finished "Old block".', resolvedAt: resolvedAt('2026-11-01') }),
  ], TODAY);
  assert.match(text, /Resolved released \(lever: accountability\): "Handstand block" ended/);
  assert.doesNotMatch(text, /Old block/);
  assert.match(text, /at most one calm line, no bookkeeping/);
  assert.equal(formatCommitmentsForPrompt([], TODAY), '');
  assert.equal(formatCommitmentsForPrompt([commitment({ title: 'Old block', status: 'completed', resolvedAt: resolvedAt('2026-10-01') })], TODAY), '');
});
