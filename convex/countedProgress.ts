import type { Infer } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { localDayBounds, normalizeTimeZone } from './localCalendar';
import { loadActivityEvidence } from './evidence';
import type { countRuleValidator, journeyTargetValidator } from './targetValidators';
import { displayedGoalUnit, evaluateTargetProgress, isEligibleTargetEvidence, isTrainingDayMetric, type TargetEvidenceLog } from '../domains/goals/target-evaluation';

// Progress counted from what they logged, never typed in: the number a journey tracks ("bench
// 100 kg") and commitments that count themselves ("4 training days a week"). Both use the goal
// evaluator in domains/goals/target-evaluation.ts over the same evidence: working sets in the
// logger and quick logs, plus, for training days, activities they told Reed about.

export type CountRule = Infer<typeof countRuleValidator>;
export type JourneyTarget = Infer<typeof journeyTargetValidator>;
type Ctx = QueryCtx | MutationCtx;

/** Enough for a year of one exercise; a window that holds more counts the first this many. */
const MAX_LOGS = 2_000;
const MAX_EQUIVALENT_EXERCISES = 20;
const DAY_MS = 86_400_000;

const dayNumber = (isoDay: string) => Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS);

/** A window of local days as the evaluator's timestamps: from the start of `startsOn` to the end of `endsOn` (or `now`). */
export function countWindow(startsOn: string, endsOn: string | undefined, timeZone: string, now: number) {
  const zone = normalizeTimeZone(timeZone);
  const startsAt = localDayBounds(dayNumber(startsOn), zone).startAt;
  const endsAt = endsOn ? localDayBounds(dayNumber(endsOn), zone).endAt - 1 : now;
  return { startsAt, endsAt: Math.max(startsAt, endsAt), timeZone: zone };
}

/** The same lift on other equipment counts too (one canonical family, one recipe). */
async function equivalentExerciseIds(ctx: Ctx, exerciseId: Id<'exerciseCatalog'>) {
  const exercise = await ctx.db.get(exerciseId);
  if (!exercise) return [exerciseId];
  const family = await ctx.db.query('exerciseCatalog').withIndex('by_canonical_family', q => q.eq('canonicalFamily', exercise.canonicalFamily)).take(MAX_EQUIVALENT_EXERCISES);
  return [...new Set([exerciseId, ...family.filter(row => row.recipeKey === exercise.recipeKey && row.isSupportedInLiveSession).map(row => row._id)])];
}

async function evidenceFor(ctx: Ctx, profileId: Id<'profiles'>, rule: CountRule, startsAt: number, endsAt: number): Promise<TargetEvidenceLog[]> {
  const logs: Array<Doc<'activityLogs'>> = [];
  if (rule.exerciseCatalogId) {
    for (const exerciseId of await equivalentExerciseIds(ctx, rule.exerciseCatalogId)) {
      logs.push(...await ctx.db.query('activityLogs')
        .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', exerciseId).gte('loggedAt', startsAt).lte('loggedAt', endsAt))
        .take(MAX_LOGS));
    }
  } else {
    logs.push(...await ctx.db.query('activityLogs')
      .withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).gte('loggedAt', startsAt).lte('loggedAt', endsAt))
      .take(MAX_LOGS));
  }
  const evidence: TargetEvidenceLog[] = logs.filter(isEligibleTargetEvidence);
  // A wakeboarding afternoon they told Reed about is a training day like a logged session.
  if (!rule.exerciseCatalogId && isTrainingDayMetric(rule.metricKind)) {
    const told = await loadActivityEvidence(ctx as QueryCtx, profileId, startsAt, endsAt);
    evidence.push(...told.map(row => ({ _id: row._id, loggedAt: row.observedAt, metrics: {}, warmup: false })));
  }
  return evidence;
}

/** The rule's progress over a window, as of `now`. */
export async function countRule(ctx: Ctx, profileId: Id<'profiles'>, rule: CountRule, window: { startsAt: number; endsAt: number; timeZone: string }, now: number) {
  const evidence = await evidenceFor(ctx, profileId, rule, window.startsAt, window.endsAt);
  return evaluateTargetProgress({ rule: { ...rule, exerciseCatalogId: rule.exerciseCatalogId ?? null }, ...window }, evidence, now);
}

/**
 * A self-counting commitment's count: periods hit for a daily or weekly dose, the running total
 * for a total. `targetCount` is what finishes it: every period, or the total's threshold.
 */
export async function countCommitment(ctx: Ctx, row: Pick<Doc<'commitments'>, 'profileId' | 'startsOn' | 'endsOn'> & { rule: CountRule }, timeZone: string, now: number) {
  const window = countWindow(row.startsOn, row.endsOn, timeZone, now);
  const result = await countRule(ctx, row.profileId, row.rule, window, now);
  const summary = result.progressSummary;
  const periodic = row.rule.cadence === 'daily' || row.rule.cadence === 'weekly';
  return {
    completedCount: periodic ? summary.satisfiedPeriods ?? 0 : Math.floor(summary.current),
    targetCount: periodic ? summary.totalPeriods ?? 1 : row.rule.threshold,
    /** "2 / 4 days this week", or "12300 / 40000 m total". */
    progressLabel: summary.currentLabel,
  };
}

const formatValue = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/**
 * Where a journey's tracked number stands: the best they logged since it was set (up to its end
 * day, if it has one). `ended` once that day is behind them.
 */
export async function journeyTargetProgress(ctx: Ctx, profileId: Id<'profiles'>, target: JourneyTarget, timeZone: string, now: number) {
  const window = countWindow(target.startsOn, target.endsOn, timeZone, now);
  const result = await countRule(ctx, profileId, target.rule, { ...window, endsAt: Math.min(window.endsAt, now) }, now);
  const unit = displayedGoalUnit(target.rule);
  const current = result.progressSummary.current;
  return {
    title: target.title,
    startsOn: target.startsOn,
    endsOn: target.endsOn ?? null,
    current,
    required: target.rule.threshold,
    unit,
    /** "92.5 / 100 kg" */
    label: `${formatValue(current)} / ${formatValue(target.rule.threshold)} ${unit}`,
    reached: result.completed,
    ended: Boolean(target.endsOn) && now > window.endsAt,
  };
}
