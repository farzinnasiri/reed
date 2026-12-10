// Bounded commitments: a promise with a finish line, a small dose, an end date and a few reserve
// skips. At most two are active at once. When the end date passes, a commitment resolves itself
// (completed, partly, or released) so nothing turns into a guilt graveyard. Challenges are
// commitments. Pure and deterministic; Convex stores the rows (convex/commitments.ts) and calls
// these functions. The coaching side is reed-skills/commitments-and-challenges.

export type CommitmentStatus = 'proposed' | 'active' | 'completed' | 'partly' | 'released';
export type ResolvedCommitmentStatus = 'completed' | 'partly' | 'released';

/** Which framing Reed used to pitch it. Outcomes per lever are how Reed learns what moves someone. */
export type CommitmentLever = 'deadline' | 'challenge' | 'fresh_start' | 'accountability' | 'quiet';
export const COMMITMENT_LEVERS: readonly CommitmentLever[] = ['deadline', 'challenge', 'fresh_start', 'accountability', 'quiet'];

/** Wish, Outcome, Obstacle, Plan. Gathered lightly in conversation, so any part can be missing. */
export type CommitmentWoop = { wish?: string; outcome?: string; obstacle?: string; ifThen?: string };

/**
 * An experiment: the commitment tests one explanation of an open question (reed-engine/questions.ts),
 * and `check` is what to look at when it ends ("re-test the deep squat"). When it resolves, the
 * question shows the result until Reed updates that explanation.
 */
export type CommitmentExperiment = { question: string; explanation: string; check: string };

export type CommitmentRecord = {
  title: string;
  /** What done looks like, in their words: "8 handstand sessions before the trip". */
  finishLine: string;
  /** The small repeatable unit: "10 minutes of wall holds". */
  dose: string;
  /** Optional count that marks the finish line (sessions, days). */
  targetCount?: number;
  completedCount: number;
  /** Local days, YYYY-MM-DD, both inclusive. */
  startsOn: string;
  endsOn: string;
  reserveSkips: number;
  usedSkips: number;
  woop?: CommitmentWoop;
  status: CommitmentStatus;
  leverUsed?: CommitmentLever;
  resolutionSummary?: string;
  resolvedAt?: number;
  /** Counted from what they log (a rule on the row), never by hand. */
  countsItself?: boolean;
  experiment?: CommitmentExperiment;
};

export const MAX_ACTIVE_COMMITMENTS = 2;
export const MAX_RESERVE_SKIPS = 5;
export const DEFAULT_RESERVE_SKIPS = 2;
export const MAX_COMMITMENT_DAYS = 90;
export const MAX_TARGET_COUNT = 500;
/** How long a resolved commitment stays in Reed's context, for a blame-free return or the proof card. */
export const RECENTLY_RESOLVED_DAYS = 14;

export const COMMITMENT_TEXT_LIMITS = { title: 80, finishLine: 200, dose: 120, woop: 240, note: 300, summary: 300, check: 200 } as const;
const EXPERIMENT_KEY_PATTERN = /^[a-z0-9-]{2,30}$/;

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day in YYYY-MM-DD. */
export function isIsoDay(value: string) {
  if (!DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). Both must be ISO days. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** What a new commitment needs, before its bounds are checked. */
export type CommitmentDraft = {
  title: string;
  finishLine: string;
  dose: string;
  targetCount?: number;
  startsOn: string;
  endsOn: string;
  reserveSkips?: number;
  woop?: CommitmentWoop;
  leverUsed?: CommitmentLever;
  experiment?: CommitmentExperiment;
};

export type CheckedCommitmentDraft = Omit<CommitmentDraft, 'reserveSkips'> & { reserveSkips: number };

const cleanText = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max);

function cleanWoop(woop?: CommitmentWoop): CommitmentWoop | undefined {
  if (!woop) return undefined;
  const parts: CommitmentWoop = {};
  for (const key of ['wish', 'outcome', 'obstacle', 'ifThen'] as const) {
    const text = woop[key] ? cleanText(woop[key], COMMITMENT_TEXT_LIMITS.woop) : '';
    if (text) parts[key] = text;
  }
  return Object.keys(parts).length ? parts : undefined;
}

const wholeNumberIn = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/**
 * Bounds a draft on their local `today`: real days, start before end, at most 90 days, not
 * already over, starting within 90 days, skips 0–5, a target of 1–500. Returns the cleaned draft
 * (absent optional parts left out) or why it is not a commitment. Shared by Reed's
 * propose_commitment tool and convex/commitments.ts.
 */
export function checkCommitmentDraft(draft: CommitmentDraft, today: string): CheckedCommitmentDraft | string {
  if (!isIsoDay(draft.startsOn) || !isIsoDay(draft.endsOn)) return 'Commitment days must be real dates (YYYY-MM-DD).';
  if (draft.startsOn > draft.endsOn) return 'A commitment has to start before it ends.';
  if (daysBetween(draft.startsOn, draft.endsOn) + 1 > MAX_COMMITMENT_DAYS) return `Keep a commitment to ${MAX_COMMITMENT_DAYS} days or fewer.`;
  if (draft.endsOn < today) return 'That end date has already passed.';
  if (draft.startsOn > addDays(today, MAX_COMMITMENT_DAYS)) return `Start a commitment within the next ${MAX_COMMITMENT_DAYS} days.`;
  const title = cleanText(draft.title, COMMITMENT_TEXT_LIMITS.title);
  const finishLine = cleanText(draft.finishLine, COMMITMENT_TEXT_LIMITS.finishLine);
  const dose = cleanText(draft.dose, COMMITMENT_TEXT_LIMITS.dose);
  if (!title) return 'A commitment needs a title.';
  if (!finishLine) return 'A commitment needs a finish line.';
  if (!dose) return 'A commitment needs a dose.';
  if (draft.targetCount !== undefined && !wholeNumberIn(draft.targetCount, 1, MAX_TARGET_COUNT)) return `The target must be a whole number from 1 to ${MAX_TARGET_COUNT}.`;
  const reserveSkips = draft.reserveSkips ?? DEFAULT_RESERVE_SKIPS;
  if (!wholeNumberIn(reserveSkips, 0, MAX_RESERVE_SKIPS)) return `Reserve skips must be a whole number from 0 to ${MAX_RESERVE_SKIPS}.`;
  const woop = cleanWoop(draft.woop);
  let experiment: CommitmentExperiment | undefined;
  if (draft.experiment) {
    const check = cleanText(draft.experiment.check, COMMITMENT_TEXT_LIMITS.check);
    if (!EXPERIMENT_KEY_PATTERN.test(draft.experiment.question) || !EXPERIMENT_KEY_PATTERN.test(draft.experiment.explanation)) return 'An experiment names its question and explanation by their keys.';
    if (check.length < 3) return 'An experiment needs what to check at the end.';
    experiment = { question: draft.experiment.question, explanation: draft.experiment.explanation, check };
  }
  return {
    title,
    finishLine,
    dose,
    ...(draft.targetCount !== undefined ? { targetCount: draft.targetCount } : {}),
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    reserveSkips,
    ...(woop ? { woop } : {}),
    ...(draft.leverUsed ? { leverUsed: draft.leverUsed } : {}),
    ...(experiment ? { experiment } : {}),
  };
}

export const isResolved = (status: CommitmentStatus): status is ResolvedCommitmentStatus => status === 'completed' || status === 'partly' || status === 'released';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function progressText(commitment: Pick<CommitmentRecord, 'completedCount' | 'targetCount'>) {
  return commitment.targetCount ? `${commitment.completedCount} of ${commitment.targetCount}` : `${commitment.completedCount} done`;
}

/** The finish line is met: the target count reached, reserve skips counting toward it once real work exists. */
export function targetMet(commitment: Pick<CommitmentRecord, 'targetCount' | 'completedCount' | 'usedSkips'>) {
  if (!commitment.targetCount) return false;
  if (commitment.completedCount >= commitment.targetCount) return true;
  return commitment.completedCount > 0 && commitment.completedCount + commitment.usedSkips >= commitment.targetCount;
}

/**
 * The one line kept when a commitment closes. Calm and blame-free: finished work is named, a
 * partial result counts, and a release owes nothing. `by` says whether the person closed it or
 * the end date passed in silence.
 */
export function summarizeResolution(commitment: CommitmentRecord, status: ResolvedCommitmentStatus, by: 'auto' | 'person' = 'auto') {
  const { title, completedCount, targetCount } = commitment;
  if (status === 'completed') {
    if (!targetCount) return `Finished "${title}" with ${plural(completedCount, 'session')} logged against it.`;
    return `Finished "${title}": ${progressText(commitment)}${commitment.usedSkips ? `, with ${plural(commitment.usedSkips, 'reserve skip')} used as planned` : ''}.`;
  }
  if (status === 'partly') return `"${title}" closed at ${progressText(commitment)}. That work counts.`;
  return by === 'person' ? `"${title}" was let go. Nothing owed.` : `"${title}" ended on ${commitment.endsOn} and was let go. Nothing owed.`;
}

/**
 * What an active commitment resolves to once its end date has passed (`todayIso` is their local
 * day). `null` while it is still running or when it is not active.
 */
export function evaluateCommitmentResolution(commitment: CommitmentRecord, todayIso: string): { status: ResolvedCommitmentStatus; summary: string } | null {
  if (commitment.status !== 'active' || todayIso <= commitment.endsOn) return null;
  const status: ResolvedCommitmentStatus = commitment.targetCount
    ? targetMet(commitment) ? 'completed' : commitment.completedCount > 0 ? 'partly' : 'released'
    : commitment.completedCount > 0 ? 'completed' : 'released';
  return { status, summary: summarizeResolution(commitment, status) };
}

/** A proposal nobody accepted before its end date is let go too, so it never lingers. */
export function evaluateProposalExpiry(commitment: CommitmentRecord, todayIso: string): { status: 'released'; summary: string } | null {
  if (commitment.status !== 'proposed' || todayIso <= commitment.endsOn) return null;
  return { status: 'released', summary: `"${commitment.title}" was never started and has been let go.` };
}

export function canUseReserveSkip(commitment: Pick<CommitmentRecord, 'status' | 'usedSkips' | 'reserveSkips'>) {
  return commitment.status === 'active' && commitment.usedSkips < commitment.reserveSkips;
}

export type CommitmentProof = {
  title: string;
  finishLine: string;
  status: 'completed' | 'partly';
  completedCount: number;
  targetCount: number | null;
  usedSkips: number;
  reserveSkips: number;
  startsOn: string;
  endsOn: string;
  headline: string;
  note: string;
};

/** The proof card for finished or partly finished work. `null` for anything else. */
export function buildProofSummary(commitment: CommitmentRecord): CommitmentProof | null {
  if (commitment.status !== 'completed' && commitment.status !== 'partly') return null;
  const days = daysBetween(commitment.startsOn, commitment.endsOn) + 1;
  const headline = commitment.status === 'completed'
    ? commitment.targetCount ? `${progressText(commitment)}. Finish line crossed.` : `${plural(commitment.completedCount, 'session')}. Done.`
    : `${progressText(commitment)} in ${plural(days, 'day')}.`;
  const skips = commitment.usedSkips ? ` ${plural(commitment.usedSkips, 'reserve skip')} used, which is what they are for.` : '';
  const note = commitment.status === 'completed'
    ? `${commitment.finishLine}.${skips}`.replace(/\.\./g, '.')
    : `Real work toward: ${commitment.finishLine}.${skips}`.replace(/\.\./g, '.');
  return {
    title: commitment.title,
    finishLine: commitment.finishLine,
    status: commitment.status,
    completedCount: commitment.completedCount,
    targetCount: commitment.targetCount ?? null,
    usedSkips: commitment.usedSkips,
    reserveSkips: commitment.reserveSkips,
    startsOn: commitment.startsOn,
    endsOn: commitment.endsOn,
    headline,
    note,
  };
}

/** UTC day of a timestamp; close enough for "resolved in the last two weeks". */
const dayOf = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

/**
 * The commitments block for Reed's context: what is running (with the if-then plan, so he can
 * bring it up when the trigger happens) and what resolved recently (for one calm line on return,
 * or the proof). Empty string when there is nothing to say.
 */
export function formatCommitmentsForPrompt(commitments: CommitmentRecord[], todayIso: string) {
  const running = commitments.filter(item => item.status === 'active' || item.status === 'proposed');
  const recent = commitments
    .filter(item => isResolved(item.status) && item.resolvedAt !== undefined && daysBetween(dayOf(item.resolvedAt), todayIso) <= RECENTLY_RESOLVED_DAYS)
    .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
  if (!running.length && !recent.length) return '';
  const lines = ['Commitments (bounded; at most two active; they resolve themselves, never guilt):'];
  for (const item of running) {
    const lever = item.leverUsed ? `; lever: ${item.leverUsed}` : '';
    const experiment = item.experiment ? ` An experiment on [${item.experiment.question}] ${item.experiment.explanation}.` : '';
    if (item.status === 'proposed') {
      lines.push(`- Proposed, not accepted yet: ${item.title} (${item.dose}; ${item.startsOn} to ${item.endsOn}${lever})${experiment}`);
      continue;
    }
    const left = daysBetween(todayIso, item.endsOn);
    const timing = left < 0 ? `ended ${item.endsOn}, wrapping up` : left === 0 ? 'ends today' : `ends ${item.endsOn} (${plural(left, 'day')} left)`;
    const skipsLeft = Math.max(0, item.reserveSkips - item.usedSkips);
    lines.push(`- Active: ${item.title}. Finish line: ${item.finishLine}. Dose: ${item.dose}. Progress ${progressText(item)}${item.countsItself ? ' (counted from their logs)' : ''}; ${plural(skipsLeft, 'reserve skip')} left; ${timing}${lever}.${experiment}`);
    if (item.woop?.ifThen) lines.push(`  If-then: ${item.woop.ifThen}`);
    if (item.woop?.obstacle) lines.push(`  Obstacle they named: ${item.woop.obstacle}`);
  }
  for (const item of recent) {
    const lever = item.leverUsed ? ` (lever: ${item.leverUsed})` : '';
    lines.push(`- Resolved ${item.status}${lever}: ${item.resolutionSummary ?? item.title}`);
  }
  if (recent.some(item => item.status === 'released' || item.status === 'partly')) {
    lines.push('A released or partly commitment gets at most one calm line, no bookkeeping. Note which lever worked.');
  }
  return lines.join('\n');
}
