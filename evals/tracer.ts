import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import type { BaseMessage } from '@langchain/core/messages';
import type { LLMResult } from '@langchain/core/outputs';
import type { Serialized } from '@langchain/core/load/serializable';
import type { EngineTracer } from '../reed-engine';
import type { LlmCallRecord, ToolCallRecord } from './types';

// Records every model and tool call of one turn in memory, for transcripts and cost. It replaces
// the PostHog tracer (reed-engine/tracing/tracer.ts) during evals, so nothing leaves the machine
// except the model calls themselves.

/** Characters of tool output kept per call. Data tools already cap theirs at 14,000. */
const MAX_TOOL_OUTPUT = 6_000;

/**
 * USD per million tokens, used only when OpenRouter's response carries no cost. These are
 * assumptions, not checked against OpenRouter's price list: confirm them there and update.
 * Reasoning tokens are billed as output.
 */
export const PRICE_PER_MILLION: Record<string, { input: number; output: number }> = {
  'openai/gpt-6.1-terra': { input: 1.25, output: 10 },
  'google/gemini-4-neon': { input: 0.3, output: 2.5 },
  // OpenRouter's max_price ceiling for GLM in reed-engine/models/roles.ts, so an upper bound.
  'z-ai/glm-5.3-flash': { input: 0.25, output: 0.8 },
  'google/gemini-3.1-flash-lite': { input: 0.1, output: 0.4 },
};

export function estimateCost(model: string, inputTokens: number, outputTokens: number) {
  const price = PRICE_PER_MILLION[model] ?? PRICE_PER_MILLION[Object.keys(PRICE_PER_MILLION).find(name => model.startsWith(name)) ?? ''];
  return price ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000 : null;
}

/** thinker, voice, or the specialist a `task` call handed work to. */
export function roleOfSpan(span: string) {
  if (/thinker/.test(span)) return 'thinker';
  if (/voice/.test(span)) return 'voice';
  if (/judge/.test(span)) return 'judge';
  return span;
}

type Pending = { started: number; role: string; span: string };

class TraceSink {
  readonly llmCalls: LlmCallRecord[] = [];
  readonly toolCalls: ToolCallRecord[] = [];
  readonly events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  readonly parents = new Map<string, string | undefined>();
  /** Runs of the `task` tool, by run id: which specialist they started. */
  readonly specialists = new Map<string, string>();
  readonly models = new Map<string, Pending & { model: string }>();
  readonly tools = new Map<string, Pending & { name: string; args: unknown }>();

  roleOf(runId: string, fallback: string) {
    for (let id: string | undefined = this.parents.get(runId); id; id = this.parents.get(id)) {
      const specialist = this.specialists.get(id);
      if (specialist) return specialist;
    }
    return fallback;
  }
}

class EvalCallbackHandler extends BaseCallbackHandler {
  name = 'reed_eval_tracer';
  readonly sink: TraceSink;
  readonly span: string;

  // LangChain copies handlers with `new constructor(this)`, so the input carries both fields.
  constructor(input: { sink: TraceSink; span: string }) {
    super();
    this.sink = input.sink;
    this.span = input.span;
    this.awaitHandlers = true;
  }

  private track(runId: string, parentRunId?: string) {
    this.sink.parents.set(runId, parentRunId);
  }

  override handleChainStart(_chain: Serialized, _inputs: unknown, runId: string, _runType?: string, _tags?: string[], _metadata?: Record<string, unknown>, _runName?: string, parentRunId?: string) {
    this.track(runId, parentRunId);
  }

  override handleChatModelStart(llm: Serialized, _messages: BaseMessage[][], runId: string, parentRunId?: string, extraParams?: Record<string, unknown>, _tags?: string[], metadata?: Record<string, unknown>) {
    this.track(runId, parentRunId);
    const invocation = (extraParams?.invocation_params ?? {}) as { model?: string; model_name?: string };
    const model = String(metadata?.ls_model_name ?? invocation.model ?? invocation.model_name ?? llm.id?.at(-1) ?? 'unknown');
    this.sink.models.set(runId, { started: Date.now(), role: this.sink.roleOf(runId, roleOfSpan(this.span)), span: this.span, model });
  }

  override handleLLMEnd(output: LLMResult, runId: string) {
    const pending = this.sink.models.get(runId);
    if (!pending) return;
    this.sink.models.delete(runId);
    const generation = output.generations?.[0]?.[0] as { message?: { usage_metadata?: { input_tokens?: number; output_tokens?: number; output_token_details?: { reasoning?: number } }; response_metadata?: Record<string, unknown> } } | undefined;
    const usage = generation?.message?.usage_metadata;
    const metadata = generation?.message?.response_metadata ?? {};
    const raw = (metadata.usage ?? {}) as { cost?: unknown };
    const model = typeof metadata.model_name === 'string' && metadata.model_name ? metadata.model_name : pending.model;
    const inputTokens = usage?.input_tokens ?? 0;
    const outputTokens = usage?.output_tokens ?? 0;
    const reported = typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? raw.cost : null;
    const estimated = reported === null ? estimateCost(pending.model, inputTokens, outputTokens) : null;
    this.sink.llmCalls.push({
      role: pending.role,
      span: pending.span,
      model,
      latencyMs: Date.now() - pending.started,
      inputTokens,
      outputTokens,
      reasoningTokens: usage?.output_token_details?.reasoning ?? 0,
      costUsd: reported ?? estimated,
      costSource: reported !== null ? 'openrouter' : estimated !== null ? 'price-table' : 'unknown',
    });
  }

  override handleLLMError(error: Error, runId: string) {
    const pending = this.sink.models.get(runId);
    if (!pending) return;
    this.sink.models.delete(runId);
    this.sink.llmCalls.push({ role: pending.role, span: pending.span, model: pending.model, latencyMs: Date.now() - pending.started, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: null, costSource: 'unknown', error: error.message.slice(0, 300) });
  }

  override handleToolStart(tool: Serialized, input: string, runId: string, parentRunId?: string, _tags?: string[], _metadata?: Record<string, unknown>, runName?: string) {
    this.track(runId, parentRunId);
    const name = runName ?? tool.id?.at(-1) ?? 'unknown';
    const args = parseArgs(input);
    if (name === 'task' && args && typeof args === 'object' && 'subagent_type' in args) this.sink.specialists.set(runId, String((args as { subagent_type: unknown }).subagent_type));
    this.sink.tools.set(runId, { started: Date.now(), role: this.sink.roleOf(runId, roleOfSpan(this.span)), span: this.span, name, args });
  }

  override handleToolEnd(output: unknown, runId: string) {
    this.finishTool(runId, toolText(output));
  }

  override handleToolError(error: Error, runId: string) {
    this.finishTool(runId, `Error: ${error.message}`, error.message);
  }

  private finishTool(runId: string, output: string, error?: string) {
    const pending = this.sink.tools.get(runId);
    if (!pending) return;
    this.sink.tools.delete(runId);
    this.sink.toolCalls.push({
      role: pending.role,
      name: pending.name,
      args: pending.args,
      output: output.length > MAX_TOOL_OUTPUT ? `${output.slice(0, MAX_TOOL_OUTPUT)}… [${output.length - MAX_TOOL_OUTPUT} more characters]` : output,
      latencyMs: Date.now() - pending.started,
      ...(error ? { error } : {}),
    });
  }
}

function parseArgs(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}

function toolText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    const content = (output as { content: unknown }).content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map(part => (typeof part === 'string' ? part : (part as { text?: string }).text ?? '')).join('');
  }
  return JSON.stringify(output) ?? '';
}

export type EvalTracer = EngineTracer & {
  readonly llmCalls: LlmCallRecord[];
  readonly toolCalls: ToolCallRecord[];
  readonly events: Array<{ event: string; properties?: Record<string, unknown> }>;
};

export function createEvalTracer(traceId: string): EvalTracer {
  const sink = new TraceSink();
  return {
    traceId,
    llmCalls: sink.llmCalls,
    toolCalls: sink.toolCalls,
    events: sink.events,
    callbacks: name => [new EvalCallbackHandler({ sink, span: name })],
    capture: (event, properties) => { sink.events.push({ event, properties }); },
    flush: async () => {},
  };
}
