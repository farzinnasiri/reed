import { getLiveCardioElapsedSeconds } from './liveCardio';
import {
  getLiveCardioTrackedFields,
  getRecipeDefinition,
  isLiveCardioRecipeKey,
  prepareLiveCardioInput,
  roundMetric,
  validateRecipeMetrics,
  type LiveCardioRecipeKey,
  type RecipeKey,
} from './recipes';
import { clampSeconds, getRestSnapshot, MAX_REST_SECONDS, MIN_REST_SECONDS } from './rest';

/**
 * What a running workout is in the middle of, and every change to it. The phone and the backend both
 * use these, so a set logged without signal behaves exactly as it will once the backend has it.
 */
const DEFAULT_REST_SECONDS = 90;

export type RestProcess<ExerciseId = string> = {
  durationSeconds: number;
  isRunning: boolean;
  kind: 'rest';
  nextSetNumber: number;
  remainingSeconds: number;
  sessionExerciseId: ExerciseId;
  startedAt: number | null;
};

export type LiveCardioProcess<ExerciseId = string> = {
  elapsedSeconds: number;
  isRunning: boolean;
  kind: 'live_cardio';
  lastResumedAt: number | null;
  recipeKey: LiveCardioRecipeKey;
  sessionExerciseId: ExerciseId;
  startedAt: number;
  trackedMetrics: Record<string, number>;
};

export type WorkoutProcess<ExerciseId = string> = RestProcess<ExerciseId> | LiveCardioProcess<ExerciseId>;

export type RestChange =
  | { mode: 'toggleRunning' }
  | { mode: 'adjustBy'; deltaSeconds: number }
  | { mode: 'setDuration'; durationSeconds: number };

/** The plan's rest for this set, else whatever they last chose for the exercise today. */
export function restSecondsAfter(
  exercise: { targetDefaults?: { restSeconds?: number }[] },
  earlierSets: { restSeconds?: number }[],
) {
  return clampSeconds(
    exercise.targetDefaults?.[earlierSets.length]?.restSeconds ?? earlierSets.at(-1)?.restSeconds ?? DEFAULT_REST_SECONDS,
    MIN_REST_SECONDS,
    MAX_REST_SECONDS,
  );
}

export function startRest<ExerciseId>(args: { at: number; nextSetNumber: number; seconds: number; sessionExerciseId: ExerciseId }): RestProcess<ExerciseId> {
  return {
    durationSeconds: args.seconds,
    isRunning: true,
    kind: 'rest',
    nextSetNumber: args.nextSetNumber,
    remainingSeconds: args.seconds,
    sessionExerciseId: args.sessionExerciseId,
    startedAt: args.at,
  };
}

export function changeRest<ExerciseId>(rest: RestProcess<ExerciseId>, change: RestChange, at: number): RestProcess<ExerciseId> {
  const { isRunning, remainingSeconds } = getRestSnapshot(rest, at);
  if (change.mode === 'toggleRunning') {
    return isRunning
      ? { ...rest, isRunning: false, remainingSeconds, startedAt: null }
      : { ...rest, isRunning: true, remainingSeconds: remainingSeconds > 0 ? remainingSeconds : rest.durationSeconds, startedAt: at };
  }
  const seconds = clampSeconds(
    change.mode === 'adjustBy' ? remainingSeconds + change.deltaSeconds : change.durationSeconds,
    MIN_REST_SECONDS,
    MAX_REST_SECONDS,
  );
  return {
    ...rest,
    durationSeconds: change.mode === 'setDuration' ? seconds : rest.durationSeconds,
    isRunning,
    remainingSeconds: seconds,
    startedAt: isRunning ? at : null,
  };
}

/** Deleting the set being rested from ends its rest; deleting an earlier one renumbers it. */
export function restAfterDeletingSet<ExerciseId>(rest: RestProcess<ExerciseId>, deletedSetNumber: number): RestProcess<ExerciseId> | null {
  return deletedSetNumber >= rest.nextSetNumber - 1 ? null : { ...rest, nextSetNumber: rest.nextSetNumber - 1 };
}

export function startLiveCardio<ExerciseId>(
  exercise: { recipeKey: RecipeKey; targetDefaults?: { metrics: Record<string, number> }[] },
  sessionExerciseId: ExerciseId,
  at: number,
): LiveCardioProcess<ExerciseId> | null {
  if (!isLiveCardioRecipeKey(exercise.recipeKey)) return null;
  const { trackedFields, trackedMetrics } = prepareLiveCardioInput(exercise.recipeKey);
  return {
    elapsedSeconds: 0,
    isRunning: true,
    kind: 'live_cardio',
    lastResumedAt: at,
    recipeKey: exercise.recipeKey,
    sessionExerciseId,
    startedAt: at,
    trackedMetrics: Object.fromEntries(trackedFields.map(field => [
      field.key,
      exercise.targetDefaults?.[0]?.metrics[field.key] ?? trackedMetrics[field.key],
    ])),
  };
}

export function pauseLiveCardio<ExerciseId>(cardio: LiveCardioProcess<ExerciseId>, at: number): LiveCardioProcess<ExerciseId> {
  if (!cardio.isRunning) return cardio;
  return { ...cardio, elapsedSeconds: getLiveCardioElapsedSeconds(cardio, at), isRunning: false, lastResumedAt: null };
}

export function resumeLiveCardio<ExerciseId>(cardio: LiveCardioProcess<ExerciseId>, at: number): LiveCardioProcess<ExerciseId> {
  return cardio.isRunning ? cardio : { ...cardio, isRunning: true, lastResumedAt: at };
}

/** Null when this kind of cardio does not track that number. */
export function adjustLiveCardio<ExerciseId>(cardio: LiveCardioProcess<ExerciseId>, key: string, delta: number): LiveCardioProcess<ExerciseId> | null {
  const field = getLiveCardioTrackedFields(cardio.recipeKey).find(candidate => candidate.key === key);
  if (!field) return null;
  const value = roundMetric(Math.max(
    field.min ?? field.pickerMin,
    Math.min(field.max ?? field.pickerMax, (cardio.trackedMetrics[key] ?? field.defaultValue) + delta),
  ));
  return { ...cardio, trackedMetrics: { ...cardio.trackedMetrics, [key]: value } };
}

/**
 * The set a tracker becomes when it stops. The clock can run past a set's maximum; the set keeps the
 * capped value, and the session's own start and end keep the real span.
 */
export function liveCardioSet(cardio: LiveCardioProcess<unknown>, recipeKey: RecipeKey, at: number) {
  const metrics: Record<string, number> = {};
  for (const field of getRecipeDefinition(recipeKey).fields) {
    const raw = field.key === 'duration' ? getLiveCardioElapsedSeconds(cardio, at) : cardio.trackedMetrics[field.key];
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : field.defaultValue;
    metrics[field.key] = Math.min(field.max ?? value, Math.max(field.min ?? value, value));
  }
  return validateRecipeMetrics(recipeKey, metrics);
}
