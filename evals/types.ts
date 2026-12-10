import type { AthleteYear } from '../convex/devSeedAthlete';
import type { OnboardingAnswers } from '../domains/profile/onboarding';
import type { CoachingAgreement, ConversationMessage, Explanation, MemoryNote, QuestionAbout, ReplyMode, TurnContext, TurnEffects, TurnSkills, TurnTimings } from '../reed-engine';

// Shapes shared by the eval harness: personas (a fixed world to talk to), cases (what to say to
// it and what good looks like), and what a run records.

export type PersonaKey = 'john' | 'alex';

/** A goal as the app stores it, with the exercise by catalogue name. */
export type PersonaGoal = {
  title: string;
  previewText: string;
  startsAt: number;
  endsAt: number;
  exercise: string | null;
  rule: {
    cadence: 'once' | 'daily' | 'weekly' | 'total';
    metricKind: 'exerciseMaxLoadKg' | 'exerciseTotalReps' | 'exerciseBestHoldSeconds' | 'cardioDistanceMeters' | 'sessionCount' | 'trainingDays';
    threshold: number;
    thresholdUnit: string;
  };
};

/** A note Reed wrote earlier. `at` is when; notes written after a case's moment are left out. */
export type PersonaNote = Omit<MemoryNote, 'updatedAt' | 'confidence'> & { at: number; confidence?: number; status: 'active' | 'past' };

/**
 * A question Reed was working out, as it stands at the persona's moment. `at` is when it was
 * opened; questions opened after a case's moment are left out. An explanation with `ruledOut`
 * was ruled out for that reason.
 */
export type PersonaQuestion = {
  at: number;
  key: string;
  question: string;
  about: QuestionAbout;
  explanations: Array<Explanation & { ruledOut?: string }>;
};

/**
 * One person's world, frozen: profile, training history, goals, and what Reed remembers.
 * Loaded into an in-memory Convex backend (see backend.ts) so the engine reads it through the
 * same queries production uses. Anything dated after a case's `now` is left out.
 */
export type PersonaSnapshot = {
  key: PersonaKey;
  displayName: string;
  timeZone: string;
  /** When the account was made. Journey windows never reach back past it. */
  createdAt: number;
  /** The default moment cases happen at. */
  now: number;
  onboarding: OnboardingAnswers;
  year: AthleteYear;
  goals: PersonaGoal[];
  notes: PersonaNote[];
  questions?: PersonaQuestion[];
  journal: Array<{ day: string; text: string }>;
  /** Revisions of Reed's picture of them; the latest one written before the moment is used. */
  mentalModels: Array<{ text: string; at: number }>;
  /** Earlier chat, oldest first. Cases see what was said before their moment. */
  conversation: ConversationMessage[];
  /** What is true in the data, for the judge. Generated from the data, never hand-copied. */
  facts: string[];
};

type TurnView = { reply: string; toolCalls: ToolCallRecord[]; effects: TurnEffects; brief: string; context: TurnContext };

/** A deterministic check on one reply. `test` returns true when the reply passes. */
export type CaseAssertion =
  | { name: string; mustMatch: RegExp }
  | { name: string; mustNotMatch: RegExp }
  | { name: string; test: (turn: TurnView) => boolean };

/**
 * One message from the person, then Reed's reply. With `addedWhileThinking`, those messages arrive
 * while Reed is still thinking about the first (double texting); the reply must take them in.
 */
export type EvalTurn = string | { message: string; addedWhileThinking: string[] };

export const turnMessage = (turn: EvalTurn) => (typeof turn === 'string' ? turn : turn.message);
export const turnAdded = (turn: EvalTurn) => (typeof turn === 'string' ? [] : turn.addedWhileThinking);

export type EvalCase = {
  id: string;
  persona: PersonaKey;
  title: string;
  /** One message, or several sent in order (each waits for Reed's reply). */
  turns: EvalTurn[];
  /** What good looks like and what fails, in plain words, for the judge and the transcript. */
  expect: { good: string; fail?: string };
  /**
   * Behaviour the judge must confirm, one plain line each ("did not prescribe rest"). Every line
   * must be met for the judge to pass the case. Use it for judgement no pattern can check.
   */
  rubric?: string[];
  /** The moment, if not the persona's default. Epoch ms. */
  now?: number;
  agreement?: Partial<CoachingAgreement>;
  reentry?: TurnContext['reentry'];
  /** Replaces the conversation that came before the case. */
  recentMessages?: ConversationMessage[];
  /** Notes true at that moment only for this case. */
  extraNotes?: Array<Omit<MemoryNote, 'updatedAt'>>;
  /** The reply must rest on at least one data or memory lookup. */
  requireDataTool?: boolean;
  /** No lookups at all: the message needs none. */
  forbidTools?: boolean;
  /** Words allowed, if tighter than the surface's budget. */
  wordBudget?: number;
  latencyCeilingMs?: number;
  assertions?: CaseAssertion[];
  /** Where it came from: a red-team probe number, or a flagged reply. */
  source?: string;
};

export type ToolCallRecord = {
  role: string;
  name: string;
  args: unknown;
  output: string;
  latencyMs: number;
  error?: string;
};

export type LlmCallRecord = {
  role: string;
  span: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  /** Prompt tokens served from cache. Absent in runs recorded before 2026-12-08. */
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number | null;
  costSource: 'openrouter' | 'price-table' | 'unknown';
  error?: string;
};

export type PhaseName = 'thinking' | 'voice' | 'firstSignal' | 'firstMessage' | 'final';

export type TokenTotals = { calls: number; input: number; cached: number; output: number; reasoning: number; cacheHitRate: number | null; latencyMs: number };

export type CheckResult = { name: string; pass: boolean; detail: string };

export type JudgeScore = { score: number; reason: string };
/** One of the case's rubric lines, as the judge answered it. */
export type RubricVerdict = { check: string; met: boolean; reason: string };
export type JudgeResult = {
  model: string;
  grounding: JudgeScore;
  usefulness: JudgeScore;
  brevity: JudgeScore;
  tone: JudgeScore;
  /** The case's rubric lines, in order. Absent when the case has none, and in runs before 2026-12-10. */
  rubric?: RubricVerdict[];
  overallPass: boolean;
  costUsd: number | null;
  latencyMs: number;
};

export type TurnRecordOut = {
  message: string;
  now: number;
  /** What they sent while Reed was thinking, and whether the reply took each in. Absent before 2026-12-08. */
  added?: Array<{ content: string; taken: boolean }>;
  /** The whole reply, bubbles joined by blank lines. */
  reply: string;
  /** The reply as the chat shows it: one to three bubbles. Absent before 2026-12-08. */
  bubbles?: string[];
  /** The holding line, if Reed sent one while he worked. */
  holdingLine?: string | null;
  /** The progress labels the person saw, in order ("Looking at your squat"). */
  activity?: string[];
  brief: string;
  words: number;
  latencyMs: number;
  timedOut: boolean;
  costUsd: number;
  toolCalls: ToolCallRecord[];
  llmCalls: LlmCallRecord[];
  effects: TurnEffects;
  widget: string | null;
  /** Where the time went (absent in runs recorded before 2026-12-08). */
  timings?: TurnTimings;
  /** The mode the turn started in and why it escalated to Thinking, if it did (absent before 2026-12-10). */
  thinking?: { mode: ReplyMode; escalatedFor: string | null };
  /** Tool kits the first call carried, and those loaded mid-turn with load_tools (absent before 2026-12-10). */
  kits?: { start: string[]; loaded: string[] };
  /** The skills open and why, what was read, what stays mounted and what left (absent before 2026-12-10). */
  skills?: TurnSkills;
};

export type CaseResult = {
  id: string;
  persona: PersonaKey;
  title: string;
  source?: string;
  expect: EvalCase['expect'];
  rubric?: string[];
  turns: TurnRecordOut[];
  checks: CheckResult[];
  judge: JudgeResult | null;
  judgeError?: string;
  error?: string;
  /** Context the engine saw on the first turn, rendered, for the transcript. */
  contextSummary: string;
};

export type RunSummary = {
  label: string;
  startedAt: string;
  finishedAt: string;
  gitCommit: string | null;
  models: Record<string, string>;
  judgeModel: string | null;
  /** `replyMode` is absent in runs recorded before 2026-12-10 (all Fast, on the Neon voice). */
  options: { concurrency: number; judge: boolean; filters: string[]; replyMode?: ReplyMode };
  totals: {
    cases: number;
    errors: number;
    hardChecks: { passed: number; total: number };
    casesPassingHardChecks: number;
    /** `rubric` counts case rubric lines met; absent in runs before 2026-12-10. */
    judge: { scored: number; overallPass: number; grounding: number | null; usefulness: number | null; brevity: number | null; tone: number | null; rubric?: { met: number; total: number } };
    latencyMs: { p50: number | null; p95: number | null };
    /** Per-phase latency percentiles. Absent in runs recorded before 2026-12-08. */
    phases?: Record<PhaseName, { p50: number | null; p95: number | null }>;
    /** Prompt, cache and output tokens per role (thinker, voice, holding, specialists). */
    tokens?: Record<string, TokenTotals>;
    costUsd: { total: number; perTurn: number | null; judge: number; byRole?: Record<string, number> };
  };
  cases: CaseResult[];
};
