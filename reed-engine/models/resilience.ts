import { createMiddleware } from 'langchain';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { createChatModel, type ModelSpec } from './provider';
import type { RecoveryListener } from '../core/ports';

// A failing model call is retried with growing waits, then handed to a backup model, before the
// person ever sees an error. The same policy covers single calls and every step of an agent loop.

export type ModelPair = { primary: ModelSpec; backup?: ModelSpec };

export type RetryPolicy = {
  /** Extra attempts on the primary model after the first one fails. */
  retries: number;
  initialDelayMs: number;
  factor: number;
  maxDelayMs: number;
  /** Per-attempt timeout for single calls. Agent steps are bounded by the run's own deadline. */
  attemptTimeoutMs?: number;
  /** Epoch ms after which no attempt starts and running ones are cut short. */
  deadlineAt?: number;
  onRecovery?: RecoveryListener;
};

/** Thrown when there is no time left for another attempt. */
export class DeadlineError extends Error {
  constructor() {
    super('Out of time for this turn.');
    this.name = 'DeadlineError';
  }
}

const MIN_ATTEMPT_MS = 3_000;

export const DEFAULT_RETRY: RetryPolicy = { retries: 2, initialDelayMs: 700, factor: 2.2, maxDelayMs: 8_000, attemptTimeoutMs: 90_000 };

export function backoffDelay(attempt: number, policy: RetryPolicy) {
  const base = Math.min(policy.maxDelayMs, policy.initialDelayMs * policy.factor ** (attempt - 1));
  // Full jitter between half and all of the step keeps retries from many users apart.
  return Math.round(base / 2 + Math.random() * (base / 2));
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Some failures will fail again no matter how often we try. */
export function isRetryable(error: unknown) {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (error instanceof DeadlineError || (/abort/i.test(message) && !/timed out/i.test(message))) return false;
  if (/\b(401|403|invalid api key|not configured|unsupported ai model)\b/i.test(message)) return false;
  return true;
}

/** Runs one model call with retries and a backup. Calls `onRecovery` so the screen can say so. */
export async function invokeResilient<T>(pair: ModelPair, call: (model: BaseChatModel, spec: ModelSpec, signal: AbortSignal) => Promise<T>, policy: RetryPolicy = DEFAULT_RETRY): Promise<T> {
  const plan: ModelSpec[] = [...Array.from({ length: policy.retries + 1 }, () => pair.primary), ...(pair.backup ? [pair.backup] : [])];
  let lastError: unknown;
  for (let index = 0; index < plan.length; index += 1) {
    const spec = plan[index];
    if (index > 0) {
      const switching = pair.backup && index === plan.length - 1;
      const delay = backoffDelay(index, policy);
      if (remaining(policy) < delay + MIN_ATTEMPT_MS) break;
      await policy.onRecovery?.(switching ? 'backup' : 'retrying');
      await sleep(delay);
    }
    if (remaining(policy) < MIN_ATTEMPT_MS) break;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutMs = Math.min(policy.attemptTimeoutMs ?? Infinity, remaining(policy));
    try {
      const model = createChatModel(spec);
      return await Promise.race([
        call(model, spec, controller.signal),
        new Promise<never>((_, reject) => {
          if (!Number.isFinite(timeoutMs)) return;
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(`Model ${spec.model} timed out.`));
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      lastError = error;
      // Provider errors can carry request content; logs keep only safe metadata.
      console.error('[REED_MODEL_ATTEMPT_FAILED]', { attempt: index + 1, model: spec.model, error: describeError(error) });
      if (!isRetryable(error)) {
        // Skip the remaining primary attempts but still try the backup.
        if (pair.backup && spec !== pair.backup) { index = plan.length - 2; continue; }
        throw error;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError === undefined || remaining(policy) < MIN_ATTEMPT_MS) throw new DeadlineError();
  throw lastError instanceof Error ? lastError : new Error('Model attempts exhausted.');
}

function remaining(policy: RetryPolicy) {
  return policy.deadlineAt ? policy.deadlineAt - Date.now() : Infinity;
}

/** The same policy as agent middleware: wraps every model call the loop makes. */
export function resilienceMiddleware(pair: ModelPair, policy: RetryPolicy = DEFAULT_RETRY) {
  let backupModel: BaseChatModel | null = null;
  return createMiddleware({
    name: 'ReedResilience',
    wrapModelCall: async (request, handler) => {
      let lastError: unknown;
      for (let attempt = 1; attempt <= policy.retries + 1; attempt += 1) {
        try {
          return await handler(request);
        } catch (error) {
          lastError = error;
          console.error('[REED_AGENT_MODEL_ATTEMPT_FAILED]', { attempt, model: pair.primary.model, error: describeError(error) });
          if (!isRetryable(error) || attempt === policy.retries + 1) break;
          const delay = backoffDelay(attempt, policy);
          if (remaining(policy) < delay + MIN_ATTEMPT_MS) throw error;
          await policy.onRecovery?.('retrying');
          await sleep(delay);
        }
      }
      if (!pair.backup || remaining(policy) < MIN_ATTEMPT_MS) throw lastError;
      await policy.onRecovery?.('backup');
      backupModel ??= createChatModel(pair.backup);
      return await handler({ ...request, model: backupModel });
    },
  });
}

/** Status and the start of the message only: provider errors can echo request content. */
function describeError(error: unknown) {
  if (!(error instanceof Error)) return 'unknown';
  const status = (error as { status?: number }).status;
  return `${error.name}${status ? ` ${status}` : ''}: ${error.message.slice(0, 200)}`;
}
