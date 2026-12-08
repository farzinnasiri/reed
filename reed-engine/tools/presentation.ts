import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { MESSAGE_REACTIONS, parseMessageReaction } from '../../domains/reed/reactions';
import type { Presentation, ReedWidget, TurnContext, TurnEffects } from '../core/types';
import { parseReedUi } from '../ui/catalog';
import { describeReedUi } from '../ui/types';

// What a turn produces besides the words: what is attached to the reply, and what it wants to
// change. Tools record here during the turn; the host saves it together with the reply.

export class TurnRecord {
  private state: Presentation = {};
  private notes: string[] = [];
  readonly effects: TurnEffects = { notes: [], retire: [], jobs: [] };

  setWidget(widget: ReedWidget, note: string) {
    this.state.widget = widget;
    this.notes.push(note);
  }

  setUi(ui: unknown, note: string) {
    this.state.ui = ui;
    this.notes.push(note);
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

  /** What survives a turn that ran out of time: notes, but no half-made cards, proposals, activity records or scratchpad edits. */
  abandon() {
    this.state = {};
    this.notes = [];
    delete this.effects.plan;
    delete this.effects.workoutSwap;
    delete this.effects.activities;
    delete this.effects.activeContextUpdate;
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
    description: 'Attach an app card under your reply: a past workout summary, a weigh-in entry, or quick-log presets. These open manual flows; they do not log anything.',
    schema: z.object({
      kind: z.enum(['session_summary', 'weigh_in', 'quick_log']),
      sessionId: z.string().optional().describe('For session_summary: one of the recent ended session ids from the context'),
      presetKeys: z.array(z.string()).optional().describe('For quick_log: preset keys from the context'),
    }),
  });

  const showUi = tool(async ({ program }) => {
    const parsed = parseReedUi(program);
    if (!parsed.ok) return `Not attached. Fix these and try again:\n- ${parsed.errors.join('\n- ')}`;
    record.setUi(parsed.ui, `An interface: ${describeReedUi(parsed.ui)}.`);
    return 'Attached. It will appear under your reply.';
  }, {
    name: 'show_ui',
    description: 'Attach a small interface written in OpenUI Lang (see the Reed UI section): choices to tap, a slider, key numbers, a small chart, steps or a callout. Use it when it saves the person typing or makes numbers clearer.',
    schema: z.object({ program: z.string().describe('OpenUI Lang program starting with root = Stack([...])') }),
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

  return [showWidget, showUi, suggestReplies, react, suggestCoaching];
}
