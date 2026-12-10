import { v, type Infer } from 'convex/values';
import type { NoteKind } from './reedEngineValues';

// Validators and pure conversions for the consolidated memory model (docs/plan.md, "The model we
// are moving to"): evidence, beliefs, journeys and the person. Kept apart from the functions so
// the schema and several modules can share them without importing each other.

export const evidenceKind = v.union(v.literal('activity'), v.literal('observation'), v.literal('measurement'), v.literal('photo'), v.literal('import'), v.literal('probe'));
export const perceivedLoad = v.union(v.literal('light'), v.literal('moderate'), v.literal('hard'));
export const evidenceSource = v.union(v.literal('chat'), v.literal('quick_log'), v.literal('session'), v.literal('photo'), v.literal('import'));
export const evidenceConfidence = v.union(v.literal('stated'), v.literal('inferred'), v.literal('measured'));
export const evidenceStatus = v.union(v.literal('active'), v.literal('corrected'), v.literal('removed'));
export type PerceivedLoad = Infer<typeof perceivedLoad>;

export const probeKind = v.union(v.literal('camera_markup'), v.literal('quick_test'), v.literal('choices'), v.literal('screenshot_import'), v.literal('map_link'));
export const probeTestSpec = v.object({ mode: v.union(v.literal('timed_hold'), v.literal('max_reps'), v.literal('number')), label: v.string(), unit: v.optional(v.string()) });
/** A probe Reed asked for during a turn, saved with the reply (convex/reedProbes.ts). */
export const probeDraftValidator = v.object({
  kind: probeKind,
  prompt: v.string(),
  why: v.optional(v.string()),
  options: v.optional(v.array(v.string())),
  testSpec: v.optional(probeTestSpec),
});
export type ProbeDraft = Infer<typeof probeDraftValidator>;

export const beliefScope = v.union(v.literal('person'), v.literal('journey'), v.literal('training'), v.literal('health'), v.literal('lever'));
export const beliefConfidence = v.union(v.literal('guessing'), v.literal('fairly_sure'), v.literal('confident'));
export const beliefSource = v.union(v.literal('user'), v.literal('inferred'), v.literal('onboarding'), v.literal('migrated'));
// hypothesis and ruled_out: an explanation of a question Reed is working out (convex/questions.ts).
// Neither is carried as a note; the question shows them.
export const beliefStatus = v.union(v.literal('active'), v.literal('past'), v.literal('retired'), v.literal('hypothesis'), v.literal('ruled_out'));
export type BeliefScope = Infer<typeof beliefScope>;
export type BeliefConfidence = Infer<typeof beliefConfidence>;

/** Questions Reed is working out over days or weeks (reed-engine/questions.ts). */
export const questionAbout = v.union(v.literal('health'), v.literal('training'), v.literal('person'));
export const questionStatus = v.union(v.literal('open'), v.literal('closed'));
// A new explanation, or a change to one by key (reed-engine/questions.ts ExplanationChange).
const explanationChangeValidator = v.object({
  key: v.string(),
  text: v.optional(v.string()),
  confidence: v.optional(beliefConfidence),
  evidence: v.optional(v.string()),
  test: v.optional(v.string()),
  ruledOut: v.optional(v.string()),
});
/** One change to a question from a turn (track_question), saved with the reply. */
export const questionDraftValidator = v.object({
  key: v.string(),
  ask: v.optional(v.string()),
  about: v.optional(questionAbout),
  explanations: v.optional(v.array(explanationChangeValidator)),
  close: v.optional(v.object({ conclusion: v.string(), held: v.optional(v.string()) })),
  // Set by the turn: skills open while the question was worked on (reed-engine/skill-lifecycle.ts).
  skills: v.optional(v.array(v.string())),
});

export const journeyStatus = v.union(v.literal('leading'), v.literal('supporting'), v.literal('seasonal'), v.literal('dormant'), v.literal('not_started'), v.literal('archived'));
export type JourneyStatus = Infer<typeof journeyStatus>;
export type LegacyJourneyStatus = 'active' | 'background' | 'dormant' | 'archived';

/** What Reed recorded from a conversation: an activity the person did outside the logger. */
export const activityDraftValidator = v.object({
  title: v.string(),
  activityType: v.string(),
  observedDate: v.string(),
  durationMinutes: v.optional(v.number()),
  perceivedLoad,
  bodyRegions: v.array(v.string()),
  summary: v.string(),
});
export type ActivityDraft = Infer<typeof activityDraftValidator>;

const SCOPE_FOR_KIND: Record<NoteKind, BeliefScope> = {
  fact: 'person',
  preference: 'person',
  commitment: 'person',
  coaching_style: 'lever',
  health: 'health',
  observation: 'training',
};
const KIND_FOR_SCOPE: Record<BeliefScope, NoteKind> = { person: 'fact', lever: 'coaching_style', health: 'health', training: 'observation', journey: 'observation' };

export const scopeForKind = (kind: NoteKind) => SCOPE_FOR_KIND[kind];

/** The note kind a belief renders as: the one it was written with, else one implied by its scope. */
export function kindOfBelief(belief: { kind?: NoteKind; scope: BeliefScope; dueOn?: string }): NoteKind {
  return belief.kind ?? (belief.dueOn ? 'commitment' : KIND_FOR_SCOPE[belief.scope]);
}

/** Notes carried a 0-1 score; beliefs say it in words. The defaults (0.6 inferred, 0.9 said) round-trip. */
export function confidenceFromScore(score: number): BeliefConfidence {
  const value = Number.isFinite(score) ? score : 0.5;
  return value >= 0.8 ? 'confident' : value >= 0.5 ? 'fairly_sure' : 'guessing';
}

export function scoreFromConfidence(confidence: BeliefConfidence) {
  return confidence === 'confident' ? 0.9 : confidence === 'fairly_sure' ? 0.6 : 0.4;
}

/** Background reflection still speaks the old journey statuses. */
export function journeyStatusFromLegacy(status: LegacyJourneyStatus): JourneyStatus {
  return status === 'active' ? 'leading' : status === 'background' ? 'supporting' : status;
}

/** How strongly a status runs through their training, for the prompt's journey list. */
export function strengthOfJourneyStatus(status: JourneyStatus) {
  return status === 'leading' ? 0.9 : status === 'supporting' ? 0.6 : status === 'seasonal' ? 0.5 : status === 'dormant' ? 0.3 : status === 'not_started' ? 0.2 : 0;
}
