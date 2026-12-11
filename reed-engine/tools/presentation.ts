import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { MESSAGE_REACTIONS, parseMessageReaction } from '../../domains/reed/reactions';
import type { OwnExercise } from '../../domains/workout/own-exercises';
import { checkCommitmentDraft, COMMITMENT_LEVERS, COMMITMENT_TEXT_LIMITS, MAX_ACTIVE_COMMITMENTS, MAX_COMMITMENT_DAYS, MAX_RESERVE_SKIPS, MAX_TARGET_COUNT, type CommitmentLever } from '../commitments';
import type { CommitmentDraft, Presentation, ProbeDraft, ReedWidget, TurnContext, TurnEffects } from '../core/types';
import { experimentProblem, questionsAfter } from '../questions';

// What a turn produces besides the words: what is attached to the reply, and what it wants to
// change. Tools record here during the turn; the host saves it together with the reply.

export class TurnRecord {
  private state: Presentation = {};
  private notes: string[] = [];
  readonly effects: TurnEffects = { notes: [], retire: [], jobs: [] };

  setWidget(widget: ReedWidget, note: string) {
    // One card per reply: a card that replaces a probe or a proposed commitment takes its place.
    delete this.effects.probe;
    delete this.effects.commitment;
    this.state.widget = widget;
    this.notes.push(note);
  }

  /** A probe card. The probe itself is created when the reply is saved. */
  setProbe(probe: ProbeDraft, note: string) {
    this.setWidget({ kind: 'probe' }, note);
    this.effects.probe = probe;
  }

  /** A commitment card. The commitment is saved as `proposed` with the reply; they tap Start. */
  setCommitment(commitment: CommitmentDraft, note: string) {
    delete this.effects.plan;
    delete this.effects.workoutChange;
    this.setWidget({ kind: 'commitment' }, note);
    this.effects.commitment = commitment;
  }

  setReplies(replies: string[]) {
    this.state.replies = replies;
  }

  setReaction(reaction: string) {
    this.state.reaction = reaction;
  }

  /** A plan or workout-change card. The card itself is created when the proposal is saved with the reply. */
  setProposal(kind: 'plan' | 'workoutChange', value: unknown, note: string) {
    delete this.state.widget;
    delete this.effects.plan;
    delete this.effects.workoutChange;
    delete this.effects.probe;
    delete this.effects.commitment;
    this.effects[kind] = value;
    this.notes.push(note);
  }

  /** An exercise Reed made. Making it again, by id, replaces it. */
  addExercise(exercise: OwnExercise, note: string) {
    this.effects.exercises = [...(this.effects.exercises ?? []).filter(({ exerciseId }) => exerciseId !== exercise.exerciseId), exercise];
    this.notes.push(note);
  }

  get presentation(): Presentation {
    return { ...this.state };
  }

  /** Plain-language list of attachments, so the voice can refer to them. */
  describe() {
    return this.notes;
  }

  /** What survives a turn that ran out of time: notes and question changes, but no half-made cards, proposals, exercises, probes, commitments, activity records or scratchpad edits. */
  abandon() {
    this.state = {};
    this.notes = [];
    delete this.effects.plan;
    delete this.effects.workoutChange;
    delete this.effects.exercises;
    delete this.effects.activities;
    delete this.effects.activeContextUpdate;
    delete this.effects.probe;
    delete this.effects.commitment;
  }
}

const MAX_REPLY_CHARACTERS = 24;

export function sanitizeReplies(value: string[]) {
  const seen = new Set<string>();
  const replies: string[] = [];
  for (const item of value) {
    const reply = item.trim().replace(/[.!,:;…]+$/u, '');
    const key = reply.toLowerCase();
    if (!reply || /\p{Extended_Pictographic}/u.test(reply) || Array.from(reply).length > MAX_REPLY_CHARACTERS || seen.has(key)) continue;
    seen.add(key);
    replies.push(reply);
    if (replies.length === 3) break;
  }
  return replies;
}

export function presentationTools(record: TurnRecord, context: Pick<TurnContext, 'widgetChoices'>, options: { reactionAllowed: boolean }) {
  const showWidget = tool(async input => {
    if (input.kind === 'map') {
      record.setWidget({ kind: 'map' }, 'A link to their Map (journeys, focus and what you believe about each).');
      return 'Attached a link to their Map.';
    }
    if (input.kind === 'weigh_in') {
      record.setWidget({ kind: 'weigh_in' }, 'A weigh-in card (opens the weight entry).');
      return 'Attached a weigh-in card.';
    }
    if (input.kind === 'quick_log') {
      const enabled = new Set(context.widgetChoices.presets.map(preset => preset.key));
      const keys = [...new Set((input.presetKeys ?? []).filter(key => enabled.has(key)))].slice(0, 6);
      if (!keys.length) return `No valid preset keys. Available: ${[...enabled].join(', ') || 'none'}.`;
      record.setWidget({ kind: 'quick_log', presetKeys: keys }, `A quick-log card for: ${keys.join(', ')}.`);
      return 'Attached a quick-log card.';
    }
    const session = context.widgetChoices.sessions.find(choice => choice.sessionId === input.sessionId);
    if (!session) return `That session id is not available. Recent ended sessions: ${context.widgetChoices.sessions.map(choice => choice.sessionId).join(', ') || 'none'}.`;
    record.setWidget({ kind: 'session_summary', sessionId: session.sessionId }, 'A summary card of that workout.');
    return 'Attached the workout summary card.';
  }, {
    name: 'show_widget',
    description: 'Attach an app card under your reply (opens a manual flow, logs nothing): a past workout, a weigh-in entry, quick-log presets, or their Map when the reply is about journeys or focus.',
    schema: z.object({
      kind: z.enum(['session_summary', 'weigh_in', 'quick_log', 'map']),
      sessionId: z.string().optional().describe('session_summary: an id from the context'),
      presetKeys: z.array(z.string()).optional().describe('quick_log: keys from the context'),
    }),
  });

  const askProbe = tool(input => {
    const probe = toProbeDraft(input);
    if (typeof probe === 'string') return `Not attached: ${probe}`;
    record.setProbe(probe, `A card asking them: "${probe.prompt}" (${PROBE_NOTES[probe.kind]}). It has a skip, so they are never stuck.`);
    return 'A probe card will appear under your reply. Say in a sentence what you cannot see and why this settles it; do not repeat the card.';
  }, {
    name: 'ask_probe',
    description: 'A card asking for the cheapest evidence that would change your call when logs can\'t settle it: camera_markup (a photo they mark up), quick_test (a hold, max reps or one number), choices (a few taps), screenshot_import (numbers from another app), map_link (which journey leads). One per reply; replaces any other card.',
    schema: z.object({
      kind: z.enum(['camera_markup', 'quick_test', 'choices', 'screenshot_import', 'map_link']),
      prompt: z.string().min(3).max(180).describe('In your voice, e.g. "Side-on photo of your handstand: circle where it bends"'),
      why: z.string().max(200).optional(),
      options: z.array(z.string().min(1).max(48)).min(2).max(5).optional().describe('choices: in their words'),
      testSpec: z.object({
        mode: z.enum(['timed_hold', 'max_reps', 'number']),
        label: z.string().min(2).max(48).describe('e.g. "Hollow body hold"'),
        unit: z.string().max(16).optional(),
      }).optional().describe('quick_test only'),
    }),
  });

  const suggestReplies = tool(async ({ replies }) => {
    const clean = sanitizeReplies(replies);
    if (!clean.length) return 'None kept. Each must be under 24 characters, no emoji.';
    record.setReplies(clean);
    return `Suggested replies set: ${clean.join(' | ')}`;
  }, {
    name: 'suggest_replies',
    description: 'Up to 3 replies they are likely to send next, under 24 characters, in their voice. Skip when there is no obvious next message.',
    schema: z.object({ replies: z.array(z.string()) }),
  });

  const react = tool(async ({ emoji }) => {
    if (!options.reactionAllowed) return 'Not now: you reacted recently.';
    const reaction = parseMessageReaction(emoji);
    if (!reaction) return `Use one of ${MESSAGE_REACTIONS.join(' ')}.`;
    record.setReaction(reaction);
    return 'Reaction set.';
  }, {
    name: 'react',
    description: `React to their message on a real moment (an achievement, a joke, a setback). Most need none. One of ${MESSAGE_REACTIONS.join(' ')}.`,
    schema: z.object({ emoji: z.string() }),
  });

  const suggestCoaching = tool(({ setting, value, why }) => {
    const allowed: Record<string, Array<string | number>> = { push: [0, 1, 2, 3], language: ['clean', 'casual', 'swearing'], depth: [0, 1, 2], warmth: [0, 1, 2], checkIns: [0, 1, 2] };
    if (!allowed[setting]?.includes(value)) return `Not suggested: ${setting} takes one of ${allowed[setting]?.join(', ')}.`;
    record.setWidget({ kind: 'coaching', setting, value, why }, `A card suggesting they change "${setting}" in how you coach them. They decide; strong language and the hardest push need their consent in Settings.`);
    return 'A suggestion card will appear under your reply.';
  }, {
    name: 'suggest_coaching_change',
    description: 'Suggest changing how they asked to be coached when their messages clearly show they want something different; they accept it. push 0-3, language clean/casual/swearing, depth 0-2, warmth 0-2, checkIns 0-2.',
    schema: z.object({
      setting: z.enum(['push', 'language', 'depth', 'warmth', 'checkIns']),
      value: z.union([z.number().int(), z.string()]),
      why: z.string().max(160).describe('What you noticed, in your voice'),
    }),
  });

  return [showWidget, askProbe, suggestReplies, react, suggestCoaching];
}

const PROBE_NOTES: Record<ProbeDraft['kind'], string> = {
  camera_markup: 'they take or choose a photo and mark it up',
  quick_test: 'a quick test they record on the card',
  choices: 'options they tap',
  screenshot_import: 'they share a screenshot',
  map_link: 'a link to their Map',
};

type ProbeInput = { kind: ProbeDraft['kind']; prompt: string; why?: string; options?: string[]; testSpec?: ProbeDraft['testSpec'] };

/** The probe as saved, or what is missing. Only the fields its kind uses are kept. */
export function toProbeDraft(input: ProbeInput): ProbeDraft | string {
  const prompt = input.prompt.trim();
  const why = input.why?.trim();
  const base: ProbeDraft = { kind: input.kind, prompt, ...(why ? { why } : {}) };
  if (input.kind === 'choices') {
    const options = [...new Set((input.options ?? []).map(option => option.trim()).filter(Boolean))];
    return options.length >= 2 ? { ...base, options: options.slice(0, 5) } : 'choices needs 2-5 options.';
  }
  if (input.kind === 'quick_test') {
    if (!input.testSpec) return 'quick_test needs a testSpec (mode and label).';
    const { mode, label, unit } = input.testSpec;
    return { ...base, testSpec: { mode, label: label.trim(), ...(mode !== 'timed_hold' && unit?.trim() ? { unit: unit.trim() } : {}) } };
  }
  return base;
}

function localToday(now: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(now));
}

/**
 * Chat only. Proposes one bounded commitment as a card under the reply: nothing runs until they
 * tap Start, and the card follows it to its proof. Bounds are checked here against their local day
 * so Reed hears what to fix, and again when the reply is saved.
 */
export function commitmentTool(record: TurnRecord, context: Pick<TurnContext, 'now' | 'person' | 'memory'>) {
  return tool(input => {
    const running = (context.memory.commitments ?? []).filter(item => item.status === 'active').length;
    if (running >= MAX_ACTIVE_COMMITMENTS) return `Not proposed: ${MAX_ACTIVE_COMMITMENTS} commitments are already running. Ask which one to finish or let go first.`;
    const woop = { wish: input.woopWish, outcome: input.woopOutcome, obstacle: input.woopObstacle, ifThen: input.woopIfThen };
    const today = localToday(context.now, context.person.timeZone);
    // An experiment tests a live explanation, including one track_question added earlier this turn.
    const experimentIssue = input.experiment ? experimentProblem(questionsAfter(context.memory.questions ?? [], record.effects.questions ?? [], today), input.experiment) : null;
    if (experimentIssue) return `Not proposed: ${experimentIssue}`;
    const checked = checkCommitmentDraft({
      title: input.title,
      finishLine: input.finishLine,
      dose: input.dose,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
      ...(input.targetCount !== undefined ? { targetCount: input.targetCount } : {}),
      ...(input.reserveSkips !== undefined ? { reserveSkips: input.reserveSkips } : {}),
      woop,
      ...(input.leverUsed ? { leverUsed: input.leverUsed } : {}),
      ...(input.experiment ? { experiment: input.experiment } : {}),
    }, today);
    if (typeof checked === 'string') return `Not proposed: ${checked}`;
    const progress = checked.targetCount ? `${checked.targetCount} times` : 'no fixed count';
    const experiment = checked.experiment ? ` It is an experiment; at the end: ${checked.experiment.check}.` : '';
    record.setCommitment(checked, `A commitment card: "${checked.title}" (${checked.dose}; ${progress}; ${checked.startsOn} to ${checked.endsOn}; ${checked.reserveSkips} reserve skips). They tap Start it or Not now; nothing runs until they say yes.${experiment}`);
    return 'A commitment card will appear under your reply. Say in a sentence why this one and this size; do not repeat the card.';
  }, {
    name: 'propose_commitment',
    description: `One bounded commitment or challenge as a card they accept with a tap: a finish line, a small dose, at most ${MAX_COMMITMENT_DAYS} days (inclusive). Only once they want it and you have its shape (commitments-and-challenges skill). Replaces any other card. woop*: their WOOP in their words.`,
    schema: z.object({
      title: z.string().min(2).max(COMMITMENT_TEXT_LIMITS.title).describe('e.g. "Handstand block"'),
      finishLine: z.string().min(2).max(COMMITMENT_TEXT_LIMITS.finishLine).describe('e.g. "8 handstand sessions before the trip"'),
      dose: z.string().min(2).max(COMMITMENT_TEXT_LIMITS.dose).describe('e.g. "10 minutes of wall holds"'),
      startsOn: z.string(),
      endsOn: z.string(),
      targetCount: z.number().int().min(1).max(MAX_TARGET_COUNT).optional().describe('When the finish line is a count of doses'),
      reserveSkips: z.number().int().min(0).max(MAX_RESERVE_SKIPS).optional().describe('Default 2'),
      woopWish: z.string().max(COMMITMENT_TEXT_LIMITS.woop).optional(),
      woopOutcome: z.string().max(COMMITMENT_TEXT_LIMITS.woop).optional(),
      woopObstacle: z.string().max(COMMITMENT_TEXT_LIMITS.woop).optional(),
      woopIfThen: z.string().max(COMMITMENT_TEXT_LIMITS.woop).optional().describe('"If [obstacle], then I [action]"'),
      leverUsed: z.enum(COMMITMENT_LEVERS as [CommitmentLever, ...CommitmentLever[]]).optional().describe('The framing you pitched it with'),
      experiment: z.object({ question: z.string(), explanation: z.string(), check: z.string().describe('At the end, e.g. "re-test the squat"') }).optional().describe('Tests an open question\'s explanation (keys)'),
    }),
  });
}
