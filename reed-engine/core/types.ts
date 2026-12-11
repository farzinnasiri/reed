// Plain data shapes the engine works with. No Convex, LangChain or React types here, so every
// client of the engine (Convex, scripts, tests, a future MCP server) can use them.

import type { OwnExercise } from '../../domains/workout/own-exercises';
import type { ActiveContext, ActiveContextUpdate, OpenSkill } from '../active-context';
import type { CommitmentDraft, CommitmentRecord } from '../commitments';
import type { OpenQuestion, QuestionDraft } from '../questions';

export type { OpenQuestion, QuestionDraft, Explanation, QuestionAbout } from '../questions';
export type { ActiveContext, ActiveContextUpdate, MountedSkill, OpenSkill } from '../active-context';
export type { CommitmentDraft, CommitmentRecord } from '../commitments';

type Role = 'user' | 'assistant';

export type ConversationMessage = {
  role: Role;
  content: string;
  at: number;
  /** A reaction the user left on Reed's message, or Reed on theirs. */
  reaction?: string;
  /** What came with the message besides the words, in plain language: photos, an interface Reed showed. */
  attached?: string;
};

/**
 * Where Reed is being used. Each surface uses the shared core and adds its own policy.
 * `intake` is the person handing Reed something to take in (notes from another chatbot, a
 * photo of a scale, an old training log) rather than a message to answer.
 */
export type Surface = 'chat' | 'workout' | 'intake' | 'session_review' | 'check_in' | 'background_job';

type NoteKind = 'fact' | 'preference' | 'coaching_style' | 'observation' | 'commitment' | 'health';
type NoteSource = 'user' | 'inferred' | 'onboarding';

/** One thing Reed knows about the person. Facts come from them, observations from patterns. */
export type MemoryNote = {
  key: string;
  kind: NoteKind;
  text: string;
  evidence?: string;
  confidence: number;
  source: NoteSource;
  /** For commitments: the local calendar day it is due, YYYY-MM-DD. */
  dueOn?: string;
  /** Short-lived states ("travelling this week"): the last local day it holds. */
  until?: string;
  /** The local day it was last stated or confirmed, so Reed knows how fresh it is. */
  asOf?: string;
  /** The person wrote or corrected this note themselves. */
  editedByPerson?: boolean;
  updatedAt: number;
};

/** A note Reed wants to write. The host decides whether it may (see the memory rules in the README). */
type NoteDraft = {
  key: string;
  kind: NoteKind;
  text: string;
  evidence?: string;
  confidence: number;
  source: 'user' | 'inferred';
  dueOn?: string;
  until?: string;
};

type JobDraft = { kind: 'analysis' | 'research'; title: string; brief: string };

/** Something they did outside the workout logger and told Reed about. Saved as evidence. */
export type ActivityDraft = {
  title: string;
  /** Normalized practice, e.g. "wakeboarding", "salsa", "bjj". */
  activityType: string;
  /** Local day it happened, YYYY-MM-DD. */
  observedDate: string;
  durationMinutes?: number;
  perceivedLoad: 'light' | 'moderate' | 'hard';
  bodyRegions: string[];
  summary: string;
};

export type ProbeKind = 'camera_markup' | 'quick_test' | 'choices' | 'screenshot_import' | 'map_link';

/**
 * Evidence Reed asks for when the logs can't settle something: the cheapest probe that would
 * change the recommendation. Saved with the reply as a card; the answer lands as evidence.
 */
export type ProbeDraft = {
  kind: ProbeKind;
  /** The short question or instruction on the card. */
  prompt: string;
  /** One line on why this settles it. */
  why?: string;
  /** For `choices`: 2-5 short options. */
  options?: string[];
  /** For `quick_test`. */
  testSpec?: { mode: 'timed_hold' | 'max_reps' | 'number'; label: string; unit?: string };
};

/**
 * Everything a turn wants to change, besides the message itself. Tools only record these; the
 * host saves them together with the reply, so a turn that fails or is replaced changes nothing.
 */
export type TurnEffects = {
  notes: NoteDraft[];
  /** past: it was true and stays part of their history. Otherwise it was wrong or unwanted. */
  retire: Array<{ key: string; reason: string; past?: boolean }>;
  /** A validated plan proposal, saved when the reply is. */
  plan?: unknown;
  /** A validated change to the workout in progress, saved when the reply is. */
  workoutChange?: unknown;
  /** Exercises Reed made because nothing in the catalog is it. Saved with the reply, before the plan that uses them. */
  exercises?: OwnExercise[];
  /** A bodyweight reading they gave Reed (typed, or a photo of a scale). */
  bodyweight?: { kg: number; on?: string };
  jobs: JobDraft[];
  /** Activities they told Reed about, saved as correctable evidence with the reply. */
  activities?: ActivityDraft[];
  /** What the thinker wrote with update_context this turn. Folded into `activeContext`. */
  activeContextUpdate?: ActiveContextUpdate;
  /** The conversation's scratchpad after this turn, saved on the thread with the reply. Absent: leave it as it was; empty: clear it. */
  activeContext?: ActiveContext;
  /** Evidence Reed asked for this turn, saved as a card on the reply. */
  probe?: ProbeDraft;
  /** A commitment Reed proposed this turn, saved as `proposed` with the reply; they tap Start. */
  commitment?: CommitmentDraft;
  /** Changes to the questions Reed is working out (track_question), saved in order with the reply. */
  questions?: QuestionDraft[];
};

/** Reed's journal: one entry per day they talked, in his words. */
type JournalEntry = { day: string; weekday: string; text: string };

type Journey = {
  /** Stable across renames. */
  key: string;
  title: string;
  /** Legacy reflection statuses, or the Map's statuses once memory is consolidated. */
  status: 'active' | 'background' | 'dormant' | 'archived' | 'leading' | 'supporting' | 'seasonal' | 'not_started';
  /** A shift in focus Reed noticed that the person hasn't confirmed. */
  proposedStatus?: string;
  strength: number;
  confidence: number;
  summary: string;
  updatedAt: number;
};

/** Everything Reed carries about a person between conversations. */
export type PersonMemory = {
  /** Reed's picture of the person. Changes a lot early on and settles over time. */
  mentalModel: string | null;
  /** Local day of the last revision. */
  mentalModelUpdatedOn: string | null;
  mentalModelRevisions: number;
  journeys: Journey[];
  /** Notes that are true now. Past notes are found with `recall`. */
  notes: MemoryNote[];
  pastNoteCount: number;
  /** The last couple of weeks of the journal, oldest first. */
  journal: JournalEntry[];
  /** What the person wrote about themselves in the app, when they did. */
  inTheirWords?: { values?: string; howToTalk?: string; constraints?: string; levers?: string };
  /** What is running or proposed, and what resolved lately (reed-engine/commitments.ts). */
  commitments?: CommitmentRecord[];
  /** Questions Reed is working out over days or weeks (reed-engine/questions.ts). Closed ones are found with `recall`. */
  questions?: OpenQuestion[];
};

/** How the person has asked to be coached (Settings → How Reed coaches you). */
export type CoachingAgreement = {
  push: 0 | 1 | 2 | 3;
  language: 'clean' | 'casual' | 'swearing';
  depth: 0 | 1 | 2;
  warmth: 0 | 1 | 2;
  checkIns: 0 | 1 | 2;
  ownWords: string | null;
  /** False until the person has looked at the settings; Reed then also learns from how they respond. */
  setByPerson: boolean;
};

type PersonProfile = {
  displayName: string | null;
  timeZone: string;
  /** Free-text summary of onboarding answers and the training profile, if any. */
  trainingProfile: string | null;
};

export type PhotoKind = 'body' | 'food' | 'data_screen' | 'text' | 'exercise' | 'injury' | 'place_or_equipment' | 'other';

/** A photo on the current message, as the vision step read it. */
type ImageObservation = {
  index: number;
  /** Pass to look_again to ask about this photo. */
  id?: string;
  kind?: PhotoKind;
  narrative: string;
  /** Exact text and numbers it shows. */
  extracted?: string;
  ok: boolean;
};

/** The facts of one moment, rendered into the prompt. */
export type TurnContext = {
  now: number;
  person: PersonProfile;
  memory: PersonMemory;
  /** One line about what the app is showing right now (e.g. "workout in progress"). */
  appState: string;
  /** Recent app events, newest last. */
  timeline: Array<{ at: number; summary: string }>;
  /** How the person is returning: in the flow, after a while, or after a long gap. */
  reentry: 'hot' | 'warm' | 'cold';
  lastMessageAt: number | null;
  recentMessages: ConversationMessage[];
  /** Plain sentences about their current rhythm (streaks, gaps), computed from their logs. */
  momentum: string[];
  /**
   * Plain sentences about their state: load lately against their usual, what they told you or
   * noted about pain, sleep, illness or travel, bodyweight direction (reed-engine/analysis/state.ts).
   */
  state: string[];
  agreement: CoachingAgreement;
  /** Reactions they left lately on older messages that are no longer in `recentMessages`. */
  olderReactions: Array<{ reaction: string; excerpt: string }>;
  /** Mid-workout detail (current exercise and set), when the message came from a session. */
  workoutContext: string | null;
  images: ImageObservation[];
  /** What this conversation is in the middle of: topic, mounted skills, settled points, open questions. */
  activeContext?: ActiveContext | null;
  /** Ids Reed may reference in widgets. */
  widgetChoices: { sessions: Array<{ sessionId: string; endedAt: number }>; presets: Array<{ key: string; label: string }> };
};

export type ReedWidget =
  | { kind: 'session_summary'; sessionId: string }
  | { kind: 'weigh_in' }
  | { kind: 'quick_log'; presetKeys: string[] }
  | { kind: 'plan'; plannedSessionId: string }
  | { kind: 'session_change'; actionId: string }
  | { kind: 'coaching'; setting: CoachingSetting; value: string | number; why: string }
  /** The activities recorded this turn; the host adds their evidence ids when it saves them. */
  | { kind: 'activity_evidence' }
  /** The probe asked this turn; the host adds its id when it saves it. */
  | { kind: 'probe' }
  /** A one-tap link to The Map. */
  | { kind: 'map' }
  /** The commitment proposed this turn; the host adds its id when it saves it. */
  | { kind: 'commitment' };

type CoachingSetting = 'push' | 'language' | 'depth' | 'warmth' | 'checkIns';

/** What Reed attached to a reply besides the text. Collected from tool calls during the turn. */
export type Presentation = {
  widget?: ReedWidget;
  /** A validated generated-UI tree (see reed-engine/ui). */
  ui?: unknown;
  replies?: string[];
  reaction?: string;
};

/**
 * How much thought a reply gets. Fast is the default; Thinking runs the thinker longer and harder
 * and writes with the Thinking voice. A Fast turn can escalate to Thinking (think_harder).
 */
export type ReplyMode = 'fast' | 'thinking';
export const REPLY_MODES: readonly ReplyMode[] = ['fast', 'thinking'];

export type TurnResult = {
  /** The whole reply. For a chat reply, the bubbles joined by blank lines. */
  text: string;
  /** The reply as the chat shows it: one to three bubbles. */
  bubbles?: string[];
  /** The holding line sent while the reply ran long, if one was. */
  holdingLine?: string | null;
  /** Messages they added while Reed was thinking, taken into this reply. */
  added?: Array<{ content: string; at: number }>;
  presentation: Presentation;
  effects: TurnEffects;
  /** What the thinker handed the voice. Kept for tracing and tests. */
  brief: string;
  toolCalls: string[];
  /** The thinking ran out of time; the reply says so. */
  timedOut: boolean;
  /** Where the time went, in ms from the start of the engine run. Replies to the person only. */
  timings?: TurnTimings;
  /** Replies to the person only: the mode it started in, and why it escalated to Thinking, if it did. */
  thinking?: { mode: ReplyMode; escalatedFor: string | null };
  /** Replies to the person only: which models answered the thinker and voice, for dev checks. */
  models?: ModelsUsed;
  /** Replies to the person only: the tool kits the first call carried, and those loaded mid-turn (agents/tool-kits.ts). */
  kits?: { start: string[]; loaded: string[] };
  /** Replies to the person only: the skills open this turn and why, what the thinker read, what stays mounted, and what left. */
  skills?: TurnSkills;
  /** Replies to the person only: every model call's time and tokens, for dev checks. */
  calls?: Array<{ role: string; latencyMs: number; inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningTokens: number }>;
};

/** A turn's skills (reed-engine/skill-lifecycle.ts): what came in, and when it left. */
export type TurnSkills = { open: OpenSkill[]; read: string[]; kept: string[]; left: string[] };

/** Which models actually answered a turn's thinker and voice calls, and whether a backup stepped in. */
export type ModelsUsed = {
  thinker: string[];
  voice: string[];
  /** A thinker or voice call was answered by a model other than that role's primary. */
  backupUsed: boolean;
  /** Thinker or voice calls that failed (and were retried or handed to the backup). */
  failedCalls: number;
};

/** Where a reply's time went, in ms from the start of the engine run. */
export type TurnTimings = {
  /** Gathering and reasoning: thinker rounds, tools and specialists. */
  thinkingMs: number;
  /** Writing the message (including a shortening pass). */
  voiceMs: number;
  totalMs: number;
  /** The first honest progress the person could see (a stage change); null when none was shown. */
  firstSignalMs: number | null;
  /** The first message the person could read: the holding line, or the reply itself. */
  firstMessageMs: number;
};
