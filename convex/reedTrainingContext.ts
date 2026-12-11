import { sessionDurationSeconds } from '../domains/workout/session-duration';
import type { QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import type { ReedContextBlock, ReedTimeRange } from './reedContextTypes';
import { resolveReedTimeRange } from './reedContextTime';
import { summarizeTrainingWindow } from '../domains/trainingKnowledge/trainingHistory';
import { buildBodyweightTrend } from '../domains/trainingKnowledge/bodyStatus';
import { formatSetOutcomeDetails } from '../domains/workout/modifier-formatting';
import { listGoalProgress, type GoalProgress } from './goals';
import { summarizeMetrics, type RecipeKey } from '../domains/workout/recipes';

export async function summarizeTrainingWindowContext(ctx: QueryCtx, args: {
  clientNow: number;
  clientTimeZone?: string;
  profileId: Id<'profiles'>;
  range: ReedTimeRange;
}): Promise<ReedContextBlock> {
  const range = resolveReedTimeRange({ now: args.clientNow, range: args.range, timeZone: args.clientTimeZone });
  const logs = await ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', args.profileId).gte('loggedAt', range.startAt).lte('loggedAt', range.endAt))
    .take(500);
  const sessions = await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', args.profileId).eq('status', 'ended').gte('startedAt', range.startAt).lte('startedAt', range.endAt))
    .order('desc')
    .take(12);
  const sessionExercises = await Promise.all(sessions.map(async session => ({
    session,
    exercises: await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .collect(),
  })));
  const exercises = await loadExerciseMap(ctx, getUniqueIds(logs.map(log => log.exerciseCatalogId)));
  const summary = summarizeTrainingWindow({
    exercises: Array.from(exercises.entries()).flatMap(([exerciseCatalogId, exercise]) => exercise ? [{
      exerciseCatalogId,
      exerciseName: exercise.name,
      isCardio: exercise.isCardio,
      mainMuscleGroups: exercise.mainMuscleGroups,
      secondaryMuscleGroups: exercise.secondaryMuscleGroups,
    }] : []),
    logs: logs.map(log => ({
      exerciseCatalogId: log.exerciseCatalogId,
      loggedAt: log.loggedAt,
      metrics: log.metrics,
      recipeKey: log.recipeKey as RecipeKey,
      setOutcome: log.setOutcomeDetails ?? null,
      source: log.source,
    })),
    now: args.clientNow,
    windowEndAt: range.endAt,
    windowStartAt: range.startAt,
  });

  return {
    title: `Training summary: ${range.label}`,
    content: [
      `Window: ${formatDateForContext(range.startAt, args.clientTimeZone)} to ${formatDateForContext(range.endAt, args.clientTimeZone)}.`,
      `${summary.activityCount} logged set${summary.activityCount === 1 ? '' : 's'} in ${range.label}.`,
      sessionExercises.length > 0 ? `Ended sessions: ${sessionExercises.map(item => {
        const names = item.exercises.slice(0, 5).map(exercise => exercise.exerciseName).join(', ');
        const durationMinutes = item.session.endedAt ? Math.max(1, Math.round(sessionDurationSeconds(item.session, item.session.endedAt) / 60)) : null;
        const started = formatDateForContext(item.session.startedAt, args.clientTimeZone);
        const ended = item.session.endedAt ? formatDateForContext(item.session.endedAt, args.clientTimeZone) : 'not ended';
        const note = formatSessionNoteForContext(item.session.userNotes);
        return `${started}-${ended}${durationMinutes ? ` (${durationMinutes} min)` : ''}${names ? `: ${names}` : ''}${note ? `; user note: ${note}` : ''}`;
      }).join('; ')}.` : null,
      summary.byExercise.length > 0 ? `Top exercises: ${summary.byExercise.slice(0, 6).map(exercise => `${exercise.exerciseName} (${exercise.setCount})`).join(', ')}.` : 'No exercises logged in this range.',
      summary.recentActivities.length > 0 ? `Recent work: ${summary.recentActivities.slice(0, 6).map(activity => `${formatDateForContext(activity.loggedAt, args.clientTimeZone)} ${activity.exerciseName} ${activity.summary}`).join('; ')}.` : null,
      summary.work.groups.length > 0 ? `Main work focus: ${summary.work.groups.slice(0, 5).map(group => `${group.label} (${group.setCount} sets)`).join(', ')}.` : null,
    ].filter(Boolean).join('\n'),
  };
}

function formatSessionNoteForContext(value: string | undefined) {
  const note = value?.trim();
  if (!note) return null;
  return note.length > 500 ? `${note.slice(0, 497)}...` : note;
}

export async function bodyweightTrendContext(ctx: QueryCtx, args: {
  clientNow: number;
  clientTimeZone?: string;
  profileId: Id<'profiles'>;
  range: ReedTimeRange;
}): Promise<ReedContextBlock> {
  const range = resolveReedTimeRange({ now: args.clientNow, range: args.range, timeZone: args.clientTimeZone });
  const points = await ctx.db
    .query('bodyMeasurements')
    .withIndex('by_profile_id_and_metric_key_and_observed_at', q => q.eq('profileId', args.profileId).eq('metricKey', 'body_weight').gte('observedAt', range.startAt).lte('observedAt', range.endAt))
    .take(200);
  const trend = buildBodyweightTrend({
    points: points.map(point => ({ observedAt: point.observedAt, unit: point.unit, value: point.value })),
    windowEndAt: range.endAt,
    windowStartAt: range.startAt,
  });

  const sortedPoints = [...points].sort((left, right) => left.observedAt - right.observedAt);
  const summaryLines = trend.latest
    ? [
        `${trend.pointCount} bodyweight point${trend.pointCount === 1 ? '' : 's'} in ${range.label}.`,
        `Latest: ${formatNumber(trend.latest.value)} ${trend.latest.unit} (${formatDateForContext(trend.latest.observedAt, args.clientTimeZone)}).`,
        trend.delta === null ? null : `Change: ${trend.delta >= 0 ? '+' : ''}${formatNumber(trend.delta)} ${trend.latest.unit}.`,
        ...bodyweightExtremesLines(sortedPoints, args.clientTimeZone),
      ].filter(Boolean)
    : [];

  return {
    title: `Bodyweight trend: ${range.label}`,
    content: summaryLines.length > 0 ? summaryLines.join('\n') : `No bodyweight entries found in ${range.label}.`,
  };
}

const BODYWEIGHT_JUMP_THRESHOLD_KG = 4;

function bodyweightExtremesLines(
  sorted: Array<{ observedAt: number; unit: string; value: number }>,
  timeZone?: string,
) {
  if (sorted.length === 0) return [];
  const formatPoint = (point: { observedAt: number; unit: string; value: number }) =>
    `${formatNumber(point.value)} ${point.unit} (${formatDateForContext(point.observedAt, timeZone)})`;
  let highIndex = 0;
  let lowIndex = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].value > sorted[highIndex].value) highIndex = i;
    if (sorted[i].value < sorted[lowIndex].value) lowIndex = i;
  }
  const highest = sorted[highIndex];
  const lowest = sorted[lowIndex];
  const lines = [`Highest: ${formatPoint(highest)}.`, `Lowest: ${formatPoint(lowest)}.`];

  const highNeighbors = [sorted[highIndex - 1], sorted[highIndex + 1]].filter((point): point is (typeof sorted)[number] => Boolean(point));
  if (highNeighbors.length > 0 && highNeighbors.every(neighbor => highest.value - neighbor.value >= BODYWEIGHT_JUMP_THRESHOLD_KG)) {
    const nextHighest = sorted.filter((_, idx) => idx !== highIndex).sort((a, b) => b.value - a.value)[0];
    const neighborText = highNeighbors.map(formatPoint).join(' and ');
    lines.push(
      `Note: highest point (${formatPoint(highest)}) jumps sharply from adjacent weigh-ins (${neighborText})${nextHighest ? `; next highest is ${formatPoint(nextHighest)}` : ''}.`,
    );
  }
  const lowNeighbors = [sorted[lowIndex - 1], sorted[lowIndex + 1]].filter((point): point is (typeof sorted)[number] => Boolean(point));
  if (lowNeighbors.length > 0 && lowNeighbors.every(neighbor => neighbor.value - lowest.value >= BODYWEIGHT_JUMP_THRESHOLD_KG)) {
    const nextLowest = sorted.filter((_, idx) => idx !== lowIndex).sort((a, b) => a.value - b.value)[0];
    const neighborText = lowNeighbors.map(formatPoint).join(' and ');
    lines.push(
      `Note: lowest point (${formatPoint(lowest)}) drops sharply from adjacent weigh-ins (${neighborText})${nextLowest ? `; next lowest is ${formatPoint(nextLowest)}` : ''}.`,
    );
  }
  return lines;
}

export async function exercisePerformanceHistoryContext(ctx: QueryCtx, args: {
  clientNow: number;
  clientTimeZone?: string;
  exerciseQuery: string;
  profileId: Id<'profiles'>;
  range: ReedTimeRange;
}): Promise<ReedContextBlock> {
  const range = resolveReedTimeRange({ now: args.clientNow, range: args.range, timeZone: args.clientTimeZone });
  const exercise = await findExercise(ctx, args.exerciseQuery, args.profileId);
  if (!exercise) {
    return { title: `Exercise history: ${args.exerciseQuery}`, content: `No matching exercise found for "${args.exerciseQuery}".` };
  }

  const logs = await ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q =>
      q.eq('profileId', args.profileId).eq('exerciseCatalogId', exercise._id).gte('loggedAt', range.startAt).lte('loggedAt', range.endAt),
    )
    .take(500);
  const workingLogs = logs.filter(log => !log.warmup);
  const topReps = maxMetric(workingLogs, 'reps');
  const topLoad = maxMetric(workingLogs, 'load') ?? maxMetric(workingLogs, 'addedLoad');
  const sessions = new Set(workingLogs.map(log => log.sessionId ?? `quick:${log._id}`));
  const recent = [...workingLogs]
    .sort((left, right) => right.loggedAt - left.loggedAt)
    .slice(0, 8)
    .map(log => `${formatDateForContext(log.loggedAt, args.clientTimeZone)} ${summarizeLogForCoaching(log.recipeKey as RecipeKey, log.metrics, log.setOutcomeDetails ?? null)}`);

  return {
    title: `${exercise.name} history: ${range.label}`,
    content: [
      `${workingLogs.length} working set${workingLogs.length === 1 ? '' : 's'} across ${sessions.size} exposure${sessions.size === 1 ? '' : 's'} in ${range.label}.`,
      topReps === null ? null : `Best reps in a set: ${formatNumber(topReps)}.`,
      topLoad === null ? null : `Heaviest load: ${formatNumber(topLoad)} kg.`,
      recent.length > 0 ? `Recent sets: ${recent.join('; ')}.` : 'No working sets found in this range.',
    ].filter(Boolean).join('\n'),
  };
}

type GoalFilter = 'all' | 'active' | 'completed' | 'missed' | 'archived';

// The tool keeps its old status words; goals now live as journey numbers and commitments that count themselves.
const COMMITMENTS_FOR: Record<GoalFilter, Array<Doc<'commitments'>['status']>> = {
  all: ['active', 'proposed', 'completed', 'partly', 'released'],
  active: ['active', 'proposed'],
  completed: ['completed'],
  missed: ['partly', 'released'],
  archived: ['released'],
};
const JOURNEY_STATES_FOR: Record<GoalFilter, Array<GoalProgress['status']>> = {
  all: ['open', 'reached', 'ended'],
  active: ['open'],
  completed: ['reached'],
  missed: ['ended'],
  archived: [],
};

/**
 * What they're working toward, counted from their logs: the number each journey tracks, and
 * commitments that count themselves. Commitments counted by hand are in Reed's memory instead.
 */
export async function trainingGoalsContext(ctx: QueryCtx, args: {
  limit?: number;
  now: number;
  profileId: Id<'profiles'>;
  status?: GoalFilter;
}): Promise<ReedContextBlock> {
  const status = args.status ?? 'all';
  const limit = Math.max(1, Math.min(args.limit ?? 30, 50));
  const goals = (await listGoalProgress(ctx, args.profileId, args.now, COMMITMENTS_FOR[status]))
    .filter(goal => goal.kind === 'commitment' || JOURNEY_STATES_FOR[status].includes(goal.status))
    .slice(0, limit);
  return { title: `Training goals (${status})`, content: formatTrainingGoalsForContext(goals, status) };
}

const GOAL_STATUS_WORDS: Record<GoalProgress['status'], string> = {
  open: 'open',
  reached: 'reached',
  ended: 'end date passed without reaching it',
  proposed: 'proposed, not started',
  active: 'running',
  completed: 'completed',
  partly: 'ended partly done',
  released: 'let go',
};

function formatTrainingGoalsForContext(goals: GoalProgress[], status: GoalFilter) {
  if (goals.length === 0) {
    return status === 'all' ? 'The user has no goals counted from their logs.' : `The user has no ${status} goals counted from their logs.`;
  }
  const header = `Goals counted from their logs, read-only: ${goals.length}. A journey's number is set or cleared on The Map; commitments are in your memory too.`;
  const lines = goals.map((goal, index) => [
    `${index + 1}. ${goal.title}`,
    goal.kind === 'journey' ? '(the number a journey tracks)' : '(commitment that counts itself)',
    `Status: ${GOAL_STATUS_WORDS[goal.status]}.`,
    `Progress: ${goal.label}.`,
    goal.endsOn ? `From ${goal.startsOn} to ${goal.endsOn}.` : `Since ${goal.startsOn}.`,
  ].join(' '));
  return [header, ...lines].join('\n');
}

const EXERCISE_CANDIDATES = 25;

/** Lowercase words without punctuation: "Pull-Up" and "pull up" both become "pull up". */
export function normalizeExerciseName(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Everyone's exercises, and the ones this person made. */
export function canUseExercise(row: Doc<'exerciseCatalog'>, profileId: Id<'profiles'> | undefined) {
  return row.ownerId === undefined || row.ownerId === profileId;
}

/**
 * The exercise a name refers to. Full-text search only returns candidates (its first hit for
 * "Pull-Up" is "Explosive Pull-Up"), so they are ranked here: an exact name, an exact alias, the
 * same words without punctuation, then something this person actually logs, then the shortest
 * name that starts with the words, then search order.
 */
export async function findExercise(ctx: QueryCtx, query: string, profileId?: Id<'profiles'>) {
  const trimmed = query.trim();
  const normalized = normalizeExerciseName(trimmed);
  if (!normalized) return null;
  const searchResults = await ctx.db
    .query('exerciseCatalog')
    .withSearchIndex('search_text', q => q.search('searchText', normalized).eq('isSupportedInLiveSession', true))
    .take(EXERCISE_CANDIDATES);
  // An exact name can rank below longer names in search; look it up directly as typed and in title case.
  const titleCase = trimmed.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_match, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`);
  const direct = await Promise.all([...new Set([trimmed, titleCase])].map(name => ctx.db
    .query('exerciseCatalog')
    .withIndex('by_supported_in_live_session_and_name', q => q.eq('isSupportedInLiveSession', true).eq('name', name))
    .first()));
  const candidates = [...direct.filter((row): row is Doc<'exerciseCatalog'> => row !== null), ...searchResults]
    .filter(row => canUseExercise(row, profileId))
    .filter((row, index, rows) => rows.findIndex(other => other._id === row._id) === index);

  const lower = trimmed.toLowerCase();
  const compact = normalized.replace(/ /g, '');
  const byName = candidates.find(row => row.name.toLowerCase() === lower);
  if (byName) return byName;
  const byAlias = candidates.find(row => row.aliases.some(alias => alias.toLowerCase() === lower));
  if (byAlias) return byAlias;
  const sameWords = candidates.find(row => [row.name, ...row.aliases].some(name => {
    const words = normalizeExerciseName(name);
    return words === normalized || words.replace(/ /g, '') === compact;
  }));
  if (sameWords) return sameWords;

  // Past this point a candidate must have a word starting with each word asked for, so "pull up"
  // never resolves to an upright row just because they log one.
  const tokens = normalized.split(' ');
  const relevant = candidates.filter(row => {
    const words = [row.name, ...row.aliases].map(normalizeExerciseName).join(' ').split(' ');
    return tokens.every(token => words.some(word => word.startsWith(token)));
  });
  if (profileId && relevant.length > 0) {
    const used = await recentUse(ctx, profileId, relevant);
    if (used) return used;
  }
  const startsWith = relevant
    .filter(row => normalizeExerciseName(row.name).startsWith(normalized))
    .sort((left, right) => left.name.length - right.name.length)[0];
  if (startsWith) return startsWith;
  if (relevant[0]) return relevant[0];

  const supported = (await ctx.db
    .query('exerciseCatalog')
    .withIndex('by_supported_in_live_session', q => q.eq('isSupportedInLiveSession', true))
    .take(200)).filter(row => canUseExercise(row, profileId));
  // No candidate has every word (often a spelling without spaces, "pullup", or an alias search
  // doesn't index): same letters first, then the shortest name containing them.
  const letters = (name: string) => normalizeExerciseName(name).replace(/ /g, '');
  const names = (exercise: Doc<'exerciseCatalog'>) => [exercise.name, ...exercise.aliases];
  return supported.find(exercise => names(exercise).some(name => letters(name) === compact))
    ?? supported
      .filter(exercise => names(exercise).some(name => normalizeExerciseName(name).includes(normalized) || letters(name).includes(compact)))
      .sort((left, right) => left.name.length - right.name.length)[0]
    // Nothing contains every word (a typo): search's best guess, as before.
    ?? candidates[0]
    ?? null;
}

const RECENT_USE_WINDOW_MS = 90 * 86_400_000;
const RECENT_USE_CAP = 100;

/**
 * Of these exercises, the one this person did most in their last 90 days of logging (ties go to
 * the most recent), or null if they logged none of them. Recency alone would pick whatever came
 * last in their latest workout.
 */
async function recentUse(ctx: QueryCtx, profileId: Id<'profiles'>, rows: Doc<'exerciseCatalog'>[]) {
  const latest = await Promise.all(rows.map(async row => (await ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', row._id))
    .order('desc')
    .first())?.loggedAt ?? 0));
  const newest = Math.max(...latest);
  if (newest <= 0) return null;
  const since = newest - RECENT_USE_WINDOW_MS;
  const scored = await Promise.all(rows.map(async (row, index) => ({
    row,
    at: latest[index],
    count: latest[index] < since ? 0 : (await ctx.db
      .query('activityLogs')
      .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', row._id).gte('loggedAt', since))
      .take(RECENT_USE_CAP)).length,
  })));
  return scored.filter(entry => entry.count > 0).sort((a, b) => b.count - a.count || b.at - a.at)[0]?.row ?? null;
}

export async function loadExerciseMap(ctx: QueryCtx, ids: Id<'exerciseCatalog'>[]) {
  const entries = await Promise.all(ids.map(async id => [id, await ctx.db.get(id)] as const));
  return new Map(entries);
}

function getUniqueIds(ids: Id<'exerciseCatalog'>[]) {
  return Array.from(new Set(ids));
}

function maxMetric(logs: Array<{ metrics: Record<string, number> }>, key: string) {
  let max: number | null = null;
  for (const log of logs) {
    const value = log.metrics[key];
    if (typeof value === 'number' && Number.isFinite(value)) max = max === null ? value : Math.max(max, value);
  }
  return max;
}

export function summarizeLogForCoaching(
  recipeKey: RecipeKey,
  metrics: Record<string, number>,
  setOutcome: Parameters<typeof formatSetOutcomeDetails>[0],
) {
  const baseSummary = summarizeMetrics(recipeKey, metrics);
  const outcomeDetails = formatSetOutcomeDetails(setOutcome, metrics);
  return outcomeDetails ? `${baseSummary} (${outcomeDetails})` : baseSummary;
}

function formatDateForContext(timestamp: number, timeZone?: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone && timeZone.length <= 80 ? { timeZone } : {}),
  });
  return formatter.format(new Date(timestamp));
}

function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
