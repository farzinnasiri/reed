import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { tool } from '@langchain/core/tools';
import { createMiddleware } from 'langchain';
import { z } from 'zod/v4';
import { createChatModel } from '../models/provider';
import type { ModelPair } from '../models/resilience';
import type { Limits } from './thinker';

// A Fast reply that turns out to need real thought. The thinker calls think_harder, and from then
// on the rest of the turn runs as a Thinking reply: its next model calls (and its specialists')
// go to the Thinking models, it gets the Thinking round budget and deadline, and the Thinking
// voice writes the message. Nothing already done is redone.

export type EscalationRole = 'thinker' | 'analyst' | 'researcher';

/** Where an escalated turn goes: the Thinking models, the thinker's Thinking limits, and the thinking deadline. */
export type ThinkingConfig = Record<EscalationRole, ModelPair> & { limits: Limits; deadlineAt: number };

export class Escalation {
  /** Why the thinker escalated; null until it does. */
  reason: string | null = null;
  private readonly listeners: Array<() => void> = [];

  constructor(readonly to: ThinkingConfig) {}

  get escalated() {
    return this.reason !== null;
  }

  /** Switches the rest of the turn to Thinking. False when it already had. */
  escalate(reason: string) {
    if (this.escalated) return false;
    this.reason = reason.replace(/\s+/g, ' ').trim().slice(0, 120) || 'needs more thought';
    for (const listener of this.listeners) listener();
    return true;
  }

  onEscalate(listener: () => void) {
    this.listeners.push(listener);
  }
}

/** Sends a loop's model calls to its Thinking model once the turn has escalated. Goes before resilience, so the backup still applies. */
export function escalationMiddleware(escalation: Escalation, role: EscalationRole) {
  let model: BaseChatModel | null = null;
  return createMiddleware({
    name: 'ReedEscalation',
    wrapModelCall: async (request, handler) => {
      if (!escalation.escalated) return await handler(request);
      model ??= createChatModel(escalation.to[role].primary);
      return await handler({ ...request, model });
    },
  });
}

export const THINK_HARDER_DESCRIPTION = 'Give the rest of this turn more time and deeper reasoning. Rarely needed. Look first, and call it only if you then still cannot make a call that matters: evidence that conflicts, a plan over several weeks, or a problem that earlier advice did not fix. Never for lookups, greetings, routine questions, a new niggle, or a vague message (ask about it instead).';

/** Offered only in a Fast turn. Its schema is one short field: tool schemas lead every thinker request. */
export function thinkHarderTool(escalation: Escalation) {
  return tool(({ reason }) => (escalation.escalate(reason)
    ? 'You have more time and deeper reasoning for the rest of this turn. Get the evidence you need, weigh what conflicts, then write the brief.'
    : 'Already thinking this through. Carry on.'), {
    name: 'think_harder',
    description: THINK_HARDER_DESCRIPTION,
    schema: z.object({ reason: z.string().describe('Why, in a few words') }),
  });
}
