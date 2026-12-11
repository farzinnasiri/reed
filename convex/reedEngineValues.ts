import { v, type Infer } from 'convex/values';
import { activityDraftValidator, probeDraftValidator, questionDraftValidator } from './memoryModelValues';
import { commitmentDraftValidator } from './commitmentValues';
import { ownExerciseValidator } from './workout/validators';

// Validators for what the engine hands back to Convex. Kept apart from the functions that use
// them so modules can share them without importing each other.

/** Fast or Thinking (reed-engine ReplyMode). Absent on replies from before the switch: Fast. */
export const replyModeValidator = v.union(v.literal('fast'), v.literal('thinking'));

export const noteKind = v.union(v.literal('fact'), v.literal('preference'), v.literal('coaching_style'), v.literal('observation'), v.literal('commitment'), v.literal('health'));
export type NoteKind = Infer<typeof noteKind>;

export const noteDraftValidator = v.object({
  key: v.string(),
  kind: noteKind,
  text: v.string(),
  evidence: v.optional(v.string()),
  confidence: v.number(),
  source: v.union(v.literal('user'), v.literal('inferred')),
  dueOn: v.optional(v.string()),
  until: v.optional(v.string()),
});

/** The conversation's scratchpad (reed-engine/active-context.ts), kept on the thread between turns. */
export const activeContextValidator = v.object({
  topic: v.union(v.string(), v.null()),
  // Most recently relevant first. `turnsLeft` is from before skills stayed while the conversation
  // is hot (2026-12-10): no longer written or read, and gone from each thread at its next reply.
  mountedSkills: v.array(v.object({ name: v.string(), turnsLeft: v.optional(v.number()) })),
  routedOnce: v.optional(v.array(v.string())),
  // Tool kits used lately (reed-engine/agents/tool-kits.ts). Optional: older scratchpads have none.
  kits: v.optional(v.array(v.object({ name: v.string(), turnsLeft: v.number() }))),
  established: v.array(v.string()),
  openQuestions: v.array(v.string()),
  updatedAt: v.number(),
});

export const jobKind = v.union(v.literal('analysis'), v.literal('research'));

export const turnEffectsValidator = v.object({
  notes: v.array(noteDraftValidator),
  // past: it was true and stays part of their history. Otherwise it was wrong or unwanted.
  retire: v.array(v.object({ key: v.string(), reason: v.string(), past: v.optional(v.boolean()) })),
  plan: v.optional(v.any()),
  workoutChange: v.optional(v.any()),
  // Exercises Reed made (make_exercise), saved before the plan or change that uses them.
  exercises: v.optional(v.array(ownExerciseValidator)),
  bodyweight: v.optional(v.object({ kg: v.number(), on: v.optional(v.string()) })),
  jobs: v.array(v.object({ kind: jobKind, title: v.string(), brief: v.string() })),
  // Activities they told Reed about (wakeboarding Saturday), saved as evidence with the reply.
  activities: v.optional(v.array(activityDraftValidator)),
  // The scratchpad after this turn. Absent: leave the thread's as it is; empty: clear it.
  activeContext: v.optional(activeContextValidator),
  // Evidence Reed asked for (a photo to mark up, a quick test), saved as a card on the reply.
  probe: v.optional(probeDraftValidator),
  // A commitment Reed proposed (propose_commitment), saved as `proposed` with the reply as its card.
  commitment: v.optional(commitmentDraftValidator),
  // Changes to the questions Reed is working out (track_question), applied in order.
  questions: v.optional(v.array(questionDraftValidator)),
});

export type TurnEffects = Infer<typeof turnEffectsValidator>;
export type NoteDraft = Infer<typeof noteDraftValidator>;
