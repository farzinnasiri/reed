import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { CoachingAgreement } from '../core/types';
import { createChatModel } from '../models/provider';
import type { ModelPair } from '../models/resilience';
import type { EngineTracer } from '../tracing/tracer';
import { textOf } from './thinker';
import { cleanReply } from './voice';

// The holding line: when a reply runs long, Reed sends one short real message so the person
// knows he is on it ("pulling up your last few squat sessions, give me a sec"). It is written by
// a small fast model from their message and what Reed is doing, never answers anything, and is
// thrown away rather than sent late or wrong.

/** How long a reply may run before Reed says he's on it. */
export const HOLDING_LINE_AFTER_MS = 8_000;
const MAX_CHARS = 120;

const SYSTEM = [
  'You are Reed, a movement coach, texting someone who just messaged you.',
  'You need a little longer to answer properly. Write ONE short casual line, under 15 words, that tells them you are on it, in a natural way that fits what they said and what you are doing.',
  'Do not answer, guess, advise, ask anything or promise a result. No greeting, no emoji, no quotation marks, no em dashes. Lowercase is fine.',
  'Write only the line.',
].join('\n');

export async function writeHoldingLine(args: {
  message: string;
  activity: string | null;
  language: CoachingAgreement['language'];
  models: ModelPair;
  tracer: EngineTracer;
  signal: AbortSignal;
}): Promise<string | null> {
  const model = createChatModel(args.models.primary);
  const task = [
    `Their message: ${args.message.slice(0, 600)}`,
    args.activity ? `What you're doing right now: ${args.activity.toLowerCase()}` : '',
    args.language === 'clean' ? 'Keep it clean.' : '',
  ].filter(Boolean).join('\n');
  const result = await model.invoke([new SystemMessage(SYSTEM), new HumanMessage(task)], { signal: args.signal, callbacks: args.tracer.callbacks('reed.holding') });
  return acceptHoldingLine(textOf(result.content));
}

/** A holding line we are willing to send, or null. It must not ask, answer at length, or wrap. */
export function acceptHoldingLine(raw: string): string | null {
  const line = cleanReply(raw).replace(/^["'“]|["'”]$/g, '').trim();
  if (!line || line.includes('\n') || line.includes('?') || line.length > MAX_CHARS) return null;
  return line;
}
