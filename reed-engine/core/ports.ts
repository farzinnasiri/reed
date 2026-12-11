
// The engine reaches the outside world only through these ports. Convex implements them in
// `convex/reedEngine.ts`; scripts and tests can implement them with fixtures. Every method is
// scoped to one person by whoever builds the ports, so tools can never reach another profile.

import type { OwnExercise } from '../../domains/workout/own-exercises';

/** A date range in the person's local calendar. `from`/`to` are YYYY-MM-DD and inclusive. */
type DateRange = { from: string; to: string };

/** Read-only training data. Results are plain JSON, already bounded and formatted for a model. */
export interface TrainingDataPort {
  /** Sessions, sets, main exercises and work focus for a window. */
  summarize(range: DateRange): Promise<unknown>;
  /** Ended sessions, newest first, with exercises and set counts. Paged. */
  listSessions(args: { range: DateRange; limit: number; cursor?: string | null }): Promise<unknown>;
  /** One session with every logged set. */
  getSession(sessionId: string): Promise<unknown>;
  /** Raw logged sets (not aggregated), optionally for one exercise. Paged. */
  listSets(args: { range: DateRange; exercise?: string; includeWarmups: boolean; limit: number; cursor?: string | null }): Promise<unknown>;
  /** Fixed, deterministic analyses computed in code. */
  analyze(args: { metric: AnalysisMetric; range: DateRange; exercise?: string }): Promise<unknown>;
  exerciseHistory(args: { exercise: string; range: DateRange }): Promise<unknown>;
  bodyweight(range: DateRange): Promise<unknown>;
  goals(status: 'all' | 'active' | 'completed' | 'missed' | 'archived'): Promise<unknown>;
  searchExercises(query: string, limit: number): Promise<unknown>;
  /** The plans waiting for them, and the exercises they know. */
  planningOptions(): Promise<unknown>;
  /** The workout in progress and which of its exercises could be swapped. */
  workoutOptions(): Promise<unknown>;
}

type AnalysisMetric =
  | 'weekly_load'
  | 'session_times'
  | 'intensity_by_set_order'
  | 'exercise_frequency'
  | 'consistency'
  | 'personal_records';

type ActionResult = { ok: true; summary: string } | { ok: false; error: string };

/**
 * Checks for things Reed can propose. Nothing is saved here: a passing proposal is recorded in
 * the turn's effects and saved with the reply, and the person still taps to accept it.
 */
export interface ActionsPort {
  /** Whether Reed may make this exercise for them, or change it. */
  checkExercise(exercise: OwnExercise): Promise<ActionResult>;
  /** `exercises` are the ones made in this turn, which the plan may use before they are saved. */
  checkPlan(plan: unknown, exercises: readonly OwnExercise[]): Promise<ActionResult>;
  checkWorkoutChange(change: unknown, exercises: readonly OwnExercise[]): Promise<ActionResult>;
  /** Whether another background job may start for this person now. */
  checkJob(): Promise<ActionResult>;
}

/** Looking back through what Reed knew and wrote before. Read-only. */
export interface MemoryPort {
  /** Past notes and journal days matching the words, newest first, plus journal days in a date range. */
  recall(args: { query?: string; from?: string; to?: string }): Promise<unknown>;
}

/** Notifies the person's screen that Reed is retrying or switching to the backup model. */
export type RecoveryListener = (phase: 'retrying' | 'backup') => Promise<unknown>;

/** A message the person added while Reed was already replying. */
export type AddedMessage = { content: string; at: number };

/**
 * The reply as the person watches it (docs/state-machines.md §4). Optional: evals and tests run
 * turns without anyone watching. Every call is best effort; a failure never fails the turn.
 */
export interface TurnPort {
  /** What Reed is doing right now, in words the person sees. Moves the reply to looking. */
  setActivity(label: string): Promise<unknown>;
  /** Messages they added since the reply started, taken into this reply. Empty once it is writing. */
  takeAdded(): Promise<AddedMessage[]>;
  /**
   * Moves the reply to writing, unless they added something first and `allowMore`: then those
   * messages are taken in and returned, and the reply keeps thinking.
   */
  startWriting(allowMore: boolean): Promise<AddedMessage[]>;
  /** Sends the holding line as a real message. False when it was too late or one was sent already. */
  sendHoldingLine(text: string): Promise<boolean>;
  /** A Fast reply escalated to Thinking (think_harder). Recorded on the reply. */
  escalate(): Promise<unknown>;
}

/** Photos they sent. Only photos of this person, by the ids shown in the prompt. */
export interface PhotoPort {
  lookAgain(photoId: string, question: string): Promise<string>;
}

export type EnginePorts = {
  data: TrainingDataPort;
  memory: MemoryPort;
  actions: ActionsPort;
  photos?: PhotoPort;
};
