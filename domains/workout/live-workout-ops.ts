import { setsOf, type ExerciseId, type LiveWorkout, type SetId, type WorkoutExercise } from './live-workout';
import type { SetOutcomeDetails } from './modifier-aware-calculations';
import type { OwnExercise } from './own-exercises';
import { getRecipeDefinition, validateRecipeMetrics } from './recipes';
import {
  adjustLiveCardio,
  changeRest,
  liveCardioSet,
  pauseLiveCardio,
  restAfterDeletingSet,
  restSecondsAfter,
  resumeLiveCardio,
  startLiveCardio,
  startRest,
  type RestChange,
} from './workout-process';

type SetValues = { metrics: Record<string, number>; setOutcomeDetails?: SetOutcomeDetails; warmup: boolean };
type None = Record<string, never>;

/** Every change a person can make while logging a workout: the name and arguments of its mutation in `api.liveSessions`. */
type WorkoutOpArgs = {
  addExercises: { clientIds: string[]; exerciseCatalogIds: string[] };
  adjustLiveCardioMetric: { delta: number; key: string };
  cancelLiveCardio: None;
  deleteOwnExercise: { exerciseId: string };
  deleteSet: { setLogId: SetId };
  discardSession: None;
  endRest: None;
  finishLiveCardio: { clientId: string };
  finishSession: { durationSeconds?: number };
  logSet: SetValues & { afterSet?: 'rest' | 'nextExercise'; clientId: string; sessionExerciseId: ExerciseId };
  pauseLiveCardio: None;
  removeExercise: { sessionExerciseId: ExerciseId };
  reorderExercises: { orderedSessionExerciseIds: ExerciseId[] };
  resumeLiveCardio: None;
  saveOwnExercise: OwnExercise;
  selectExercise: { sessionExerciseId: ExerciseId };
  setSessionDuration: { durationSeconds: number | null };
  setSessionTiming: { startedAt: number };
  startLiveCardio: { sessionExerciseId: ExerciseId };
  updateRestProcess: RestChange;
  updateSessionNotes: { notes: string };
  updateSet: SetValues & { setLogId: SetId };
};

/** What an exercise needs to be logged, known before the backend has added it. */
export type ExerciseSeed = Pick<WorkoutExercise, 'countUnit' | 'exerciseCatalogId' | 'exerciseName' | 'imageUrl' | 'instructions' | 'mainMuscleGroups' | 'modifierCapabilities' | 'recipeKey' | 'secondaryMuscleGroups'>;

export type WorkoutOp = {
  [Name in keyof WorkoutOpArgs]: { args: WorkoutOpArgs[Name]; name: Name } & (Name extends 'addExercises' ? { seeds: ExerciseSeed[] } : object);
}[keyof WorkoutOpArgs];

/**
 * The workout after one change, `at` the moment it was made. What the backend would refuse is left
 * as it was; `convex/workout-sync.test.ts` holds the two to the same result.
 */
export function applyWorkoutOp(workout: LiveWorkout | null, op: WorkoutOp, at: number): LiveWorkout | null {
  if (op.name === 'addExercises') return addExercises(workout, op.args.clientIds, op.seeds, at);
  // Not the workout's, but made while logging one, so they wait in the same line.
  if (op.name === 'saveOwnExercise' || op.name === 'deleteOwnExercise') return workout;
  if (!workout) return null;
  const { session } = workout;
  const process = session.activeProcess;
  const rest = process?.kind === 'rest' ? process : null;
  const cardio = process?.kind === 'live_cardio' ? process : null;
  const inSession = (patch: Partial<LiveWorkout['session']>): LiveWorkout => ({ ...workout, session: { ...session, ...patch } });

  switch (op.name) {
    case 'finishSession':
    case 'discardSession':
      return null;

    case 'removeExercise': {
      const index = workout.exercises.findIndex(exercise => exercise.id === op.args.sessionExerciseId);
      if (index < 0) return workout;
      const removed = workout.exercises[index].id;
      const exercises = workout.exercises.filter(exercise => exercise.id !== removed);
      const keepsActive = session.activeExerciseId !== removed && exercises.some(exercise => exercise.id === session.activeExerciseId);
      return {
        exercises,
        session: {
          ...session,
          activeExerciseId: keepsActive ? session.activeExerciseId : (exercises[index] ?? exercises.at(-1))?.id ?? null,
          activeProcess: process?.sessionExerciseId === removed ? null : process,
        },
        sets: workout.sets.filter(set => set.exerciseId !== removed),
      };
    }

    case 'reorderExercises': {
      const ids = op.args.orderedSessionExerciseIds;
      const exercises = ids.flatMap(id => workout.exercises.find(exercise => exercise.id === id) ?? []);
      return exercises.length === workout.exercises.length && new Set(ids).size === ids.length ? { ...workout, exercises } : workout;
    }

    case 'selectExercise': {
      const id = op.args.sessionExerciseId;
      if (!workout.exercises.some(exercise => exercise.id === id) || (cardio && cardio.sessionExerciseId !== id)) return workout;
      return inSession({ activeExerciseId: id });
    }

    case 'logSet': {
      const index = workout.exercises.findIndex(exercise => exercise.id === op.args.sessionExerciseId);
      if (index < 0 || cardio) return workout;
      const exercise = workout.exercises[index];
      const earlier = setsOf(workout, exercise.id);
      const toNext = op.args.afterSet === 'nextExercise';
      const rests = !toNext && getRecipeDefinition(exercise.recipeKey).processKind === 'rest_after_log';
      const seconds = restSecondsAfter(exercise, earlier);
      const metrics = validateRecipeMetrics(exercise.recipeKey, op.args.metrics, exercise.countUnit);
      const logged = rememberAssistance(addSet(workout, exercise, {
        clientId: op.args.clientId,
        loggedAt: at,
        metrics,
        restSeconds: rests ? seconds : undefined,
        setOutcomeDetails: keepOutcome(op.args.setOutcomeDetails),
        warmup: op.args.warmup,
      }), exercise, metrics);
      return {
        ...logged,
        session: {
          ...session,
          activeExerciseId: (toNext ? workout.exercises[index + 1]?.id : undefined) ?? exercise.id,
          activeProcess: rests ? startRest({ at, nextSetNumber: earlier.length + 2, seconds, sessionExerciseId: exercise.id }) : null,
        },
      };
    }

    case 'updateSet': {
      const target = workout.sets.find(set => set.id === op.args.setLogId);
      const exercise = workout.exercises.find(candidate => candidate.id === target?.exerciseId);
      if (!target || !exercise || cardio) return workout;
      const metrics = validateRecipeMetrics(exercise.recipeKey, op.args.metrics, exercise.countUnit);
      const updated = rememberAssistance({
        ...workout,
        sets: workout.sets.map(set => set === target
          ? { ...set, metrics, setOutcomeDetails: keepOutcome(op.args.setOutcomeDetails), warmup: op.args.warmup }
          : set),
      }, exercise, metrics);
      return { ...updated, session: { ...session, activeExerciseId: exercise.id } };
    }

    case 'deleteSet': {
      const target = workout.sets.find(set => set.id === op.args.setLogId);
      if (!target || cardio) return workout;
      return {
        ...inSession({
          activeExerciseId: target.exerciseId,
          activeProcess: rest?.sessionExerciseId === target.exerciseId ? restAfterDeletingSet(rest, target.setNumber) : process,
        }),
        sets: workout.sets.filter(set => set !== target).map(set =>
          set.exerciseId === target.exerciseId && set.setNumber > target.setNumber ? { ...set, setNumber: set.setNumber - 1 } : set),
      };
    }

    case 'endRest':
      return rest ? inSession({ activeProcess: null }) : workout;

    case 'updateRestProcess': {
      if (!rest) return workout;
      const changed = changeRest(rest, op.args, at);
      const next = inSession({ activeProcess: changed });
      // A chosen length is remembered on the set it follows, for the next one.
      return op.args.mode !== 'setDuration' ? next : {
        ...next,
        sets: next.sets.map(set => set.exerciseId === rest.sessionExerciseId && set.setNumber === rest.nextSetNumber - 1
          ? { ...set, restSeconds: changed.durationSeconds }
          : set),
      };
    }

    case 'startLiveCardio': {
      const exercise = workout.exercises.find(candidate => candidate.id === op.args.sessionExerciseId);
      const started = exercise && !cardio ? startLiveCardio(exercise, exercise.id, at) : null;
      return started ? inSession({ activeExerciseId: started.sessionExerciseId, activeProcess: started }) : workout;
    }
    case 'pauseLiveCardio':
      return cardio ? inSession({ activeProcess: pauseLiveCardio(cardio, at) }) : workout;
    case 'resumeLiveCardio':
      return cardio ? inSession({ activeProcess: resumeLiveCardio(cardio, at) }) : workout;
    case 'adjustLiveCardioMetric': {
      const adjusted = cardio ? adjustLiveCardio(cardio, op.args.key, op.args.delta) : null;
      return adjusted ? inSession({ activeProcess: adjusted }) : workout;
    }
    case 'cancelLiveCardio':
      return cardio ? inSession({ activeProcess: null }) : workout;
    case 'finishLiveCardio': {
      const exercise = workout.exercises.find(candidate => candidate.id === cardio?.sessionExerciseId);
      if (!cardio || !exercise) return workout;
      const logged = addSet(workout, exercise, {
        clientId: op.args.clientId, loggedAt: at, metrics: liveCardioSet(cardio, exercise.recipeKey, at), warmup: false,
      });
      return { ...logged, session: { ...session, activeExerciseId: exercise.id, activeProcess: null } };
    }

    case 'setSessionDuration':
      return inSession({ manualDurationSeconds: op.args.durationSeconds ?? undefined });
    case 'setSessionTiming':
      return inSession({ recordedStartedAt: op.args.startedAt === session.startedAt ? undefined : op.args.startedAt });
    case 'updateSessionNotes':
      return inSession({ userNotes: op.args.notes.trim() });
  }
}

function addExercises(workout: LiveWorkout | null, clientIds: string[], seeds: ExerciseSeed[], at: number): LiveWorkout | null {
  if (seeds.length === 0) return workout;
  const before: LiveWorkout = workout ?? {
    exercises: [],
    session: { activeExerciseId: null, activeProcess: null, fromPlan: false, serverId: null, startedAt: at, userNotes: '' },
    sets: [],
  };
  const added = seeds.map((seed, index): WorkoutExercise => ({
    ...seed, id: clientIds[index] as ExerciseId, lastTime: null, serverId: null,
  }));
  const open = before.session.activeExerciseId;
  // A new exercise is next when nothing is open, or when the one that is open is the last and already has sets.
  const opens = !open || (!before.session.activeProcess && before.exercises.at(-1)?.id === open && setsOf(before, open).length > 0);
  return {
    ...before,
    exercises: [...before.exercises, ...added],
    session: opens ? { ...before.session, activeExerciseId: added[0].id } : before.session,
  };
}

function addSet(
  workout: LiveWorkout,
  exercise: WorkoutExercise,
  set: SetValues & { clientId: string; loggedAt: number; restSeconds?: number },
): LiveWorkout {
  const { clientId, ...values } = set;
  return {
    ...workout,
    sets: [...workout.sets, {
      ...values,
      exerciseId: exercise.id,
      id: clientId as SetId,
      recipeKey: exercise.recipeKey,
      serverId: null,
      setNumber: setsOf(workout, exercise.id).length + 1,
    }],
  };
}

/** Assistance is how a machine is set up, so the next set starts from it. */
function rememberAssistance(workout: LiveWorkout, exercise: WorkoutExercise, metrics: Record<string, number>): LiveWorkout {
  if (exercise.recipeKey !== 'assist_bodyweight' || !exercise.modifierCapabilities?.setup.includes('assistanceSupport')) return workout;
  return {
    ...workout,
    exercises: workout.exercises.map(candidate => candidate.id === exercise.id
      ? { ...candidate, setupModifiers: { ...candidate.setupModifiers, assistanceSupportKg: metrics.assistLoad } }
      : candidate),
  };
}

/** Only what is worth keeping: a full range and no failed reps are the normal set. */
function keepOutcome(details: SetOutcomeDetails | undefined): SetOutcomeDetails | undefined {
  const kept: SetOutcomeDetails = {};
  if (details?.rangeOfMotion && details.rangeOfMotion !== 'full') kept.rangeOfMotion = details.rangeOfMotion;
  if (details?.failedReps) kept.failedReps = Math.max(1, Math.round(details.failedReps));
  if (details?.inclineAngleDegrees !== undefined) kept.inclineAngleDegrees = Math.round(details.inclineAngleDegrees);
  return Object.keys(kept).length > 0 ? kept : undefined;
}
