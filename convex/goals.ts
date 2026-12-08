import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { beliefKey } from './beliefs';
import { countCommitment, countRule, countWindow, journeyTargetProgress, type CountRule } from './countedProgress';
import { addDays, daysBetween, isResolved, MAX_ACTIVE_COMMITMENTS, MAX_COMMITMENT_DAYS, summarizeResolution, type CommitmentRecord } from '../reed-engine/commitments';
import { displayedGoalUnit } from '../domains/goals/target-evaluation';

// What a person is working toward, in the two shapes the model has (docs/plan.md): the number a
// journey tracks ("bench 100 kg"), and commitments that count themselves ("4 training days a
// week"). Both verify themselves against what they logged. Old-style goals (a title, a rule and a
// window) are placed into one of the two by `placeGoal`: the dev seed and the eval personas use it,
// and it moved the retired trainingTargets rows (2026-12-08).

const JOURNEY_LIMIT = 50;

const localDayOf = (at: number, zone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date(at));

export type GoalProgress = {
  key: string;
  kind: 'journey' | 'commitment';
  title: string;
  status: 'open' | 'reached' | 'ended' | Doc<'commitments'>['status'];
  current: number;
  goal: number;
  unit: string;
  label: string;
  startsOn: string;
  endsOn: string | null;
};

/**
 * Their goals with progress as of `now`: every journey's tracked number, and commitments that
 * count themselves (open ones counted now, resolved ones as they closed). `statuses` limits the
 * commitments read; journeys are always included.
 */
export async function listGoalProgress(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, now: number, statuses: Array<Doc<'commitments'>['status']> = ['active', 'proposed']) {
  const zone = await loadProfileTimeZone(ctx, profileId);
  const journeys = await ctx.db.query('journeys').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').take(JOURNEY_LIMIT);
  const goals: GoalProgress[] = [];
  for (const journey of journeys) {
    if (!journey.target || journey.status === 'archived') continue;
    const progress = await journeyTargetProgress(ctx, profileId, journey.target, zone, now);
    goals.push({
      key: `journey:${journey.slug}`,
      kind: 'journey',
      title: `${journey.title}: ${progress.title}`,
      status: progress.reached ? 'reached' : progress.ended ? 'ended' : 'open',
      current: progress.current,
      goal: progress.required,
      unit: progress.unit,
      label: progress.label,
      startsOn: progress.startsOn,
      endsOn: progress.endsOn,
    });
  }
  for (const status of statuses) {
    const rows = await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', status)).order('desc').take(20);
    for (const row of rows) {
      if (!row.rule) continue;
      const counted = isResolved(row.status) ? null : await countCommitment(ctx, { ...row, rule: row.rule }, zone, now);
      const periodic = row.rule.cadence === 'daily' || row.rule.cadence === 'weekly';
      const completed = counted?.completedCount ?? row.completedCount;
      const target = counted?.targetCount ?? row.targetCount ?? 1;
      const unit = periodic ? (row.rule.cadence === 'daily' ? 'days hit' : 'weeks hit') : displayedGoalUnit(row.rule);
      // "1 / 2 weeks hit, 3 / 4 days this week"; "19500 / 40000 m"; a one-off is reached or not.
      const label = row.rule.cadence === 'once'
        ? (completed >= target ? 'reached' : 'not reached')
        : [`${completed} / ${target} ${unit}`, periodic && counted ? counted.progressLabel : null].filter(Boolean).join(', ');
      goals.push({
        key: `commitment:${row._id}`,
        kind: 'commitment',
        title: row.title,
        status: row.status,
        current: completed,
        goal: target,
        unit,
        label,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
      });
    }
  }
  return goals;
}

/** A goal in the old shape (what trainingTargets stored), as the seeds still describe them. */
export type GoalInput = {
  title: string;
  previewText: string;
  startsAt: number;
  endsAt: number;
  /** `periodCount`: a daily or weekly goal over that many days or weeks (older goals stored it). */
  rule: CountRule & { periodCount?: number };
  /** Known outcome; without it the logs decide, as of `now`. */
  status?: 'active' | 'completed' | 'missed' | 'archived';
  completedAt?: number;
  completionSource?: 'verified' | 'manual';
  missedAt?: number;
  archivedAt?: number;
  createdAt?: number;
};

export type Placement =
  | { kind: 'journey_target'; journeySlug: string; created: boolean }
  | { kind: 'commitment'; commitmentId: Id<'commitments'>; status: Doc<'commitments'>['status']; clipped: boolean };

const STOP_WORDS = new Set(['with', 'from', 'this', 'that', 'every', 'week', 'weeks', 'days', 'train', 'training', 'barbell', 'dumbbell', 'machine', 'cable', 'strict']);
const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length >= 4 && !STOP_WORDS.has(word));

/**
 * The journey an outcome goal belongs to: the active journey whose name or line shares a word
 * with the exercise or the goal ("Barbell Bench Press" → "Winter bench and multisport strength"),
 * leading first. Null when nothing matches or the match already tracks a number.
 */
async function journeyForGoal(ctx: MutationCtx, profileId: Id<'profiles'>, goal: GoalInput) {
  const exercise = goal.rule.exerciseCatalogId ? await ctx.db.get(goal.rule.exerciseCatalogId) : null;
  const wanted = new Set([...wordsOf(exercise?.name ?? ''), ...wordsOf(goal.title)]);
  const journeys = await ctx.db.query('journeys').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').take(JOURNEY_LIMIT);
  const order = ['leading', 'supporting', 'seasonal', 'not_started', 'dormant'];
  return journeys
    .filter(journey => journey.status !== 'archived' && !journey.target)
    .map(journey => ({ journey, hits: [...new Set(wordsOf(`${journey.title} ${journey.slug} ${journey.beliefLine}`))].filter(word => wanted.has(word)).length }))
    .filter(item => item.hits > 0)
    .sort((a, b) => b.hits - a.hits || order.indexOf(a.journey.status) - order.indexOf(b.journey.status) || b.journey.updatedAt - a.journey.updatedAt)[0]?.journey ?? null;
}

/**
 * Places one goal in the model. A once-off outcome still open becomes the number its journey
 * tracks (a new journey named after the goal when none fits). Everything else becomes a
 * commitment that counts itself: open ones active (or proposed when two already run), with a
 * window longer than 90 days clipped to start today; finished ones resolved with the count they
 * ended on (completed, partly when something counted, otherwise released), outside the 90-day rule
 * because they are history.
 */
export async function placeGoal(ctx: MutationCtx, profileId: Id<'profiles'>, goal: GoalInput, now: number, timeZone?: string): Promise<Placement> {
  const zone = normalizeTimeZone(timeZone ?? await loadProfileTimeZone(ctx, profileId));
  const today = localDayOf(now, zone);
  const { periodCount, ...windowed } = goal.rule;
  let startsOn = localDayOf(goal.startsAt, zone);
  // A goal over N days or weeks ends after them, not at its stored end.
  const periodDays = goal.rule.cadence === 'daily' ? 1 : goal.rule.cadence === 'weekly' ? 7 : 0;
  let endsOn = periodCount && periodDays ? addDays(startsOn, Math.max(1, Math.round(periodCount)) * periodDays - 1) : localDayOf(goal.endsAt, zone);
  const { endsAt } = countWindow(startsOn, endsOn, zone, now);
  const evaluated = await countRule(ctx, profileId, windowed, countWindow(startsOn, endsOn, zone, now), now);
  const status = goal.status ?? (evaluated.completed ? 'completed' : now > endsAt ? 'missed' : 'active');
  const createdAt = goal.createdAt ?? goal.startsAt;

  if (status === 'active' && goal.rule.cadence === 'once') {
    const target = { title: goal.title.trim().slice(0, 80), rule: windowed, startsOn, endsOn };
    const journey = await journeyForGoal(ctx, profileId, goal);
    if (journey) {
      await ctx.db.patch(journey._id, { target, updatedAt: now });
      return { kind: 'journey_target', journeySlug: journey.slug, created: false };
    }
    let slug = beliefKey(goal.title) || 'goal';
    if (await ctx.db.query('journeys').withIndex('by_profile_id_and_slug', q => q.eq('profileId', profileId).eq('slug', slug)).first()) slug = `${slug}-goal`.slice(0, 60);
    await ctx.db.insert('journeys', {
      profileId, slug, title: goal.title.trim().slice(0, 80), status: 'supporting', beliefLine: goal.previewText.trim().slice(0, 400) || goal.title,
      confidence: 'confident', target, editedByPerson: true, lastEvidenceAt: now, createdAt, updatedAt: now,
    });
    return { kind: 'journey_target', journeySlug: slug, created: true };
  }

  const periodic = goal.rule.cadence === 'daily' || goal.rule.cadence === 'weekly';
  const base = {
    profileId,
    title: goal.title.trim().slice(0, 80),
    finishLine: goal.previewText.trim().slice(0, 200) || goal.title,
    dose: goal.previewText.trim().slice(0, 120) || goal.title,
    rule: windowed,
    reserveSkips: 0,
    usedSkips: 0,
    log: [],
    createdAt,
  };

  if (status === 'active') {
    let clipped = false;
    if (daysBetween(startsOn, endsOn) + 1 > MAX_COMMITMENT_DAYS) {
      startsOn = today;
      endsOn = endsOn < addDays(today, MAX_COMMITMENT_DAYS - 1) ? endsOn : addDays(today, MAX_COMMITMENT_DAYS - 1);
      clipped = true;
    }
    const running = await ctx.db.query('commitments').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(MAX_ACTIVE_COMMITMENTS);
    const counted = await countCommitment(ctx, { profileId, startsOn, endsOn, rule: windowed }, zone, now);
    const nextStatus = running.length >= MAX_ACTIVE_COMMITMENTS ? 'proposed' as const : 'active' as const;
    const commitmentId = await ctx.db.insert('commitments', { ...base, startsOn, endsOn, status: nextStatus, completedCount: counted.completedCount, targetCount: counted.targetCount, updatedAt: now });
    return { kind: 'commitment', commitmentId, status: nextStatus, clipped };
  }

  // History: the count it ended on, and the resolution the resolver would have written.
  const summary = evaluated.progressSummary;
  const completedCount = periodic ? summary.satisfiedPeriods ?? 0 : goal.rule.cadence === 'once' ? (evaluated.completed || status === 'completed' ? 1 : 0) : Math.floor(summary.current);
  const targetCount = periodic ? summary.totalPeriods ?? 1 : goal.rule.cadence === 'once' ? 1 : goal.rule.threshold;
  // As the resolver decides (reed-engine/commitments.ts): partly only when something was counted.
  const resolvedStatus = status === 'completed' ? 'completed' as const : status !== 'archived' && completedCount > 0 ? 'partly' as const : 'released' as const;
  const record: CommitmentRecord = { title: base.title, finishLine: base.finishLine, dose: base.dose, targetCount, completedCount, startsOn, endsOn, reserveSkips: 0, usedSkips: 0, status: resolvedStatus };
  const resolvedBy = status === 'archived' || goal.completionSource === 'manual' ? 'person' as const : 'auto' as const;
  const resolvedAt = goal.completedAt ?? goal.missedAt ?? goal.archivedAt ?? endsAt;
  const commitmentId = await ctx.db.insert('commitments', {
    ...base, startsOn, endsOn, status: resolvedStatus, completedCount, targetCount,
    resolutionSummary: summarizeResolution(record, resolvedStatus, resolvedBy), resolvedAt, resolvedBy, updatedAt: now,
  });
  return { kind: 'commitment', commitmentId, status: resolvedStatus, clipped: false };
}
