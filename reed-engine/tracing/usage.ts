import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import type { LLMResult } from '@langchain/core/outputs';
import type { ModelsUsed } from '../core/types';
import type { EngineTracer } from './tracer';

// What each model call cost in tokens and time, read the same way for traces and evals.
// OpenRouter reports cached prompt tokens as `prompt_tokens_details.cached_tokens` and cache
// writes as `cache_write_tokens`; LangChain maps them to `input_token_details.cache_read` and
// `cache_creation`. Reasoning tokens are billed as output even when hidden.

export type CallUsage = {
  inputTokens: number;
  /** Prompt tokens served from the provider's cache (billed at a fraction of input). */
  cachedInputTokens: number;
  /** Prompt tokens written to an explicit cache (Gemini/Anthropic breakpoints). */
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** OpenRouter's reported cost in USD, when the response carries it. */
  costUsd: number | null;
  /** The model that answered, as the provider named it. */
  model: string | null;
};

type UsageMetadata = {
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: { cache_read?: number; cache_creation?: number };
  output_token_details?: { reasoning?: number };
};

/** Reads usage off one generation's message. Missing numbers are zero. */
export function readUsage(message: { usage_metadata?: UsageMetadata; response_metadata?: Record<string, unknown> } | undefined): CallUsage {
  const usage = message?.usage_metadata;
  const metadata = message?.response_metadata ?? {};
  const raw = (metadata.usage ?? {}) as { cost?: unknown; prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } };
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return {
    inputTokens: number(usage?.input_tokens),
    cachedInputTokens: number(usage?.input_token_details?.cache_read ?? raw.prompt_tokens_details?.cached_tokens),
    cacheWriteTokens: number(usage?.input_token_details?.cache_creation ?? raw.prompt_tokens_details?.cache_write_tokens),
    outputTokens: number(usage?.output_tokens),
    reasoningTokens: number(usage?.output_token_details?.reasoning),
    costUsd: typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? raw.cost : null,
    model: typeof metadata.model_name === 'string' && metadata.model_name ? metadata.model_name : null,
  };
}

export function usageOfResult(output: LLMResult): CallUsage {
  const generation = output.generations?.[0]?.[0] as { message?: Parameters<typeof readUsage>[0] } | undefined;
  return readUsage(generation?.message);
}

/** thinker, voice, holding, judge, or the span itself (a specialist, vision, memory). */
export function roleOfSpan(span: string) {
  if (/thinker/.test(span)) return 'thinker';
  if (/holding/.test(span)) return 'holding';
  if (/voice/.test(span)) return 'voice';
  if (/judge/.test(span)) return 'judge';
  return span;
}

export type MeteredCall = CallUsage & { role: string; latencyMs: number; error?: string };

export type UsageTotals = {
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  latencyMs: number;
  costUsd: number | null;
};

export function totalUsage(calls: readonly Omit<MeteredCall, 'model'>[]): UsageTotals {
  const reported = calls.filter(call => call.costUsd !== null);
  return {
    calls: calls.length,
    inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
    cachedInputTokens: calls.reduce((sum, call) => sum + call.cachedInputTokens, 0),
    cacheWriteTokens: calls.reduce((sum, call) => sum + call.cacheWriteTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
    reasoningTokens: calls.reduce((sum, call) => sum + call.reasoningTokens, 0),
    latencyMs: calls.reduce((sum, call) => sum + call.latencyMs, 0),
    costUsd: reported.length ? reported.reduce((sum, call) => sum + (call.costUsd ?? 0), 0) : null,
  };
}

/** Share of prompt tokens served from cache, 0 to 1; null with no prompt tokens. */
export function cacheHitRate(totals: Pick<UsageTotals, 'inputTokens' | 'cachedInputTokens'>) {
  return totals.inputTokens ? totals.cachedInputTokens / totals.inputTokens : null;
}

/**
 * Reads the meter against the primaries the turn planned to use (a Fast turn that escalated
 * planned two thinkers). Providers may answer with a dated variant of the name, so a model
 * that starts with a primary's name counts as that primary. Unreported models are left out.
 */
export function modelsUsed(calls: readonly Pick<MeteredCall, 'role' | 'model' | 'error'>[], primaries: { thinker: string[]; voice: string[] }): ModelsUsed {
  const answered = (role: 'thinker' | 'voice') => [...new Set(calls.filter(call => call.role === role && !call.error && call.model).map(call => call.model!))];
  const isPrimary = (model: string, role: 'thinker' | 'voice') => primaries[role].some(primary => model === primary || model.startsWith(primary));
  const thinker = answered('thinker');
  const voice = answered('voice');
  return {
    thinker,
    voice,
    backupUsed: thinker.some(model => !isPrimary(model, 'thinker')) || voice.some(model => !isPrimary(model, 'voice')),
    failedCalls: calls.filter(call => (call.role === 'thinker' || call.role === 'voice') && call.error).length,
  };
}

/** Collects every model call of one turn, so the turn event can say what it cost and how long. */
export class UsageMeter {
  readonly calls: MeteredCall[] = [];

  handler(span: string): BaseCallbackHandler {
    return new UsageHandler({ meter: this, span });
  }

  /** Totals per role (thinker, voice, holding, specialists), for the trace event. */
  byRole() {
    const roles = new Map<string, MeteredCall[]>();
    for (const call of this.calls) roles.set(call.role, [...(roles.get(call.role) ?? []), call]);
    return Object.fromEntries([...roles].map(([role, calls]) => [role, totalUsage(calls)]));
  }
}

class UsageHandler extends BaseCallbackHandler {
  name = 'reed_usage_meter';
  private readonly meter: UsageMeter;
  private readonly span: string;
  private readonly started = new Map<string, number>();

  // LangChain copies handlers with `new constructor(this)`, so the input carries both fields.
  constructor(input: { meter: UsageMeter; span: string }) {
    super();
    this.meter = input.meter;
    this.span = input.span;
  }

  override handleChatModelStart(_llm: unknown, _messages: unknown, runId: string) {
    this.started.set(runId, Date.now());
  }

  override handleLLMEnd(output: LLMResult, runId: string) {
    const started = this.started.get(runId);
    this.started.delete(runId);
    this.meter.calls.push({ ...usageOfResult(output), role: roleOfSpan(this.span), latencyMs: started ? Date.now() - started : 0 });
  }

  override handleLLMError(error: Error, runId: string) {
    const started = this.started.get(runId);
    this.started.delete(runId);
    this.meter.calls.push({ inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: null, model: null, role: roleOfSpan(this.span), latencyMs: started ? Date.now() - started : 0, error: error.message.slice(0, 200) });
  }
}

/** The same tracer, with every model call also counted by `meter`. */
export function meteredTracer(tracer: EngineTracer, meter: UsageMeter): EngineTracer {
  return {
    traceId: tracer.traceId,
    callbacks: (name, properties) => [...tracer.callbacks(name, properties), meter.handler(name)],
    capture: (event, properties) => tracer.capture(event, properties),
    flush: () => tracer.flush(),
  };
}
