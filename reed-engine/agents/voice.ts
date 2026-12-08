import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { RecoveryListener } from '../core/ports';
import type { ConversationMessage, Surface } from '../core/types';
import { DEFAULT_RETRY, invokeResilient, type ModelPair } from '../models/resilience';
import type { EngineTracer } from '../tracing/tracer';
import { textOf, toLangChainHistory } from './thinker';

// The voice turns the thinker's brief into Reed's message. It is a separate model because the
// model that reasons best is not always the one that sounds most like Reed.

/**
 * Roughly how many words a message may have, by where it shows up. A message first seen on the
 * home screen or in a notification has to be short; the chat can take much more. Messages well
 * over the budget are rewritten shorter once.
 */
export const WORD_BUDGET: Record<Surface, number> = {
  chat: 220,
  intake: 160,
  workout: 50,
  session_review: 80,
  check_in: 70,
  background_job: 110,
};
const OVER_BUDGET = 1.4;

function wordCount(text: string) {
  return text.split(/\s+/).filter(Boolean).length;
}

type VoiceUsage = { inputTokens: number; outputTokens: number; reasoningTokens: number };
type SpeakArgs = {
  systemPrompt: string;
  history: ConversationMessage[];
  /** The last message: the moment, their message, the brief. */
  task: string;
  timeZone: string;
  models: ModelPair;
  /** Epoch ms by which the message must be written. */
  deadlineAt?: number;
  tracer: EngineTracer;
  onRecovery?: RecoveryListener;
  name?: string;
  /** Rewrite once, shorter, when the message runs well past this many words. */
  wordBudget?: number;
  /** TEMP comparison instrumentation. Includes any shortening call. */
  onUsage?: (usage: VoiceUsage) => void;
  retries?: number;
};

export async function speak(args: SpeakArgs) {
  const prefix = [new SystemMessage(args.systemPrompt), ...toLangChainHistory(args.history, args.timeZone)];
  const messages = [
    ...(args.models.primary.explicitCache ? withCacheBreakpoint(prefix) : prefix),
    new HumanMessage(args.task),
  ];
  const text = await invokeResilient(args.models, async (model, _spec, signal) => {
    const result = await model.invoke(messages, { signal, callbacks: args.tracer.callbacks(args.name ?? 'reed.voice') });
    reportUsage(result.usage_metadata, args.onUsage);
    const metadata = result.response_metadata as Record<string, unknown> | undefined;
    if (metadata?.finish_reason === 'length') throw new Error('The reply ran out of tokens.');
    const output = cleanReply(textOf(result.content));
    if (!output) throw new Error('The voice model returned an empty reply.');
    return output;
  }, { ...DEFAULT_RETRY, retries: args.retries ?? DEFAULT_RETRY.retries, deadlineAt: args.deadlineAt, onRecovery: args.onRecovery });
  if (!args.wordBudget || wordCount(text) <= args.wordBudget * OVER_BUDGET) return text;
  return await shorten(text, args.wordBudget, args).catch(() => text);
}

/**
 * Marks the end of the stable prefix (the system prompt and the history before this turn) as a
 * cache breakpoint (`REED_VOICE_CACHE=explicit`). Gemini caches implicitly once a prefix passes
 * its minimum; an explicit breakpoint makes the write deliberate, at the cost of paying for it.
 * Only the last breakpoint counts, so there is one.
 */
export function withCacheBreakpoint(prefix: BaseMessage[]): BaseMessage[] {
  const last = prefix.length - 1;
  return prefix.map((message, index) => {
    if (index !== last) return message;
    const text = typeof message.content === 'string' ? message.content : textOf(message.content);
    const content = [{ type: 'text' as const, text, cache_control: { type: 'ephemeral' } }];
    if (SystemMessage.isInstance(message)) return new SystemMessage({ content });
    if (AIMessage.isInstance(message)) return new AIMessage({ content });
    return new HumanMessage({ content });
  });
}

/** Rewrites an over-long reply once, shorter, when it runs well past its surface word budget. */
export async function enforceWordBudget(text: string, args: Pick<SpeakArgs, 'systemPrompt' | 'models' | 'deadlineAt' | 'tracer' | 'name' | 'wordBudget' | 'onUsage'>) {
  const cleaned = cleanReply(text);
  if (!args.wordBudget || wordCount(cleaned) <= args.wordBudget * OVER_BUDGET) return cleaned;
  return await shorten(cleaned, args.wordBudget, args).catch(() => cleaned);
}

async function shorten(text: string, budget: number, args: Pick<SpeakArgs, 'systemPrompt' | 'models' | 'deadlineAt' | 'tracer' | 'name' | 'onUsage'>) {
  const messages = [
    new SystemMessage(args.systemPrompt),
    new HumanMessage(`You wrote this message, and it is too long for where it appears:\n\n${text}\n\nRewrite it in under ${budget} words. Keep the main point, the recommendation and any numbers that matter; drop the rest. Write only the message.`),
  ];
  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const result = await model.invoke(messages, { signal, callbacks: args.tracer.callbacks(`${args.name ?? 'reed.voice'}.shorten`) });
    reportUsage(result.usage_metadata, args.onUsage);
    const output = cleanReply(textOf(result.content));
    if (!output) throw new Error('Empty shortened reply.');
    return output;
  }, { ...DEFAULT_RETRY, retries: 0, deadlineAt: args.deadlineAt });
}

function reportUsage(usage: { input_tokens: number; output_tokens: number; output_token_details?: { reasoning?: number } } | undefined, report?: SpeakArgs['onUsage']) {
  if (usage) report?.({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, reasoningTokens: usage.output_token_details?.reasoning ?? 0 });
}

/** Most bubbles one reply may be. */
export const MAX_BUBBLES = 3;
const BUBBLE_BREAK = /^[ \t]*-{3,}[ \t]*$/m;

/**
 * A chat reply as the chat shows it: one to three bubbles, split where the voice put a line of
 * `---`. Extra parts join the last bubble, so nothing is lost.
 */
export function splitBubbles(text: string, max = MAX_BUBBLES): string[] {
  const parts = text.split(BUBBLE_BREAK).map(part => part.trim()).filter(Boolean);
  if (!parts.length) return text.trim() ? [text.trim()] : [];
  return parts.length <= max ? parts : [...parts.slice(0, max - 1), parts.slice(max - 1).join('\n\n')];
}

/** Strips wrappers some models add around the message. */
export function cleanReply(text: string) {
  let reply = text.trim();
  const fenced = /^```(?:\w+)?\s*([\s\S]*?)```$/.exec(reply);
  if (fenced) reply = fenced[1].trim();
  reply = reply.replace(/^(reed|assistant)\s*:\s*/i, '');
  // History shows day headers and time stamps; a model can copy the habit.
  reply = reply.replace(/^—[^\n]{0,40}—\s*/, '').replace(/^\[(?:\d{1,2}:\d{2}|(?:mon|tue|wed|thu|fri|sat|sun)[^\]]{0,30})\]\s*/i, '');
  // Some models still answer in the old JSON envelope.
  if (reply.startsWith('{') && reply.endsWith('}')) {
    try {
      const parsed = JSON.parse(reply) as { response?: unknown; message?: unknown };
      const inner = typeof parsed.response === 'string' ? parsed.response : typeof parsed.message === 'string' ? parsed.message : null;
      if (inner) reply = inner.trim();
    } catch { /* keep the text as it is */ }
  }
  // The voice is told not to use em dashes; this catches the ones that slip through.
  reply = reply.replace(/\s*—\s*/g, ', ');
  return reply.slice(0, 8_000);
}
