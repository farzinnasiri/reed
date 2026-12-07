import { LangChainCallbackHandler } from '@posthog/ai/langchain';
import type { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { PostHog } from 'posthog-node';

// LLM traces go to PostHog. One tracer covers one unit of work (a reply, a background job,
// a memory pass); every model and tool call inside it lands under the same trace id.
// Prompts and outputs hold health notes and private messages, so traces carry only timings,
// models, tokens and errors unless REED_TRACE_CONTENT=1 is set (for a dev deployment).

export interface EngineTracer {
  readonly traceId: string;
  /** LangChain callbacks that record generations, tool calls and spans under this trace. */
  callbacks(name: string, properties?: Record<string, unknown>): BaseCallbackHandler[];
  /** A plain product event tied to the same person and trace. */
  capture(event: string, properties?: Record<string, unknown>): void;
  /** Must be awaited before the Convex action returns, or events are lost. */
  flush(): Promise<void>;
}

export type TracerOptions = {
  distinctId: string;
  traceId?: string;
  properties?: Record<string, unknown>;
};

export function createTracer(options: TracerOptions, env: Record<string, string | undefined> = process.env): EngineTracer {
  const token = env.POSTHOG_PROJECT_TOKEN;
  const traceId = options.traceId ?? randomId();
  if (!token) return noopTracer(traceId);

  const client = new PostHog(token, { host: env.POSTHOG_HOST || 'https://us.i.posthog.com', flushAt: 20, flushInterval: 0 });
  const privacyMode = env.REED_TRACE_CONTENT !== '1';
  const base = { $ai_product: 'reed_engine', ...options.properties };
  return {
    traceId,
    callbacks(name, properties) {
      return [new LangChainCallbackHandler({
        client,
        distinctId: options.distinctId,
        traceId,
        privacyMode,
        properties: { ...base, $ai_span_name: name, ...properties },
      })];
    },
    capture(event, properties) {
      client.capture({ distinctId: options.distinctId, event, properties: { ...base, $ai_trace_id: traceId, ...properties } });
    },
    async flush() {
      try {
        await client.shutdown(5_000);
      } catch (error) {
        console.warn('[REED_TRACE_FLUSH_FAILED]', error instanceof Error ? error.message : 'unknown');
      }
    },
  };
}

export function noopTracer(traceId = randomId()): EngineTracer {
  return { traceId, callbacks: () => [], capture: () => {}, flush: async () => {} };
}

function randomId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
