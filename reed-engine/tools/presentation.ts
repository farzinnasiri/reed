import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { MESSAGE_REACTIONS, parseMessageReaction } from '../../domains/reed/reactions';
import type { Presentation, ProbeDraft, ReedWidget, TurnContext, TurnEffects } from '../core/types';

// What a turn produces besides the words: what is attached to the reply, and what it wants to
// change. Tools record here during the turn; the host saves it together with the reply.

export class TurnRecord {
  private state: Presentation = {};
  private notes: string[] = [];
  readonly effects: TurnEffects = { notes: [], retire: [], jobs: [] };

  setWidget(widget: ReedWidget, note: string) {
    // One card per reply: a card that replaces a probe takes its place.
    delete this.effects.probe;
    this.state.widget = widget;
    this.notes.push(note);
  }

  /** A probe card. The probe itself is created when the reply is saved. */
  setProbe(probe: ProbeDraft, note: string) {
    this.setWidget({ kind: 'probe' }, note);
    this.effects.probe = probe;
  }

  setReplies(replies: string[]) {
    this.state.replies = replies;
  }

  setReaction(reaction: string) {
    this.state.reaction = reaction;
  }

  /** A plan or swap card. The card itself is created when the proposal is saved with the reply. */
  setProposal(kind: 'plan' | 'workoutSwap', value: unknown, note: string) {
    delete this.state.widget;
    delete this.effects.plan;
    delete this.effects.workoutSwap;
    delete this.effects.probe;
    this.effects[kind] = value;
    this.notes.push(note);
  }

  get presentation(): Presentation {
    return { ...this.state };
  }

  /** Plain-language list of attachments, so the voice can refer to them. */
  describe() {
    return this.notes;
  }

  /** What survives a turn that ran out of time: notes, but no half-made cards, proposals, probes, activity records or scratchpad edits. */
  abandon() {
    this.state = {};
    this.notes = [];
    delete this.effects.plan;
    delete this.effects.workoutSwap;
    delete this.effects.activities;
    delete this.effects.activeContextUpdate;
    delete this.effects.probe;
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
    description: 'Attach an app card under your reply: a past workout summary, a weigh-in entry, quick-log presets, or a link to their Map when the reply is about their journeys or focus. These open manual flows; they do not log anything.',
    schema: z.object({
      kind: z.enum(['session_summary', 'weigh_in', 'quick_log', 'map']),
      sessionId: z.string().optional().describe('For session_summary: one of the recent ended session ids from the context'),
      presetKeys: z.array(z.string()).optional().describe('For quick_log: preset keys from the context'),
    }),
  });

  const askProbe = tool(input => {
    const probe = toProbeDraft(input);
    if (typeof probe === 'string') return `Not attached: ${probe}`;
    record.setProbe(probe, `A card asking them: "${probe.prompt}" (${PROBE_NOTES[probe.kind]}). It has a skip, so they are never stuck.`);
    return 'A probe card will appear under your reply. Say in a sentence what you cannot see and why this settles it; do not repeat the card.';
  }, {
    name: 'ask_probe',
    description: 'When their logs cannot settle what is limiting a skill or movement, ask for the cheapest evidence that would change your recommendation, as a card under your reply: camera_markup (a photo they mark up), quick_test (a timed hold, max reps, or one number), choices (2-5 taps), screenshot_import (a screenshot from another app), map_link (have them check their Map). One per reply; it replaces any other card.',
    schema: z.object({
      kind: z.enum(['camera_markup', 'quick_test', 'choices', 'screenshot_import', 'map_link']),
      prompt: z.string().min(3).max(180).describe('The short question or instruction on the card, in your voice, e.g. "Side-on photo of your handstand: circle where it bends"'),
      why: z.string().max(200).optional().describe('One line on why this settles it'),
      options: z.array(z.string().min(1).max(48)).min(2).max(5).optional().describe('For choices: 2-5 short options in their words'),
      testSpec: z.object({
        mode: z.enum(['timed_hold', 'max_reps', 'number']),
        label: z.string().min(2).max(48).describe('What they test, e.g. "Hollow body hold"'),
        unit: z.string().max(16).optional().describe('For number or max_reps: the unit, e.g. "reps", "kg", "cm"'),
      }).optional().describe('For quick_test'),
    }),
  });

  const suggestReplies = tool(async ({ replies }) => {
    const clean = sanitizeReplies(replies);
    if (!clean.length) return 'None kept. Each must be under 24 characters, no emoji.';
    record.setReplies(clean);
    return `Suggested replies set: ${clean.join(' | ')}`;
  }, {
    name: 'suggest_replies',
    description: 'Offer 1-3 short replies the person is likely to send next, each under 24 characters, written in their voice. Skip when there is no obvious next message.',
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
    description: `React to the person's current message with one emoji, the way a friend would on a real moment: an achievement, a joke, a setback. Most messages need none. One of ${MESSAGE_REACTIONS.join(' ')}.`,
    schema: z.object({ emoji: z.string() }),
  });

  const suggestCoaching = tool(({ setting, value, why }) => {
    const allowed: Record<string, Array<string | number>> = { push: [0, 1, 2, 3], language: ['clean', 'casual', 'swearing'], depth: [0, 1, 2], warmth: [0, 1, 2], checkIns: [0, 1, 2] };
    if (!allowed[setting]?.includes(value)) return `Not suggested: ${setting} takes one of ${allowed[setting]?.join(', ')}.`;
    record.setWidget({ kind: 'coaching', setting, value, why }, `A card suggesting they change "${setting}" in how you coach them. They decide; strong language and the hardest push need their consent in Settings.`);
    return 'A suggestion card will appear under your reply.';
  }, {
    name: 'suggest_coaching_change',
    description: 'Suggest a change to how they asked to be coached (push 0-3 gentle to relentless, language clean/casual/swearing, depth 0-2, warmth 0-2, checkIns 0-2) when their messages clearly show they want something different. Never change it yourself; they accept it.',
    schema: z.object({
      setting: z.enum(['push', 'language', 'depth', 'warmth', 'checkIns']),
      value: z.union([z.number().int(), z.string()]),
      why: z.string().max(160).describe('One sentence, in your voice, saying what you noticed'),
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
