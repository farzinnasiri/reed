import assert from 'node:assert/strict';
import test from 'node:test';
import {
  effectiveWeeklyAllowance,
  evaluateGate,
  isInsideQuietHours,
  newSpeakingBudget,
  recordProactiveOutcome,
  recordProactiveSent,
  recordUserInitiatedReturn,
  SPEAKING_GATE_RULES,
  sweepTrigger,
  type GateInput,
  type SpeakingBudget,
} from '../reed-engine/speaking-gate';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Tuesday 8 December 2026, 10:00 in Rome (09:00 UTC).
const NOW = Date.parse('2026-12-08T09:00:00Z');
const ZONE = 'Europe/Rome';

function input(overrides: Partial<GateInput> = {}): GateInput {
  return {
    now: NOW,
    trigger: 'quiet_week',
    budget: newSpeakingBudget(),
    volume: 'normal',
    timeZone: ZONE,
    activeWorkout: false,
    lastUserMessageAt: null,
    ...overrides,
  };
}

function sentAt(...times: number[]): SpeakingBudget {
  return times.reduce((budget, at) => recordProactiveSent(budget, at), newSpeakingBudget());
}

test('a fresh budget lets a trigger through to the thinker', () => {
  assert.deepEqual(evaluateGate(input()), { allow: true, reason: 'allowed', nextCooldownMs: 48 * HOUR });
});

test('hard blocks name their reason, in triage order', () => {
  assert.equal(evaluateGate(input({ activeWorkout: true })).reason, 'active_workout');
  // 23:30 in Rome.
  assert.equal(evaluateGate(input({ now: Date.parse('2026-12-08T22:30:00Z') })).reason, 'quiet_hours');
  assert.equal(evaluateGate(input({ budget: { ...newSpeakingBudget(), cooldownUntil: NOW + HOUR } })).reason, 'cooldown_active');
  assert.equal(evaluateGate(input({ lastUserMessageAt: NOW - 2 * HOUR })).reason, 'recent_conversation');
  assert.equal(evaluateGate(input({ lastUserMessageAt: NOW - 13 * HOUR })).allow, true);
});

test('cooldown reports how long is left', () => {
  const decision = evaluateGate(input({ budget: { ...newSpeakingBudget(), cooldownUntil: NOW + 5 * HOUR } }));
  assert.deepEqual(decision, { allow: false, reason: 'cooldown_active', nextCooldownMs: 5 * HOUR });
});

test('a workout that just ended is not held back by quiet hours or a recent chat', () => {
  const late = Date.parse('2026-12-08T22:30:00Z');
  assert.equal(evaluateGate(input({ trigger: 'session_ended', now: late, lastUserMessageAt: late - HOUR })).allow, true);
  assert.equal(evaluateGate(input({ trigger: 'session_ended', activeWorkout: true })).reason, 'active_workout');
});

test('the weekly allowance counts messages in a rolling seven days', () => {
  const budget = { ...sentAt(NOW - 6 * DAY, NOW - 3 * DAY), cooldownUntil: 0 };
  assert.equal(evaluateGate(input({ budget })).reason, 'budget_exhausted');
  assert.equal(evaluateGate(input({ budget, now: NOW + DAY + HOUR })).allow, true);
  assert.equal(evaluateGate(input({ budget, volume: 'proactive' })).allow, true);
});

test('volume shifts the allowance within its bounds', () => {
  const budget = newSpeakingBudget();
  assert.equal(effectiveWeeklyAllowance(budget, 'quiet'), 1);
  assert.equal(effectiveWeeklyAllowance(budget, 'normal'), 2);
  assert.equal(effectiveWeeklyAllowance(budget, 'proactive'), 3);
  assert.equal(effectiveWeeklyAllowance({ ...budget, weeklyAllowance: 4 }, 'proactive'), 4);
  assert.equal(effectiveWeeklyAllowance({ ...budget, weeklyAllowance: 1 }, 'quiet'), 1);
});

test('silence from the thinker is low value, and weak kinds need a stronger case after an ignore', () => {
  assert.equal(evaluateGate(input({ candidate: null })).reason, 'low_value');
  assert.equal(evaluateGate(input({ candidate: { kind: 'absence_check_in' } })).allow, true);
  assert.equal(evaluateGate(input({ volume: 'quiet', candidate: { kind: 'absence_check_in' } })).reason, 'low_value');
  const ignoredOnce = { ...newSpeakingBudget(), consecutiveIgnored: 1 };
  assert.equal(evaluateGate(input({ budget: ignoredOnce, candidate: { kind: 'weekly_reflection' } })).reason, 'low_value');
  assert.equal(evaluateGate(input({ budget: ignoredOnce, candidate: { kind: 'commitment_follow_up' } })).allow, true);
});

test('sending starts a 48 hour gap and records the timestamp', () => {
  const budget = recordProactiveSent(newSpeakingBudget(), NOW);
  assert.deepEqual(budget.sentTimestamps, [NOW]);
  assert.equal(budget.cooldownUntil, NOW + 48 * HOUR);
  assert.equal(evaluateGate(input({ budget, now: NOW + 47 * HOUR })).reason, 'cooldown_active');
  assert.equal(evaluateGate(input({ budget, now: NOW + 49 * HOUR })).allow, true);
});

test('sent history keeps only the last fourteen days', () => {
  const budget = sentAt(NOW - 20 * DAY, NOW - 15 * DAY, NOW - 10 * DAY, NOW);
  assert.deepEqual(budget.sentTimestamps, [NOW - 10 * DAY, NOW]);
});

test('one ignored message doubles the gap and costs allowance; two enter Silent Standby', () => {
  const sent = recordProactiveSent(newSpeakingBudget(), NOW);
  const once = recordProactiveOutcome(sent, 'ignored', NOW + 48 * HOUR);
  assert.equal(once.consecutiveIgnored, 1);
  assert.equal(once.cooldownUntil, NOW + 96 * HOUR);
  assert.equal(once.weeklyAllowance, 1);
  assert.equal(once.standby, false);

  const second = recordProactiveSent(once, NOW + 5 * DAY);
  assert.equal(second.cooldownUntil, NOW + 5 * DAY + 96 * HOUR);
  const twice = recordProactiveOutcome(second, 'ignored', NOW + 7 * DAY);
  assert.equal(twice.standby, true);
  assert.equal(twice.standbyEnteredAt, NOW + 7 * DAY);
  assert.equal(evaluateGate(input({ budget: twice, now: NOW + 30 * DAY })).reason, 'silent_standby');
});

test('dismissed counts like ignored', () => {
  const budget = recordProactiveOutcome(recordProactiveSent(newSpeakingBudget(), NOW), 'dismissed', NOW + HOUR);
  assert.equal(budget.consecutiveIgnored, 1);
});

test('a reply or action resets the streak and recovers allowance slowly', () => {
  const low = { ...newSpeakingBudget(), weeklyAllowance: 1, consecutiveIgnored: 1 };
  const once = recordProactiveOutcome(low, 'replied', NOW);
  assert.equal(once.consecutiveIgnored, 0);
  assert.equal(once.weeklyAllowance, 1.5);
  assert.equal(effectiveWeeklyAllowance(once, 'normal'), 1);
  const twice = recordProactiveOutcome(once, 'acted', NOW);
  assert.equal(effectiveWeeklyAllowance(twice, 'normal'), 2);
  let high = twice;
  for (let i = 0; i < 10; i += 1) high = recordProactiveOutcome(high, 'replied', NOW);
  assert.equal(high.weeklyAllowance, SPEAKING_GATE_RULES.maxWeeklyAllowance);
});

test('standby allows one fresh-start line after 21 days, then stays silent if it is ignored', () => {
  const entered = NOW - 22 * DAY;
  const standby: SpeakingBudget = { ...newSpeakingBudget(), weeklyAllowance: 1, consecutiveIgnored: 2, standby: true, standbyEnteredAt: entered };
  assert.equal(evaluateGate(input({ budget: standby, trigger: 'quiet_week' })).reason, 'silent_standby');
  assert.equal(evaluateGate(input({ budget: { ...standby, standbyEnteredAt: NOW - 20 * DAY }, trigger: 'fresh_start' })).reason, 'silent_standby');
  assert.equal(evaluateGate(input({ budget: standby, trigger: 'fresh_start' })).allow, true);
  assert.equal(evaluateGate(input({ budget: standby, trigger: 'season_boundary', candidate: { kind: 'weekly_reflection' } })).allow, true);

  const pinged = recordProactiveSent(standby, NOW);
  assert.equal(pinged.standbyPingSentAt, NOW);
  const ignored = recordProactiveOutcome(pinged, 'ignored', NOW + 2 * DAY);
  assert.equal(ignored.standby, true);
  assert.equal(evaluateGate(input({ budget: ignored, trigger: 'fresh_start', now: NOW + 40 * DAY })).reason, 'silent_standby');
});

test('coming back ends standby with no tally', () => {
  const standby: SpeakingBudget = { ...newSpeakingBudget(), consecutiveIgnored: 3, standby: true, standbyEnteredAt: NOW - 30 * DAY, standbyPingSentAt: NOW - 5 * DAY };
  const back = recordUserInitiatedReturn(standby, NOW);
  assert.equal(back.standby, false);
  assert.equal(back.consecutiveIgnored, 0);
  assert.equal(back.standbyEnteredAt, undefined);
  assert.equal(back.standbyPingSentAt, undefined);
  const untouched = newSpeakingBudget();
  assert.equal(recordUserInitiatedReturn(untouched, NOW), untouched);
});

test('quiet hours use the local clock and the person’s own window when set', () => {
  assert.equal(isInsideQuietHours(Date.parse('2026-12-08T06:00:00Z'), ZONE), true); // 07:00 local
  assert.equal(isInsideQuietHours(Date.parse('2026-12-08T06:45:00Z'), ZONE), false); // 07:45 local
  assert.equal(isInsideQuietHours(NOW, ZONE, { start: '09:00', end: '11:00' }), true);
  assert.equal(isInsideQuietHours(NOW, ZONE, { start: 'nonsense', end: '' }), false);
  assert.equal(isInsideQuietHours(NOW, 'Not/AZone'), false);
});

test('the sweep raises landmarks on the first of the month and a quiet week once per stretch', () => {
  const firstOfJanuary = Date.parse('2027-01-01T09:00:00Z');
  const firstOfMarch = Date.parse('2027-03-01T09:00:00Z');
  const base = { timeZone: ZONE, lastActivityAt: NOW - DAY, lastQuietWeekCandidateAt: null };
  assert.equal(sweepTrigger({ ...base, now: firstOfJanuary }), 'fresh_start');
  assert.equal(sweepTrigger({ ...base, now: firstOfMarch }), 'season_boundary');
  assert.equal(sweepTrigger({ ...base, now: NOW }), null);
  assert.equal(sweepTrigger({ ...base, now: NOW, lastActivityAt: NOW - 8 * DAY }), 'quiet_week');
  assert.equal(sweepTrigger({ ...base, now: NOW, lastActivityAt: NOW - 8 * DAY, lastQuietWeekCandidateAt: NOW - 3 * DAY }), null);
  assert.equal(sweepTrigger({ ...base, now: NOW, lastActivityAt: null }), null);
});
