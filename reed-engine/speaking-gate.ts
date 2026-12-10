// The speaking gate: whether Reed may speak first right now, and the attention budget that
// shrinks when he is ignored. Pure and deterministic, so the cheap checks run before any model
// call and every rule can be tested. Silence is the default; each block names its reason.
//
// The thinker (turns/outreach-turn.ts) writes a candidate; this file decides whether it goes out.
// Convex stores the budget (convex/speakingGate.ts) and calls these functions.

import type { OutreachKind } from './turns/outreach-turn';

/** `experiment_ended`: a commitment that tested an open question's explanation resolved on its own. */
export type SpeakingTrigger = 'session_ended' | 'evidence_recorded' | 'quiet_week' | 'fresh_start' | 'season_boundary' | 'experiment_ended';

/** How much the person wants to hear from Reed unprompted. Today it follows the Check-ins setting. */
export type SpeakingVolume = 'quiet' | 'normal' | 'proactive';

export type ProactiveOutcome = 'replied' | 'acted' | 'ignored' | 'dismissed';

export type GateReason =
  | 'allowed'
  | 'active_workout'
  | 'quiet_hours'
  | 'silent_standby'
  | 'cooldown_active'
  | 'budget_exhausted'
  | 'recent_conversation'
  | 'low_value';

export type SpeakingBudget = {
  /** Unprompted messages per rolling 7 days. Fractional so it recovers slowly; the gate uses the floor. */
  weeklyAllowance: number;
  /** Unprompted messages in a row with no reply or action within the answer window. */
  consecutiveIgnored: number;
  /** When each recent unprompted message was due to land, last 14 days only. */
  sentTimestamps: number[];
  /** Silent Standby: no unprompted messages until they come back, apart from one fresh-start line. */
  standby: boolean;
  standbyEnteredAt?: number;
  /** The one fresh-start line allowed during this standby. Once sent, Reed waits for them. */
  standbyPingSentAt?: number;
  /** No unprompted message before this time. */
  cooldownUntil: number;
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const SPEAKING_GATE_RULES = {
  defaultWeeklyAllowance: 2,
  minWeeklyAllowance: 1,
  maxWeeklyAllowance: 4,
  /** A useful reply earns back half a message a week; an ignored one costs a whole one. */
  allowanceRecoveryStep: 0.5,
  allowanceBackoffStep: 1,
  budgetWindowMs: 7 * DAY,
  sentHistoryMs: 14 * DAY,
  maxSentTimestamps: 16,
  /** Minimum gap between unprompted messages; doubles for each ignored one in a row. */
  minGapMs: 48 * HOUR,
  /** How long a message waits for a reply or action before it counts as ignored. */
  answerWindowMs: 48 * HOUR,
  ignoredForStandby: 2,
  standbyBeforeFreshStartMs: 21 * DAY,
  recentConversationMs: 12 * HOUR,
  quietWeekMs: 7 * DAY,
  defaultQuietHours: { start: '22:00', end: '07:30' },
} as const;

export function newSpeakingBudget(): SpeakingBudget {
  return {
    weeklyAllowance: SPEAKING_GATE_RULES.defaultWeeklyAllowance,
    consecutiveIgnored: 0,
    sentTimestamps: [],
    standby: false,
    cooldownUntil: 0,
  };
}

export type GateInput = {
  now: number;
  trigger: SpeakingTrigger;
  budget: SpeakingBudget;
  volume: SpeakingVolume;
  timeZone: string;
  /** Local "HH:MM" pair; the default applies when absent or unreadable. */
  quietHours?: { start?: string; end?: string };
  activeWorkout: boolean;
  lastUserMessageAt: number | null;
  /**
   * Leave out for triage before the thinker runs. After it runs: `null` when it chose silence,
   * otherwise the kind of message it wrote.
   */
  candidate?: { kind: OutreachKind } | null;
};

export type GateDecision = { allow: boolean; reason: GateReason; nextCooldownMs?: number };

/** How much a message of each kind is worth sending unprompted. */
const CANDIDATE_VALUE: Record<OutreachKind, number> = {
  commitment_follow_up: 3,
  goal_drift: 2,
  post_workout: 2,
  reward: 2,
  absence_check_in: 1,
  weekly_reflection: 1,
};

export function evaluateGate(input: GateInput): GateDecision {
  const { budget, now, trigger } = input;
  // Right after a workout they are in the app; quiet hours and a recent chat don't make a note intrusive.
  const personIsPresent = trigger === 'session_ended';

  if (input.activeWorkout) return block('active_workout');
  if (!personIsPresent && isInsideQuietHours(now, input.timeZone, input.quietHours)) return block('quiet_hours');
  if (budget.standby && !standbyAllowsFreshStart(budget, trigger, now)) return block('silent_standby');
  if (now < budget.cooldownUntil) return { allow: false, reason: 'cooldown_active', nextCooldownMs: budget.cooldownUntil - now };
  if (sentInWindow(budget, now) >= effectiveWeeklyAllowance(budget, input.volume)) return block('budget_exhausted');
  if (!personIsPresent && input.lastUserMessageAt !== null && now - input.lastUserMessageAt < SPEAKING_GATE_RULES.recentConversationMs) {
    return block('recent_conversation');
  }
  if (input.candidate !== undefined) {
    if (input.candidate === null) return block('low_value');
    if (CANDIDATE_VALUE[input.candidate.kind] < valueThreshold(budget, input.volume)) return block('low_value');
  }
  return { allow: true, reason: 'allowed', nextCooldownMs: gapAfterSend(budget) };
}

export function effectiveWeeklyAllowance(budget: SpeakingBudget, volume: SpeakingVolume) {
  const base = Math.floor(clampAllowance(budget.weeklyAllowance));
  if (volume === 'quiet') return Math.max(SPEAKING_GATE_RULES.minWeeklyAllowance, base - 1);
  if (volume === 'proactive') return Math.min(SPEAKING_GATE_RULES.maxWeeklyAllowance, base + 1);
  return base;
}

/** Reed sent (or scheduled) an unprompted message that lands at `at`. */
export function recordProactiveSent(budget: SpeakingBudget, at: number): SpeakingBudget {
  const sentTimestamps = [...pruneSent(budget.sentTimestamps, at), at].slice(-SPEAKING_GATE_RULES.maxSentTimestamps);
  return {
    ...budget,
    sentTimestamps,
    cooldownUntil: Math.max(budget.cooldownUntil, at + gapAfterSend(budget)),
    ...(budget.standby ? { standbyPingSentAt: at } : {}),
  };
}

/** What happened to an unprompted message: answered, acted on, or left alone. */
export function recordProactiveOutcome(budget: SpeakingBudget, outcome: ProactiveOutcome, now: number): SpeakingBudget {
  const rules = SPEAKING_GATE_RULES;
  if (outcome === 'replied' || outcome === 'acted') {
    return {
      ...wake(budget),
      consecutiveIgnored: 0,
      weeklyAllowance: clampAllowance(budget.weeklyAllowance + rules.allowanceRecoveryStep),
    };
  }
  const consecutiveIgnored = budget.consecutiveIgnored + 1;
  const lastSentAt = budget.sentTimestamps.length ? Math.max(...budget.sentTimestamps) : now;
  const entersStandby = !budget.standby && consecutiveIgnored >= rules.ignoredForStandby;
  return {
    ...budget,
    consecutiveIgnored,
    weeklyAllowance: clampAllowance(budget.weeklyAllowance - rules.allowanceBackoffStep),
    // One ignored message doubles the gap measured from when it landed (48 h becomes 96 h).
    cooldownUntil: Math.max(budget.cooldownUntil, lastSentAt + rules.minGapMs * 2 ** Math.min(consecutiveIgnored, 2)),
    ...(entersStandby ? { standby: true, standbyEnteredAt: now, standbyPingSentAt: undefined } : {}),
  };
}

/** They came back on their own (wrote, trained). Standby ends with no tally of the silence. */
export function recordUserInitiatedReturn(budget: SpeakingBudget, _now: number): SpeakingBudget {
  if (!budget.standby && budget.consecutiveIgnored === 0) return budget;
  return { ...wake(budget), consecutiveIgnored: 0 };
}

/**
 * The trigger a periodic sweep raises, if any: a landmark on the first of the month, otherwise a
 * quiet week. A quiet week is raised once per stretch of 7 days, so a thinker that chose silence
 * is not asked again the next morning.
 */
export function sweepTrigger(input: {
  now: number;
  timeZone: string;
  lastActivityAt: number | null;
  lastQuietWeekCandidateAt: number | null;
}): SpeakingTrigger | null {
  const { day, month } = localDate(input.now, input.timeZone);
  if (day === 1) return month % 3 === 0 ? 'season_boundary' : 'fresh_start';
  const week = SPEAKING_GATE_RULES.quietWeekMs;
  if (input.lastActivityAt === null || input.now - input.lastActivityAt < week) return null;
  if (input.lastQuietWeekCandidateAt !== null && input.now - input.lastQuietWeekCandidateAt < week) return null;
  return 'quiet_week';
}

export function isInsideQuietHours(now: number, timeZone: string, quietHours?: { start?: string; end?: string }) {
  const defaults = SPEAKING_GATE_RULES.defaultQuietHours;
  const start = parseClockMinutes(quietHours?.start) ?? parseClockMinutes(defaults.start)!;
  const end = parseClockMinutes(quietHours?.end) ?? parseClockMinutes(defaults.end)!;
  if (start === end) return false;
  const current = localMinuteOfDay(now, timeZone);
  return start < end ? current >= start && current < end : current >= start || current < end;
}

function standbyAllowsFreshStart(budget: SpeakingBudget, trigger: SpeakingTrigger, now: number) {
  if (trigger !== 'fresh_start' && trigger !== 'season_boundary') return false;
  if (budget.standbyPingSentAt !== undefined || budget.standbyEnteredAt === undefined) return false;
  return now - budget.standbyEnteredAt >= SPEAKING_GATE_RULES.standbyBeforeFreshStartMs;
}

function valueThreshold(budget: SpeakingBudget, volume: SpeakingVolume) {
  const base = volume === 'quiet' ? 2 : 1;
  // After an ignored message only a stronger reason earns the next one. Standby's single line is exempt.
  return base + (!budget.standby && budget.consecutiveIgnored > 0 ? 1 : 0);
}

function gapAfterSend(budget: SpeakingBudget) {
  return SPEAKING_GATE_RULES.minGapMs * 2 ** Math.min(budget.consecutiveIgnored, 2);
}

function sentInWindow(budget: SpeakingBudget, now: number) {
  return budget.sentTimestamps.filter(at => at > now - SPEAKING_GATE_RULES.budgetWindowMs && at <= now).length;
}

function pruneSent(timestamps: number[], now: number) {
  return timestamps.filter(at => at > now - SPEAKING_GATE_RULES.sentHistoryMs);
}

function wake(budget: SpeakingBudget): SpeakingBudget {
  if (!budget.standby) return budget;
  return { ...budget, standby: false, standbyEnteredAt: undefined, standbyPingSentAt: undefined };
}

function clampAllowance(value: number) {
  return Math.max(SPEAKING_GATE_RULES.minWeeklyAllowance, Math.min(SPEAKING_GATE_RULES.maxWeeklyAllowance, value));
}

function block(reason: Exclude<GateReason, 'allowed' | 'cooldown_active'>): GateDecision {
  return { allow: false, reason };
}

function parseClockMinutes(value: string | undefined) {
  const match = value ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function localParts(now: number, timeZone: string) {
  const format = (zone: string) => new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(now));
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone);
  } catch {
    parts = format('UTC');
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(item => item.type === type)?.value ?? '0');
  return { month: part('month'), day: part('day'), hour: part('hour'), minute: part('minute') };
}

function localMinuteOfDay(now: number, timeZone: string) {
  const { hour, minute } = localParts(now, timeZone);
  return hour * 60 + minute;
}

function localDate(now: number, timeZone: string) {
  const { day, month } = localParts(now, timeZone);
  return { day, month };
}
