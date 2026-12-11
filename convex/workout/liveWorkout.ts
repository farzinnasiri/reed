import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import type { ExerciseId, LiveWorkout, WorkoutExercise } from '../../domains/workout/live-workout';
import { summarizeSets } from '../../domains/workout/set-summary';
import { resolveExerciseImageUrls, type SessionExerciseWithRecipe } from './rows';

// Enough to hold the previous workout's sets of one exercise, warm-ups included.
const LAST_TIME_LOOKBACK_SETS = 24;
const MAX_SETS = 2000;

/** The running workout as the phone keeps it. Rows the phone created keep the id it gave them. */
export async function readLiveWorkout(ctx: QueryCtx, session: Doc<'liveSessions'>): Promise<LiveWorkout> {
  const [rows, logs] = await Promise.all([
    ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(200),
    ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).take(MAX_SETS),
  ]);
  const exercises = rows as SessionExerciseWithRecipe[];
  const catalogRows = await Promise.all(exercises.map(exercise => ctx.db.get(exercise.exerciseCatalogId)));
  const [imageUrls, lastTimes] = await Promise.all([
    resolveExerciseImageUrls(ctx, catalogRows),
    Promise.all(exercises.map(exercise => readLastTime(ctx, session, exercise))),
  ]);
  return liveWorkoutFromRows({
    catalog: new Map(catalogRows.flatMap(row => row ? [[row._id, row] as const] : [])),
    exercises,
    idOf: row => row.clientId ?? row._id,
    imageUrls,
    lastTime: new Map(exercises.map((exercise, index) => [exercise._id, lastTimes[index]])),
    logs,
    session,
  });
}

type Row = { _id: string; clientId?: string };

export function liveWorkoutFromRows(args: {
  catalog?: ReadonlyMap<Id<'exerciseCatalog'>, Pick<Doc<'exerciseCatalog'>, 'instructions' | 'mainMuscleGroups' | 'secondaryMuscleGroups'>>;
  exercises: SessionExerciseWithRecipe[];
  /** Stored ids unless told otherwise: history has nothing left to sync. */
  idOf?: (row: Row) => string;
  imageUrls?: ReadonlyMap<Id<'exerciseCatalog'>, string | null>;
  lastTime?: ReadonlyMap<ExerciseId, WorkoutExercise['lastTime']>;
  /** In set order within each exercise. */
  logs: Doc<'activityLogs'>[];
  session: Doc<'liveSessions'>;
}): LiveWorkout {
  const { exercises, session } = args;
  const idOf = args.idOf ?? (row => row._id);
  const ids = new Map(exercises.map(exercise => [exercise._id, idOf(exercise) as ExerciseId]));
  const process = session.activeProcess;
  const processExerciseId = process ? ids.get(process.sessionExerciseId) : undefined;
  return {
    exercises: exercises.map(exercise => {
      const catalog = args.catalog?.get(exercise.exerciseCatalogId);
      return {
        countUnit: exercise.countUnit,
        exerciseCatalogId: exercise.exerciseCatalogId,
        exerciseName: exercise.exerciseName,
        id: ids.get(exercise._id)!,
        imageUrl: args.imageUrls?.get(exercise.exerciseCatalogId) ?? null,
        instructions: catalog?.instructions,
        lastTime: args.lastTime?.get(exercise._id) ?? null,
        mainMuscleGroups: catalog?.mainMuscleGroups ?? [],
        modifierCapabilities: exercise.modifierCapabilities,
        note: exercise.note,
        recipeKey: exercise.recipeKey,
        secondaryMuscleGroups: catalog?.secondaryMuscleGroups ?? [],
        serverId: exercise._id,
        setupModifiers: exercise.setupModifiers,
        targetDefaults: exercise.targetDefaults,
      };
    }),
    session: {
      activeExerciseId: (session.activeSessionExerciseId && ids.get(session.activeSessionExerciseId)) ?? null,
      activeProcess: process && processExerciseId ? { ...process, sessionExerciseId: processExerciseId } : null,
      fromPlan: session.sourcePlannedSessionId !== undefined,
      manualDurationSeconds: session.manualDurationSeconds,
      recordedStartedAt: session.recordedStartedAt,
      serverId: session._id,
      startedAt: session.startedAt,
      userNotes: session.userNotes ?? '',
    },
    sets: args.logs.flatMap(log => {
      const exerciseId = log.sessionExerciseId && ids.get(log.sessionExerciseId);
      return exerciseId ? [{
        derivedBodyweightKg: log.derivedBodyweightKg,
        derivedEffectiveLoadKg: log.derivedEffectiveLoadKg,
        exerciseId,
        id: idOf(log) as Id<'activityLogs'>,
        loggedAt: log.loggedAt,
        metrics: log.metrics,
        recipeKey: log.recipeKey,
        restSeconds: log.restSeconds,
        serverId: log._id,
        setNumber: log.setNumber,
        setOutcomeDetails: log.setOutcomeDetails,
        warmup: log.warmup,
      }] : [];
    }),
  };
}

/** The working sets of the last workout that included this exercise. */
async function readLastTime(ctx: QueryCtx, session: Doc<'liveSessions'>, exercise: SessionExerciseWithRecipe): Promise<WorkoutExercise['lastTime']> {
  const rows = await ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q =>
      q.eq('profileId', session.profileId).eq('exerciseCatalogId', exercise.exerciseCatalogId).lt('loggedAt', session.startedAt))
    .order('desc')
    .take(LAST_TIME_LOOKBACK_SETS);
  const earlier = rows.filter(row => row.sessionId && row.sessionId !== session._id && !row.warmup && row.recipeKey === exercise.recipeKey);
  const sets = earlier.filter(row => row.sessionId === earlier[0].sessionId).reverse();
  const first = sets.at(0);
  return first ? { loggedAt: first.loggedAt, metrics: first.metrics, summary: summarizeSets(sets) } : null;
}
