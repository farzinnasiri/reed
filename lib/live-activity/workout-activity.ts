import type { LiveWorkoutView } from '@/domains/workout/live-workout';
import { formatLiveCardioMetric } from '@/domains/workout/liveCardio';
import { getRestDeadline, getRestSnapshot } from '@/domains/workout/rest';

/**
 * What crosses into the Live Activity extension (Dynamic Island and Lock Screen): the exercise, the
 * set, and the clocks as deadlines or start times, so they count natively while Reed is suspended.
 * No account id, notes or photos. Design: prototypes/dynamic-island.html.
 */
export type WorkoutActivityPhase = 'open' | 'set' | 'rest' | 'restPaused' | 'restOver' | 'run' | 'runPaused' | 'saved';

/** Reed's faces on the island. Each is a still PNG rendered from the mascot engine. */
export const WORKOUT_ACTIVITY_FACES = ['ready', 'setComplete', 'focused', 'idle', 'happy', 'proud'] as const;
export type WorkoutActivityFace = (typeof WORKOUT_ACTIVITY_FACES)[number];

export type WorkoutActivityProps = {
  phase: WorkoutActivityPhase;
  face: WorkoutActivityFace;
  /** `file://` directory in the shared app group holding `<face>.png`, or null before they're copied. */
  faces: string | null;
  exercise: string;
  detail: string;
  /** The set to do next, for "Set 3". */
  setNext: number | null;
  /** Sets logged in this exercise: the bars. */
  setsDone: number;
  /** The rest ring: drains from restFrom to restUntil while running. */
  restFrom: number | null;
  restUntil: number | null;
  /** A paused rest holds these. */
  restLeftSeconds: number;
  restTotalSeconds: number;
  /** A running run counts up from runFrom; a paused one holds runSeconds. */
  runFrom: number | null;
  runSeconds: number;
  sessionFrom: number | null;
  sessionSets: number;
  /** The device's personal accent and its ink, as in design/system.ts. */
  accent: string;
  accentInk: string;
};

/** The activity for the live session, or null when there is no live session. */
export function workoutActivityProps(
  session: LiveWorkoutView | null | undefined,
  { accent, accentInk, faces, now = Date.now() }: { accent: string; accentInk: string; faces: string | null; now?: number },
): WorkoutActivityProps | null {
  if (!session) return null;
  const sessionSets = session.timeline.reduce((total, row) => total + row.setCount, 0);
  const setsIn = (exerciseId: string) => session.timeline.find(row => row.sessionExerciseId === exerciseId)?.setCount ?? 0;
  const base = {
    faces,
    accent,
    accentInk,
    setNext: null,
    setsDone: 0,
    restFrom: null,
    restUntil: null,
    restLeftSeconds: 0,
    restTotalSeconds: 0,
    runFrom: null,
    runSeconds: 0,
    sessionFrom: session.session.startedAt,
    sessionSets,
  } satisfies Partial<WorkoutActivityProps>;

  // A running rest wins: it is the only clock with a deadline, even if another exercise is open.
  const rest = session.restRuntime;
  if (rest) {
    const snapshot = getRestSnapshot(rest, now);
    const deadline = getRestDeadline(rest);
    const summary = rest.previousSetSummary ? ` · ${rest.previousSetSummary}` : '';
    const shared = {
      ...base,
      exercise: rest.exerciseName,
      setNext: rest.nextSetNumber,
      setsDone: setsIn(rest.sessionExerciseId),
      restTotalSeconds: rest.durationSeconds,
    };
    if (snapshot.isComplete) {
      return { ...shared, phase: 'restOver', face: 'ready', detail: `Rest complete${summary}` };
    }
    if (rest.isRunning && deadline !== null) {
      return {
        ...shared,
        phase: 'rest',
        face: 'setComplete',
        detail: `Rest${summary}`,
        // The ring spans the whole rest, so it drains from where the rest view's ring does. A rest
        // made longer than it was set still starts now: a start in the future freezes the timer.
        restFrom: Math.min(deadline - rest.durationSeconds * 1000, rest.startedAt ?? now),
        restUntil: deadline,
      };
    }
    return { ...shared, phase: 'restPaused', face: 'idle', detail: `Rest paused${summary}`, restLeftSeconds: snapshot.remainingSeconds };
  }

  const cardio = session.activeCard.liveCardio;
  if (cardio) {
    const metrics = cardio.trackedFields
      .map(field => formatLiveCardioMetric(field, cardio.trackedMetrics[field.key] ?? field.defaultValue))
      .join(' · ');
    const shared = { ...base, exercise: cardio.exerciseName };
    // Same arithmetic as the cardio card, so the island and the app show the same time.
    if (cardio.isRunning && cardio.lastResumedAt !== null) {
      return { ...shared, phase: 'run', face: 'focused', detail: metrics || 'Running', runFrom: cardio.lastResumedAt - cardio.elapsedSeconds * 1000 };
    }
    return { ...shared, phase: 'runPaused', face: 'idle', detail: metrics ? `Paused · ${metrics}` : 'Paused', runSeconds: cardio.elapsedSeconds };
  }

  const capture = session.activeCard.capture;
  if (capture) {
    return {
      ...base,
      phase: 'set',
      face: 'ready',
      exercise: capture.exerciseName,
      detail: capture.previousSetSummary ? `Last · ${capture.previousSetSummary}` : 'First set',
      setNext: capture.currentSetNumber,
      setsDone: setsIn(capture.sessionExerciseId),
    };
  }

  return {
    ...base,
    phase: 'open',
    face: 'ready',
    exercise: 'Workout',
    detail: sessionSets ? `${sessionSets} ${sessionSets === 1 ? 'set' : 'sets'} so far` : 'Pick an exercise',
  };
}

/** The last card after finishing: Reed wears the face the session earned, as on the recap. */
export function savedWorkoutActivityProps(
  last: WorkoutActivityProps,
  { minutes, record }: { minutes: number; record: boolean },
): WorkoutActivityProps {
  return {
    ...last,
    phase: 'saved',
    face: record ? 'proud' : 'happy',
    exercise: 'Workout saved',
    detail: `${minutes} min · ${last.sessionSets} ${last.sessionSets === 1 ? 'set' : 'sets'}`,
    setNext: null,
    restFrom: null,
    restUntil: null,
    runFrom: null,
  };
}

/** When the activity goes out of date without the app: the rest deadline, if a rest is running. */
export function workoutActivityStaleDate(props: WorkoutActivityProps) {
  return props.phase === 'rest' && props.restUntil !== null ? new Date(props.restUntil) : undefined;
}
