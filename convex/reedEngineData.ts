import { ConvexError, v, type Infer } from 'convex/values';
import { internalQuery, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { localDayNumber, normalizeTimeZone, getLocalParts } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { getActiveThread, isInternalArtifactMessage, loadRecentAppTimeline, photoLines, TIMELINE_ENDED_SESSIONS, toEngineMessage } from './reed';
import { resolveReedTimeRange, type ResolvedReedTimeRange } from './reedContextTime';
import {
  bodyweightTrendContext,
  exercisePerformanceHistoryContext,
  canUseExercise,
  findExercise, normalizeExerciseName,
  summarizeLogForCoaching,
  summarizeTrainingWindowContext,
  trainingGoalsContext,
} from './reedTrainingContext';
import { describeExercises } from './reedExercises';
import { sessionDurationSeconds } from '../domains/workout/session-duration';
import { calculatePersonalRecords, calculateRecordHighlights } from '../domains/trainingKnowledge/personalRecords';
import type { RecipeKey } from '../domains/workout/recipes';
import { consistency, exerciseFrequency, intensityBySetOrder, sessionTimes, weeklyLoad, type AnalysisSession, type AnalysisSet } from '../reed-engine/analysis/training';
import { momentumLines } from '../reed-engine/analysis/momentum';
import { regionOfMuscles, stateLines, STATE_WINDOW_DAYS } from '../reed-engine/analysis/state';
import { DEFAULT_AGREEMENT } from '../reed-engine/prompts/agreement';
import type { CoachingAgreement, PersonMemory } from '../reed-engine/core/types';
import { MAX_ACTIVE_COMMITMENTS, RECENTLY_RESOLVED_DAYS, type CommitmentRecord } from '../reed-engine/commitments';
import { beliefAsNote } from './beliefs';
import { readOpenQuestions, recallQuestions } from './questions';
import { loadActivityEvidence } from './evidence';
import { loadPersonModel } from './personModels';
import { withCount } from './commitments';
import { journeyTargetProgress } from './countedProgress';
import { kindOfBelief, scoreFromConfidence, strengthOfJourneyStatus } from './memoryModelValues';

// Read-only data behind the engine's tools and context. Every query is scoped to one profile and
// bounded, so a model can ask for anything here without reaching other people or unbounded reads.

const MAX_ANALYSIS_SETS = 4_000;
const MAX_ANALYSIS_SESSIONS = 400;
const MAX_SESSION_SETS = 400;

const rangeValidator = v.object({ from: v.string(), to: v.string() });

export const dataRequestValidator = v.union(
  v.object({ tool: v.literal('summarize'), range: rangeValidator }),
  v.object({ tool: v.literal('listSessions'), range: rangeValidator, limit: v.number(), cursor: v.optional(v.union(v.string(), v.null())) }),
  v.object({ tool: v.literal('getSession'), sessionId: v.string() }),
  v.object({ tool: v.literal('listSets'), range: rangeValidator, exercise: v.optional(v.string()), includeWarmups: v.boolean(), limit: v.number(), cursor: v.optional(v.union(v.string(), v.null())) }),
  v.object({ tool: v.literal('analyze'), metric: v.string(), range: rangeValidator, exercise: v.optional(v.string()) }),
  v.object({ tool: v.literal('exerciseHistory'), exercise: v.string(), range: rangeValidator }),
  v.object({ tool: v.literal('bodyweight'), range: rangeValidator }),
  v.object({ tool: v.literal('goals'), status: v.union(v.literal('all'), v.literal('active'), v.literal('completed'), v.literal('missed'), v.literal('archived')) }),
  v.object({ tool: v.literal('searchExercises'), query: v.string(), limit: v.number() }),
);

export type DataRequest = Infer<typeof dataRequestValidator>;

export const runDataTool = internalQuery({
  args: { profileId: v.id('profiles'), now: v.number(), request: dataRequestValidator },
  handler: async (ctx, { profileId, now, request }): Promise<unknown> => {
    const timeZone = await loadProfileTimeZone(ctx, profileId);
    const scope = { profileId, clientNow: now, clientTimeZone: timeZone };
    const between = (range: { from: string; to: string }) => ({ preset: 'between' as const, ...range });
    switch (request.tool) {
      case 'summarize': {
        const block = await summarizeTrainingWindowContext(ctx, { ...scope, range: between(request.range) });
        const window = resolveRange(now, timeZone, request.range);
        const activities = await loadActivityEvidence(ctx, profileId, window.startAt, window.endAt, 50);
        return {
          title: block.title,
          summary: block.content,
          ...(activities.length ? { otherActivities: activities.map(activity => activityLine(activity, timeZone)) } : {}),
          note: 'Set counts here stop at 500; use analyze_training for long periods. otherActivities are things they did outside the logger and told you about.',
        };
      }
      case 'exerciseHistory': {
        const block = await exercisePerformanceHistoryContext(ctx, { ...scope, exerciseQuery: request.exercise, range: between(request.range) });
        const window = resolveRange(now, timeZone, request.range);
        const exercise = window.clampedFrom ? await findExercise(ctx, request.exercise, profileId) : null;
        return { title: block.title, history: block.content, coverage: await historyCoverage(ctx, profileId, window, exercise?._id) };
      }
      case 'bodyweight': {
        const block = await bodyweightTrendContext(ctx, { ...scope, range: between(request.range) });
        return { title: block.title, trend: block.content };
      }
      case 'goals': {
        const block = await trainingGoalsContext(ctx, { profileId, now, status: request.status });
        return { title: block.title, goals: block.content };
      }
      case 'listSessions':
        return await listSessions(ctx, profileId, timeZone, now, request.range, request.limit, request.cursor ?? null);
      case 'getSession':
        return await getSession(ctx, profileId, timeZone, request.sessionId);
      case 'listSets':
        return await listSets(ctx, profileId, timeZone, now, request);
      case 'analyze':
        return await analyze(ctx, profileId, timeZone, now, request.metric, request.range, request.exercise);
      case 'searchExercises':
        return await searchExercises(ctx, profileId, request.query, request.limit);
    }
  },
});

function resolveRange(now: number, timeZone: string, range: { from: string; to: string }) {
  return resolveReedTimeRange({ now, timeZone, range: { preset: 'between', ...range } });
}

/**
 * When the asked-for start was earlier than one read allows (the range was clamped), whether
 * anything older is logged at all, so Reed knows there is nothing more to dig for.
 */
async function historyCoverage(ctx: QueryCtx, profileId: Id<'profiles'>, window: ResolvedReedTimeRange, exerciseId?: Id<'exerciseCatalog'>) {
  if (!window.clampedFrom) return undefined;
  const older = exerciseId
    ? await ctx.db.query('activityLogs').withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', exerciseId).lt('loggedAt', window.startAt)).first()
    : await ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).lt('loggedAt', window.startAt)).first();
  const coveredFrom = window.label.slice(0, 10);
  return older
    ? { requestedFrom: window.clampedFrom, coveredFrom, hasEarlierLogs: true, coversAllHistory: false, note: `Older logs exist before ${coveredFrom}; ask for an earlier range separately.` }
    : { requestedFrom: window.clampedFrom, coveredFrom, hasEarlierLogs: false, coversAllHistory: true, note: `Nothing is logged before ${coveredFrom}, so this covers their whole history.` };
}

function localStamp(timestamp: number, timeZone: string) {
  const parts = getLocalParts(timestamp, timeZone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

async function listSessions(ctx: QueryCtx, profileId: Id<'profiles'>, timeZone: string, now: number, range: { from: string; to: string }, limit: number, cursor: string | null) {
  const window = resolveRange(now, timeZone, range);
  const page = await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', profileId).eq('status', 'ended').gte('startedAt', window.startAt).lte('startedAt', window.endAt))
    .order('desc')
    .paginate({ numItems: Math.max(1, Math.min(50, Math.floor(limit))), cursor });
  const sessions = await Promise.all(page.page.map(async session => {
    const exercises = await ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(40);
    const sets = await ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).take(300);
    return {
      sessionId: session._id,
      started: localStamp(session.startedAt, timeZone),
      minutes: session.endedAt ? Math.max(1, Math.round(sessionDurationSeconds(session, session.endedAt) / 60)) : null,
      exercises: exercises.map(exercise => ({ name: exercise.exerciseName, sets: sets.filter(set => set.sessionExerciseId === exercise._id && !set.warmup).length })),
      workingSets: sets.filter(set => !set.warmup).length,
      note: session.userNotes?.trim().slice(0, 300) || undefined,
    };
  }));
  return { window: window.label, sessions, nextCursor: page.isDone ? null : page.continueCursor };
}

async function getSession(ctx: QueryCtx, profileId: Id<'profiles'>, timeZone: string, sessionId: string) {
  const id = ctx.db.normalizeId('liveSessions', sessionId);
  const session = id ? await ctx.db.get(id) : null;
  if (!session || session.profileId !== profileId) return { error: 'No workout with that id.' };
  const exercises = await ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(40);
  const sets = await ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).take(MAX_SESSION_SETS + 1);
  return {
    sessionId: session._id,
    status: session.status,
    truncated: sets.length > MAX_SESSION_SETS ? `Only the first ${MAX_SESSION_SETS} sets are shown.` : undefined,
    started: localStamp(session.startedAt, timeZone),
    minutes: session.endedAt ? Math.max(1, Math.round(sessionDurationSeconds(session, session.endedAt) / 60)) : null,
    note: session.userNotes?.trim() || undefined,
    exercises: exercises.map(exercise => ({
      name: exercise.exerciseName,
      sets: sets
        .filter(set => set.sessionExerciseId === exercise._id)
        .sort((a, b) => a.setNumber - b.setNumber)
        .map(set => ({ at: localStamp(set.loggedAt, timeZone), warmup: set.warmup || undefined, set: summarizeLogForCoaching(set.recipeKey as RecipeKey, set.metrics, set.setOutcomeDetails ?? null), restSeconds: set.restSeconds })),
    })),
  };
}

async function listSets(ctx: QueryCtx, profileId: Id<'profiles'>, timeZone: string, now: number, request: { range: { from: string; to: string }; exercise?: string; includeWarmups: boolean; limit: number; cursor?: string | null }) {
  const window = resolveRange(now, timeZone, request.range);
  const numItems = Math.max(1, Math.min(300, Math.floor(request.limit)));
  let exercise: Doc<'exerciseCatalog'> | null = null;
  if (request.exercise) {
    exercise = await findExercise(ctx, request.exercise, profileId);
    if (!exercise) return { error: `No exercise matching "${request.exercise}".` };
  }
  const query = exercise
    ? ctx.db.query('activityLogs').withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', exercise!._id).gte('loggedAt', window.startAt).lte('loggedAt', window.endAt))
    : ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).gte('loggedAt', window.startAt).lte('loggedAt', window.endAt));
  // Warm-ups are filtered while paging, so a page of working sets isn't emptied afterwards.
  const filtered = request.includeWarmups ? query : query.filter(q => q.eq(q.field('warmup'), false));
  const page = await filtered.order('asc').paginate({ numItems, cursor: request.cursor ?? null });
  const names = await exerciseNames(ctx, page.page.map(set => set.exerciseCatalogId));
  return {
    window: window.label,
    exercise: exercise?.name,
    sets: page.page.map(set => ({
      at: localStamp(set.loggedAt, timeZone),
      exercise: names.get(set.exerciseCatalogId) ?? 'Unknown',
      sessionId: set.sessionId ?? null,
      setNumber: set.setNumber,
      warmup: set.warmup || undefined,
      metrics: set.metrics,
      effectiveLoadKg: set.derivedEffectiveLoadKg,
      summary: summarizeLogForCoaching(set.recipeKey as RecipeKey, set.metrics, set.setOutcomeDetails ?? null),
    })),
    nextCursor: page.isDone ? null : page.continueCursor,
  };
}

async function exerciseNames(ctx: QueryCtx, ids: Id<'exerciseCatalog'>[]) {
  const unique = [...new Set(ids)];
  const rows = await Promise.all(unique.map(id => ctx.db.get(id)));
  return new Map(unique.map((id, index) => [id, rows[index]?.name ?? 'Unknown']));
}

async function analyze(ctx: QueryCtx, profileId: Id<'profiles'>, timeZone: string, now: number, metric: string, range: { from: string; to: string }, exerciseQuery?: string) {
  const window = resolveRange(now, timeZone, range);
  const zone = normalizeTimeZone(timeZone);
  let exercise: Doc<'exerciseCatalog'> | null = null;
  if (exerciseQuery) {
    exercise = await findExercise(ctx, exerciseQuery, profileId);
    if (!exercise) return { error: `No exercise matching "${exerciseQuery}".` };
  }
  // Newest first: when a long period is more than one read allows, the recent part is what counts.
  const allSessions = await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', profileId).eq('status', 'ended').gte('startedAt', window.startAt).lte('startedAt', window.endAt))
    .order('desc')
    .take(MAX_ANALYSIS_SESSIONS);
  const logQuery = exercise
    ? ctx.db.query('activityLogs').withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', exercise!._id).gte('loggedAt', window.startAt).lte('loggedAt', window.endAt))
    : ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).gte('loggedAt', window.startAt).lte('loggedAt', window.endAt));
  const logs = (await logQuery.order('desc').take(MAX_ANALYSIS_SETS)).reverse();
  // With an exercise, only the sessions where it was done.
  const cohort = exercise ? new Set(logs.map(log => log.sessionId).filter(Boolean)) : null;
  const sessionRows = (cohort ? allSessions.filter(session => cohort.has(session._id)) : allSessions).reverse();
  const names = await exerciseNames(ctx, logs.map(log => log.exerciseCatalogId));
  const sessions: AnalysisSession[] = sessionRows.map(session => ({
    id: session._id,
    startedAt: session.startedAt,
    endedAt: session.endedAt ?? null,
    minutes: session.endedAt ? sessionDurationSeconds(session, session.endedAt) / 60 : null,
  }));
  const sets: AnalysisSet[] = logs.map(log => ({
    at: log.loggedAt,
    sessionId: log.sessionId ?? null,
    exercise: names.get(log.exerciseCatalogId) ?? 'Unknown',
    warmup: log.warmup,
    loadKg: log.derivedEffectiveLoadKg ?? numberOrNull(log.metrics.load) ?? numberOrNull(log.metrics.addedLoad),
    reps: numberOrNull(log.metrics.reps),
    rpe: numberOrNull(log.metrics.rpe),
  }));
  // Activities they told Reed about count as active days and load, unless one exercise was asked about.
  const activities = exercise ? [] : await loadActivityEvidence(ctx, profileId, window.startAt, window.endAt);
  const activitySessions: AnalysisSession[] = activities.map(activity => ({ id: `evidence:${activity._id}`, startedAt: activity.observedAt, endedAt: null, minutes: activity.durationMinutes ?? null }));
  const local = (timestamp: number) => {
    const day = localDayNumber(timestamp, zone);
    return { day, weekday: (new Date(day * 86_400_000).getUTCDay() + 6) % 7, hour: getLocalParts(timestamp, zone).hour };
  };
  const earliestRead = Math.max(logs.length >= MAX_ANALYSIS_SETS ? logs[0]?.loggedAt ?? 0 : 0, allSessions.length >= MAX_ANALYSIS_SESSIONS ? allSessions.at(-1)?.startedAt ?? 0 : 0);
  const truncated = earliestRead
    ? `The period has more data than one read allows. Results cover ${localStamp(earliestRead, zone).slice(0, 10)} onwards; ask for an earlier range separately.` : undefined;
  const coverage = await historyCoverage(ctx, profileId, window, exercise?._id);
  const header = { metric, window: window.label, exercise: exercise?.name, sessions: sessions.length, workingSets: sets.filter(set => !set.warmup).length, truncated, ...(coverage ? { coverage } : {}) };
  const withActivities = activitySessions.length ? { otherActivities: activities.map(activity => activityLine(activity, zone)) } : {};
  switch (metric) {
    case 'weekly_load': return { ...header, ...weeklyLoad([...sessions, ...activitySessions], sets, local), ...withActivities };
    case 'session_times': return { ...header, ...sessionTimes(sessions, local) };
    case 'intensity_by_set_order': return { ...header, ...intensityBySetOrder(sets) };
    case 'exercise_frequency': return { ...header, exercises: exerciseFrequency(sets, local) };
    case 'consistency': return { ...header, ...consistency([...sessions, ...activitySessions], sets, local, { startDay: localDayNumber(window.startAt, zone), endDay: localDayNumber(window.endAt, zone) }, localDayNumber(now, zone)), ...withActivities };
    case 'personal_records': {
      const records = calculatePersonalRecords({ activities: logs.map(log => ({
        activityLogId: log._id,
        derivedEffectiveLoadKg: log.derivedEffectiveLoadKg ?? null,
        exerciseCatalogId: log.exerciseCatalogId,
        exerciseName: names.get(log.exerciseCatalogId) ?? 'Unknown',
        loggedAt: log.loggedAt,
        metrics: log.metrics,
        profileId: log.profileId,
        recipeKey: log.recipeKey,
        sessionId: log.sessionId ?? null,
        warmup: log.warmup,
      })) });
      return {
        ...header,
        records: calculateRecordHighlights({ limit: 15, records }).map(record => ({ exercise: record.exerciseName, record: record.label, value: record.summary, when: localStamp(record.evidence.loggedAt, zone).slice(0, 10) })),
      };
    }
    default: throw new ConvexError(`Unknown analysis "${metric}".`);
  }
}

/** One activity they told Reed about, as a line for a tool result. */
function activityLine(activity: Doc<'evidence'>, timeZone: string) {
  return [
    localStamp(activity.observedAt, timeZone).slice(0, 10),
    activity.title,
    activity.durationMinutes ? `${activity.durationMinutes} min` : null,
    `${activity.perceivedLoad} load`,
    activity.bodyRegions.length ? `worked ${activity.bodyRegions.join(', ')}` : null,
    activity.status === 'corrected' ? 'corrected by them' : null,
  ].filter(Boolean).join(', ');
}

function numberOrNull(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function searchExercises(ctx: QueryCtx, profileId: Id<'profiles'>, query: string, limit: number) {
  const text = query.trim().toLowerCase();
  if (!text) return { exercises: [] };
  const rows = (await ctx.db
    .query('exerciseCatalog')
    .withSearchIndex('search_text', q => q.search('searchText', text).eq('isSupportedInLiveSession', true))
    .take(Math.max(1, Math.min(20, Math.floor(limit))))).filter(row => canUseExercise(row, profileId));
  const named = rows.some(row => normalizeExerciseName(row.name) === normalizeExerciseName(query));
  return {
    exercises: await describeExercises(ctx, profileId, rows),
    ...(named ? {} : { note: `Nothing is called "${query.trim()}". If none of these is what they mean, make it with make_exercise.` }),
  };
}

const JOURNAL_DAYS_IN_CONTEXT = 14;
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function localIso(timestamp: number, zone: string) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date(timestamp));
}

const PROPOSED_IN_CONTEXT = 3;
const RESOLVED_PER_STATUS_IN_CONTEXT = 3;

/**
 * Their commitments for Reed's context: what is running, what is waiting on a yes, and the newest
 * resolved ones of each outcome from the last two weeks (for one calm line on return, or the proof).
 */
async function readCommitments(ctx: QueryCtx, profileId: Id<'profiles'>, now: number, zone: string): Promise<CommitmentRecord[]> {
  const byStatus = (status: Doc<'commitments'>['status'], take: number) => ctx.db.query('commitments')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', status)).order('desc').take(take);
  const [active, proposed, completed, partly, released] = await Promise.all([
    byStatus('active', MAX_ACTIVE_COMMITMENTS),
    byStatus('proposed', PROPOSED_IN_CONTEXT),
    byStatus('completed', RESOLVED_PER_STATUS_IN_CONTEXT),
    byStatus('partly', RESOLVED_PER_STATUS_IN_CONTEXT),
    byStatus('released', RESOLVED_PER_STATUS_IN_CONTEXT),
  ]);
  const since = now - (RECENTLY_RESOLVED_DAYS + 1) * 86_400_000;
  const resolved = [...completed, ...partly, ...released].filter(row => (row.resolvedAt ?? 0) >= since);
  // Open ones that count themselves are counted from their logs now.
  const counted = await Promise.all([...active, ...proposed].map(row => withCount(ctx, row, now, zone)));
  return [...counted, ...resolved].map(row => ({
    title: row.title,
    finishLine: row.finishLine,
    dose: row.dose,
    completedCount: row.completedCount,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    reserveSkips: row.reserveSkips,
    usedSkips: row.usedSkips,
    status: row.status,
    ...(row.targetCount !== undefined ? { targetCount: row.targetCount } : {}),
    ...(row.woop ? { woop: row.woop } : {}),
    ...(row.leverUsed ? { leverUsed: row.leverUsed } : {}),
    ...(row.resolutionSummary ? { resolutionSummary: row.resolutionSummary } : {}),
    ...(row.resolvedAt !== undefined ? { resolvedAt: row.resolvedAt } : {}),
    ...(row.rule ? { countsItself: true } : {}),
    ...(row.experiment ? { experiment: row.experiment } : {}),
  }));
}

/** What Reed carries about a person every turn: current notes, his picture, journeys, commitments, recent journal. */
export async function readMemory(ctx: QueryCtx, profileId: Id<'profiles'>, now: number): Promise<PersonMemory> {
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  const today = localIso(now, zone);
  const firstJournalDay = localIso(now - JOURNAL_DAYS_IN_CONTEXT * 86_400_000, zone);
  const readJournal = () => ctx.db.query('reedJournalEntries').withIndex('by_profile_id_and_day', q => q.eq('profileId', profileId).gte('day', firstJournalDay)).take(JOURNAL_DAYS_IN_CONTEXT + 1);
  const journalLines = (journal: Doc<'reedJournalEntries'>[]) => journal.map(entry => ({ day: entry.day, weekday: WEEKDAY_NAMES[new Date(`${entry.day}T12:00:00Z`).getUTCDay()], text: entry.text }));

  const [person, active, past, journeys, journal, commitments, questions] = await Promise.all([
    loadPersonModel(ctx, profileId),
    ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(150),
    ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'past')).take(500),
    ctx.db.query('journeys').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').take(12),
    readJournal(),
    readCommitments(ctx, profileId, now, zone),
    readOpenQuestions(ctx, profileId, now, zone),
  ]);
  // The number a journey tracks, counted from their logs ("Number: Bench 100 kg, at 92.5 / 100 kg").
  const targets = new Map(await Promise.all(journeys.flatMap(journey => journey.target && journey.status !== 'archived' ? [journeyTargetProgress(ctx, profileId, journey.target, zone, now).then(progress =>
    [journey._id, `Number: ${progress.title}, at ${progress.label}${progress.reached ? ' (reached)' : progress.ended ? ` (end date ${progress.endsOn} passed)` : progress.endsOn ? ` by ${progress.endsOn}` : ''}.`] as const)] : [])));
  // Short-lived beliefs whose day has passed are history already, even before cleanup marks them.
  const current = active.filter(belief => !belief.until || belief.until >= today);
  const summary = person?.summary.trim() || null;
  const own = person?.editedByPerson ? { values: person.values, howToTalk: person.howToTalk, constraints: person.constraints, levers: person.levers } : {};
  return {
    notes: current.map(beliefAsNote),
    pastNoteCount: past.length + active.length - current.length,
    mentalModel: summary,
    mentalModelUpdatedOn: summary && person ? localIso(person.updatedAt, zone) : null,
    mentalModelRevisions: person?.sourceRevision ?? 0,
    journeys: journeys.map(journey => ({
      key: journey.slug,
      title: journey.title,
      status: journey.status,
      strength: strengthOfJourneyStatus(journey.status),
      confidence: scoreFromConfidence(journey.confidence),
      summary: [journey.beliefLine, journey.limiter ? `Limiter: ${journey.limiter}.` : null, journey.trackingMetric ? `Tracked by: ${journey.trackingMetric}.` : null, targets.get(journey._id) ?? null].filter(Boolean).join(' '),
      ...(journey.proposedStatus ? { proposedStatus: journey.proposedStatus } : {}),
      updatedAt: journey.updatedAt,
    })),
    journal: journalLines(journal),
    commitments,
    ...(questions.length ? { questions } : {}),
    ...(Object.values(own).some(Boolean) ? { inTheirWords: own } : {}),
  };
}

/** Looking back: past notes, questions and ruled-out explanations, and journal days by words; or journal days in a date range. */
export const recall = internalQuery({
  args: { profileId: v.id('profiles'), query: v.optional(v.string()), from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, { profileId, query, from, to }) => {
    const words = query?.trim();
    const searchPast = async () => {
      if (!words) return [];
      const rows = await ctx.db.query('beliefs').withSearchIndex('search_text', q => q.search('statement', words).eq('profileId', profileId).eq('status', 'past')).take(15);
      return rows.map(belief => ({ key: belief.key, kind: kindOfBelief(belief), text: belief.statement, until: belief.until, why: belief.retiredReason, lastConfirmed: belief.asOf }));
    };
    const [pastNotes, questions, matchingDays, rangeDays] = await Promise.all([
      searchPast(),
      words ? recallQuestions(ctx, profileId, words) : Promise.resolve(null),
      words ? ctx.db.query('reedJournalEntries').withSearchIndex('search_text', q => q.search('text', words).eq('profileId', profileId)).take(10) : Promise.resolve([]),
      from || to ? ctx.db.query('reedJournalEntries').withIndex('by_profile_id_and_day', q => q.eq('profileId', profileId).gte('day', from ?? '0000-00-00').lte('day', to ?? '9999-12-31')).take(31) : Promise.resolve([]),
    ]);
    const days = new Map([...matchingDays, ...rangeDays].map(entry => [entry.day, entry.text]));
    return {
      pastNotes,
      ...(questions?.questions.length ? { questions: questions.questions } : {}),
      ...(questions?.ruledOut.length ? { ruledOut: questions.ruledOut } : {}),
      journal: [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([day, text]) => ({ day, text })),
      note: !words && !from && !to ? 'Give words to search for, or a date range.' : undefined,
    };
  },
});

/** What a reply needs besides the conversation: memory, rhythm, state and how they want to be coached. */
export const loadTurnExtras = internalQuery({
  args: { profileId: v.id('profiles'), now: v.number() },
  handler: async (ctx, { profileId, now }) => {
    const [memory, { momentum, state }, agreement] = await Promise.all([readMemory(ctx, profileId, now), readState(ctx, profileId, now), readAgreement(ctx, profileId)]);
    return { memory, momentum, state, agreement };
  },
});

export const loadMemory = internalQuery({
  args: { profileId: v.id('profiles'), now: v.optional(v.number()) },
  handler: async (ctx, { profileId, now }) => await readMemory(ctx, profileId, now ?? Date.now()),
});

/** Sets read for the state summary; a heavier twelve weeks than this leaves the oldest sets uncounted. */
const MAX_STATE_SETS = 3_000;
/** A workout longer than this was most likely left running; its time is not counted. */
const MAX_COUNTED_WORKOUT_MINUTES = 360;

/**
 * Their rhythm (days since, weekly average, gaps, streaks) and their state (load against their
 * usual, what they said lately, bodyweight direction), from the last twelve weeks of logs, the
 * activities they told Reed about, and weigh-ins. Bounded reads, no model calls.
 */
export async function readState(ctx: QueryCtx, profileId: Id<'profiles'>, now: number): Promise<{ momentum: string[]; state: string[] }> {
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  const from = now - STATE_WINDOW_DAYS * 86_400_000;
  const [sessions, active, logs, activities, weights, older] = await Promise.all([
    ctx.db.query('liveSessions').withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', profileId).eq('status', 'ended').gte('startedAt', from).lte('startedAt', now)).order('desc').take(300),
    ctx.db.query('liveSessions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).first(),
    ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).gte('loggedAt', from).lte('loggedAt', now)).order('desc').take(MAX_STATE_SETS),
    loadActivityEvidence(ctx, profileId, from, now),
    ctx.db.query('bodyMeasurements').withIndex('by_profile_id_and_metric_key_and_observed_at', q => q.eq('profileId', profileId).eq('metricKey', 'body_weight').gte('observedAt', from).lte('observedAt', now)).take(200),
    ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q => q.eq('profileId', profileId).lt('loggedAt', from)).first(),
  ]);
  const day = (timestamp: number) => localDayNumber(timestamp, zone);
  const today = day(now);
  const catalog = await Promise.all([...new Set(logs.map(log => log.exerciseCatalogId))].map(id => ctx.db.get(id)));
  const regions = new Map(catalog.flatMap(row => row ? [[row._id, regionOfMuscles(row.mainMuscleGroups)] as const] : []));
  const working = logs.filter(log => !log.warmup);
  const minutesOf = (session: Doc<'liveSessions'>) => {
    const minutes = session.endedAt ? sessionDurationSeconds(session, session.endedAt) / 60 : 0;
    return minutes > 0 && minutes <= MAX_COUNTED_WORKOUT_MINUTES ? minutes : null;
  };
  // The newest workouts' notes are in the app timeline already.
  const shownInTimeline = new Set(sessions.slice(0, TIMELINE_ENDED_SESSIONS).map(session => session._id));

  // A wakeboarding afternoon they told Reed about is an active day like a logged session, and a
  // workout in progress counts as today even before its first set.
  const activeDays = [
    ...sessions.map(session => day(session.startedAt)),
    ...(active ? [day(active.startedAt)] : []),
    ...logs.filter(log => log.source === 'quick_log').map(log => day(log.loggedAt)),
    ...activities.map(activity => day(activity.observedAt)),
  ];
  const state = stateLines({
    today,
    workouts: [...sessions.map(session => ({ day: day(session.startedAt), minutes: minutesOf(session) })), ...(active ? [{ day: day(active.startedAt), minutes: null }] : [])],
    sets: working.map(log => ({ day: day(log.loggedAt), region: regions.get(log.exerciseCatalogId) ?? null })),
    setsCompleteFrom: logs.length < MAX_STATE_SETS ? day(from) : day(logs.at(-1)!.loggedAt) + 1,
    loggedBefore: older !== null,
    activities: activities.map(activity => ({ day: day(activity.observedAt), title: activity.title, minutes: activity.durationMinutes ?? null, load: activity.perceivedLoad ?? null, regions: activity.bodyRegions, summary: activity.summary })),
    workoutNotes: sessions.flatMap(session => session.userNotes?.trim() && !shownInTimeline.has(session._id) ? [{ day: day(session.startedAt), text: session.userNotes }] : []),
    weights: weights.filter(point => point.unit === 'kg').map(point => ({ day: day(point.observedAt), kg: point.value })),
  });
  return { momentum: momentumLines(activeDays, today), state };
}

/** How they asked to be coached. Before they set it, onboarding's push answer seeds it. */
export async function readAgreement(ctx: QueryCtx, profileId: Id<'profiles'>): Promise<CoachingAgreement> {
  const row = await ctx.db.query('coachingAgreements').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
  if (row) {
    const step = <T extends number>(value: number, max: T) => Math.max(0, Math.min(max, Math.round(value))) as 0 | T;
    return { push: step(row.push, 3) as CoachingAgreement['push'], language: row.language, depth: step(row.depth, 2) as CoachingAgreement['depth'], warmth: step(row.warmth, 2) as CoachingAgreement['warmth'], checkIns: step(row.checkIns, 2) as CoachingAgreement['checkIns'], ownWords: row.ownWords ?? null, setByPerson: true };
  }
  const training = await ctx.db.query('trainingProfiles').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
  const push = training?.onboarding.push;
  return { ...DEFAULT_AGREEMENT, push: push === 0 ? 0 : push === 2 ? 2 : 1 };
}

/** Context for turns where Reed speaks first or works in the background: no new user message. */
export const loadPersonContext = internalQuery({
  args: { profileId: v.id('profiles'), now: v.number() },
  handler: async (ctx, { profileId, now }) => {
    const profile = await ctx.db.get(profileId);
    if (!profile) throw new ConvexError('Profile not found.');
    const thread = await getActiveThread(ctx, profileId);
    const recent = thread
      ? (await ctx.db.query('reedMessages').withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id)).order('desc').take(20))
        .filter(message => message.status === 'sent' && !isInternalArtifactMessage(message)).reverse()
      : [];
    const journey = await ctx.db.query('reedJourneySnapshots').withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId)).order('desc').first();
    const timeline = await loadRecentAppTimeline(ctx, profileId, now);
    const [{ momentum, state }, agreement] = await Promise.all([readState(ctx, profileId, now), readAgreement(ctx, profileId)]);
    const presets = await ctx.db.query('quickLogPresets').withIndex('by_enabled_and_sort_order', q => q.eq('isEnabled', true)).take(30);
    return {
      profileId,
      threadId: thread?._id ?? null,
      displayName: profile.displayName ?? null,
      timeZone: await loadProfileTimeZone(ctx, profileId),
      trainingProfile: journey?.renderedContext ?? null,
      lastMessageAt: thread?.lastMessageAt ?? null,
      recentMessages: await Promise.all(recent.map(async message => toEngineMessage(message, await photoLines(ctx, message)))),
      appState: timeline.currentState,
      timeline: timeline.events,
      widgetChoices: { sessions: timeline.widgetSessions, presets: presets.map(preset => ({ key: preset.key, label: preset.label })) },
      momentum,
      state,
      agreement,
    };
  },
});
