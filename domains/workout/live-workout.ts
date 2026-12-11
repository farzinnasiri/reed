import type { Id } from '../../convex/_generated/dataModel';
import type { ExerciseSetupModifiers, SetOutcomeDetails } from './modifier-aware-calculations';
import {
  emptyExerciseModifierCapabilities,
  normalizeExerciseModifierCapabilities,
  type ExerciseModifierCapabilities,
} from './modifier-capabilities';
import { formatSetOutcomeDetails } from './modifier-formatting';
import {
  getLiveCardioTrackedFields,
  getRecipeDefinition,
  prepareRecipeCaptureInput,
  summarizeMetrics,
  type RecipeKey,
} from './recipes';
import { getRestSnapshot } from './rest';
import type { LiveCardioProcess, RestProcess, WorkoutProcess } from './workout-process';

/**
 * The workout in progress, as the backend hands it to the phone and as the phone changes it ahead of
 * the backend (`live-workout-ops.ts`).
 *
 * `id`s here are the ones the phone gave an exercise or a set it created, or the stored ones for
 * anything made elsewhere. They never change once something is synced, and every workout mutation
 * takes either. `serverId` is null until the backend has it.
 */
export type ExerciseId = Id<'liveSessionExercises'>;
export type SetId = Id<'activityLogs'>;

export type WorkoutExercise = {
  /** What its sets count, when they count something. */
  countUnit?: string;
  exerciseCatalogId: Id<'exerciseCatalog'>;
  exerciseName: string;
  id: ExerciseId;
  imageUrl: string | null;
  /** How to do it. */
  instructions?: string;
  /** The working sets of the last workout that included it. */
  lastTime: { loggedAt: number; metrics: Record<string, number>; summary: string } | null;
  mainMuscleGroups: string[];
  modifierCapabilities?: ExerciseModifierCapabilities;
  /** What Reed wants from it this time. */
  note?: string;
  recipeKey: RecipeKey;
  secondaryMuscleGroups: string[];
  serverId: ExerciseId | null;
  setupModifiers?: ExerciseSetupModifiers;
  targetDefaults?: { metrics: Record<string, number>; restSeconds?: number }[];
};

export type WorkoutSet = {
  derivedBodyweightKg?: number;
  derivedEffectiveLoadKg?: number;
  exerciseId: ExerciseId;
  id: SetId;
  loggedAt: number;
  metrics: Record<string, number>;
  recipeKey: RecipeKey;
  restSeconds?: number;
  serverId: SetId | null;
  setNumber: number;
  setOutcomeDetails?: SetOutcomeDetails;
  warmup: boolean;
};

export type LiveWorkout = {
  /** In the order they will be done. */
  exercises: WorkoutExercise[];
  session: {
    activeExerciseId: ExerciseId | null;
    activeProcess: WorkoutProcess<ExerciseId> | null;
    fromPlan: boolean;
    manualDurationSeconds?: number;
    recordedStartedAt?: number;
    /** Null until the backend has the session. */
    serverId: Id<'liveSessions'> | null;
    startedAt: number;
    userNotes: string;
  };
  /** In set order within each exercise. */
  sets: WorkoutSet[];
};

/** The exercise that is open: the tracked one, else the chosen one, else the first. */
export function currentExercise(workout: Pick<LiveWorkout, 'exercises' | 'session'>) {
  const { activeExerciseId, activeProcess } = workout.session;
  const requested = activeProcess?.kind === 'live_cardio' ? activeProcess.sessionExerciseId : activeExerciseId;
  return workout.exercises.find(exercise => exercise.id === requested) ?? workout.exercises[0] ?? null;
}

export function setsOf(workout: Pick<LiveWorkout, 'sets'>, exerciseId: ExerciseId) {
  return workout.sets.filter(set => set.exerciseId === exerciseId);
}

export type LiveWorkoutView = ReturnType<typeof viewLiveWorkout>;

/** Everything the workout screens draw. */
export function viewLiveWorkout(workout: LiveWorkout) {
  const { exercises, session } = workout;
  const rest = session.activeProcess?.kind === 'rest' ? session.activeProcess : null;
  const cardio = session.activeProcess?.kind === 'live_cardio' ? session.activeProcess : null;
  const current = currentExercise(workout);

  const timeline = exercises.map(exercise => {
    const sets = setsOf(workout, exercise.id);
    const isLiveCardio = getRecipeDefinition(exercise.recipeKey).processKind === 'live_cardio';
    const state: 'idle' | 'capture' | 'rest' | 'logged' | 'live_tracking' =
      cardio?.sessionExerciseId === exercise.id ? 'live_tracking'
        : rest?.sessionExerciseId === exercise.id ? 'rest'
          : current?.id === exercise.id && !(isLiveCardio && sets.length > 0) ? 'capture'
            : sets.length > 0 ? 'logged' : 'idle';
    return {
      countUnit: exercise.countUnit,
      exerciseCatalogId: exercise.exerciseCatalogId,
      exerciseName: exercise.exerciseName,
      exerciseSetupModifiers: exercise.setupModifiers ?? {},
      guidance: [exercise.note, exercise.instructions].filter(Boolean).join('\n') || null,
      imageUrl: exercise.imageUrl,
      lastLoggedSummary: summarizeLast(sets),
      mainMuscleGroups: exercise.mainMuscleGroups,
      recipeKey: exercise.recipeKey,
      secondaryMuscleGroups: exercise.secondaryMuscleGroups,
      serverExerciseId: exercise.serverId,
      sessionExerciseId: exercise.id,
      setCount: sets.length,
      sets: sets.map(set => ({
        derivedBodyweightKg: set.derivedBodyweightKg ?? null,
        derivedEffectiveLoadKg: set.derivedEffectiveLoadKg ?? null,
        loggedAt: set.loggedAt,
        metrics: set.metrics,
        restSeconds: set.restSeconds ?? null,
        setLogId: set.id,
        setNumber: set.setNumber,
        setOutcomeDetails: set.setOutcomeDetails ?? null,
        summary: summarizeSet(set),
        warmup: set.warmup,
      })),
      state,
    };
  });

  const sessionView = {
    fromPlan: session.fromPlan,
    manualDurationSeconds: session.manualDurationSeconds,
    recordedStartedAt: session.recordedStartedAt,
    sessionId: session.serverId,
    startedAt: session.startedAt,
    userNotes: session.userNotes,
  };
  const restRuntime = rest ? restCard(workout, rest) : null;
  const base = { restCapture: null, restRuntime, session: sessionView, timeline };

  if (!current) {
    return { ...base, activeCard: { capture: null, liveCardio: null, rest: null }, cardMode: 'capture' as const };
  }
  if (cardio?.sessionExerciseId === current.id) {
    return { ...base, activeCard: { capture: null, liveCardio: cardioCard(workout, current, cardio), rest: null }, cardMode: 'live_cardio' as const };
  }
  const capture = captureCard(workout, current);
  if (!restRuntime || rest?.sessionExerciseId !== current.id) {
    return { ...base, activeCard: { capture, liveCardio: null, rest: null }, cardMode: 'capture' as const };
  }
  return {
    ...base,
    activeCard: { capture: null, liveCardio: null, rest: restRuntime },
    cardMode: 'rest' as const,
    // The exercise stays editable while its rest runs: correcting the set just logged must not cost the timer.
    restCapture: capture,
  };
}

function captureCard(workout: LiveWorkout, exercise: WorkoutExercise) {
  const sets = setsOf(workout, exercise.id);
  const previous = sets.at(-1);
  const definition = getRecipeDefinition(exercise.recipeKey);
  const assistance = exercise.recipeKey === 'assist_bodyweight' && exercise.setupModifiers?.assistanceSupportKg !== undefined
    ? { assistLoad: exercise.setupModifiers.assistanceSupportKg }
    : null;
  // The first set starts from what they opened with last time. A live tracker starts from zero.
  const lastTimeSeed = definition.processKind === 'live_cardio' ? null : exercise.lastTime?.metrics;
  const input = prepareRecipeCaptureInput(exercise.recipeKey, previous?.metrics ?? { ...lastTimeSeed, ...assistance }, exercise.countUnit);
  const target = exercise.targetDefaults?.[sets.length]?.metrics;
  const incline = previous?.setOutcomeDetails?.inclineAngleDegrees;
  return {
    currentSetNumber: sets.length + 1,
    exerciseCatalogId: exercise.exerciseCatalogId,
    exerciseName: exercise.exerciseName,
    exerciseSetupModifiers: exercise.setupModifiers ?? {},
    fields: input.fields,
    imageUrl: exercise.imageUrl,
    initialMetrics: target ? prepareRecipeCaptureInput(exercise.recipeKey, target, exercise.countUnit).initialMetrics : input.initialMetrics,
    initialSetOutcomeDetails: incline === undefined ? {} : { inclineAngleDegrees: incline },
    lastTime: exercise.lastTime ? { loggedAt: exercise.lastTime.loggedAt, summary: exercise.lastTime.summary } : null,
    layoutKind: input.layoutKind,
    modifierCapabilities: normalizeExerciseModifierCapabilities(exercise.modifierCapabilities ?? emptyExerciseModifierCapabilities),
    previousMetrics: previous?.metrics ?? null,
    previousSetSummary: summarizeLast(sets),
    processKind: input.processKind,
    recipeKey: input.recipeKey,
    sessionExerciseId: exercise.id,
  };
}

function cardioCard(workout: LiveWorkout, exercise: WorkoutExercise, cardio: LiveCardioProcess<ExerciseId>) {
  const sets = setsOf(workout, exercise.id);
  const definition = getRecipeDefinition(exercise.recipeKey);
  return {
    // The stored base, not a snapshot: screens add the time since lastResumedAt themselves
    // (getLiveCardioElapsedSeconds). A snapshot was counted twice.
    elapsedSeconds: cardio.elapsedSeconds,
    exerciseName: exercise.exerciseName,
    imageUrl: exercise.imageUrl,
    isRunning: cardio.isRunning,
    lastResumedAt: cardio.lastResumedAt,
    layoutKind: definition.layoutKind,
    nextSetNumber: sets.length + 1,
    previousSetSummary: summarizeLast(sets),
    processKind: definition.processKind,
    recipeKey: cardio.recipeKey,
    sessionExerciseId: exercise.id,
    startedAt: cardio.startedAt,
    trackedFields: getLiveCardioTrackedFields(cardio.recipeKey),
    trackedMetrics: cardio.trackedMetrics,
  };
}

function restCard(workout: LiveWorkout, rest: RestProcess<ExerciseId>) {
  const exercise = workout.exercises.find(candidate => candidate.id === rest.sessionExerciseId);
  if (!exercise) return null;
  // Keep base duration and start together. Screens calculate elapsed time from this pair.
  const snapshot = getRestSnapshot(rest);
  return {
    durationSeconds: snapshot.durationSeconds,
    exerciseName: exercise.exerciseName,
    imageUrl: exercise.imageUrl,
    isComplete: snapshot.isComplete,
    isRunning: rest.isRunning,
    nextSetNumber: rest.nextSetNumber,
    previousSetSummary: summarizeLast(setsOf(workout, exercise.id)),
    remainingSeconds: rest.remainingSeconds,
    sessionExerciseId: exercise.id,
    startedAt: rest.startedAt,
  };
}

function summarizeLast(sets: WorkoutSet[]) {
  const last = sets.at(-1);
  return last ? summarizeSet(last) : null;
}

function summarizeSet(set: WorkoutSet) {
  const details = formatSetOutcomeDetails(set.setOutcomeDetails ?? null, set.metrics);
  const summary = summarizeMetrics(set.recipeKey, set.metrics);
  return details ? `${summary} · ${details}` : summary;
}
