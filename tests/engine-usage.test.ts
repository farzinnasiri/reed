import assert from 'node:assert/strict';
import test from 'node:test';
import { AIMessage } from '@langchain/core/messages';
import { cacheHitRate, modelsUsed, readUsage, roleOfSpan, totalUsage, UsageMeter } from '../reed-engine/tracing/usage';
import { estimateCost } from '../evals/tracer';
import { summarize, turnPhases } from '../evals/report';
import type { CaseResult, TurnRecordOut } from '../evals/types';

// Phase A of the conversation-feel work: every model call records cached, cache-write and
// reasoning tokens, and eval totals say where a turn's time went.

test('usage reads OpenRouter cache and reasoning counts as LangChain maps them', () => {
  const message = new AIMessage({
    content: 'hi',
    usage_metadata: { input_tokens: 10_000, output_tokens: 900, total_tokens: 10_900, input_token_details: { cache_read: 8_000, cache_creation: 0 }, output_token_details: { reasoning: 780 } },
    response_metadata: { model_name: 'google/gemini-4-neon', usage: { cost: 0.0123 } },
  });
  assert.deepEqual(readUsage(message), { inputTokens: 10_000, cachedInputTokens: 8_000, cacheWriteTokens: 0, outputTokens: 900, reasoningTokens: 780, costUsd: 0.0123, model: 'google/gemini-4-neon' });
  // The raw OpenRouter field is read when LangChain did not map it.
  const raw = readUsage({ usage_metadata: { input_tokens: 100, output_tokens: 1 }, response_metadata: { usage: { prompt_tokens_details: { cached_tokens: 64, cache_write_tokens: 12 } } } });
  assert.equal(raw.cachedInputTokens, 64);
  assert.equal(raw.cacheWriteTokens, 12);
  assert.equal(raw.costUsd, null);
});

test('roles come from span names, and totals give a cache hit rate', () => {
  assert.equal(roleOfSpan('reed.chat.thinker'), 'thinker');
  assert.equal(roleOfSpan('reed.chat.voice.shorten'), 'voice');
  assert.equal(roleOfSpan('reed.chat.holding'), 'holding');
  const totals = totalUsage([
    { role: 'thinker', latencyMs: 2_000, inputTokens: 10_000, cachedInputTokens: 9_000, cacheWriteTokens: 0, outputTokens: 100, reasoningTokens: 40, costUsd: 0.004 },
    { role: 'voice', latencyMs: 8_000, inputTokens: 5_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 800, reasoningTokens: 700, costUsd: null },
  ]);
  assert.equal(totals.calls, 2);
  assert.equal(cacheHitRate(totals), 0.6);
  assert.equal(totals.costUsd, 0.004);
  assert.equal(new UsageMeter().calls.length, 0);
});

test('estimated cost bills cached prompt tokens at a quarter of the input price', () => {
  const full = estimateCost('openai/gpt-6.1-terra', 10_000, 0)!;
  const cached = estimateCost('openai/gpt-6.1-terra', 10_000, 0, 8_000)!;
  assert.ok(Math.abs(cached - full * (0.2 + 0.8 * 0.25)) < 1e-9);
});

const call = (role: string, latencyMs: number, inputTokens: number, cachedInputTokens?: number) => ({ role, span: role, model: 'm', latencyMs, inputTokens, ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }), outputTokens: 10, reasoningTokens: 5, costUsd: 0.001, costSource: 'openrouter' as const });

function turnOf(overrides: Partial<TurnRecordOut>): TurnRecordOut {
  return { message: 'hi', now: 0, reply: 'ok', brief: '', words: 1, latencyMs: 10_000, timedOut: false, costUsd: 0.002, toolCalls: [], llmCalls: [], effects: { notes: [], retire: [], jobs: [] }, widget: null, ...overrides };
}

test('phases use recorded timings, and fall back to call latency for older runs', () => {
  const recorded = turnOf({ timings: { thinkingMs: 6_000, voiceMs: 3_000, totalMs: 9_000, firstSignalMs: 400, firstMessageMs: 8_200 }, latencyMs: 9_100 });
  assert.deepEqual(turnPhases(recorded), { thinking: 6_000, voice: 3_000, firstSignal: 400, firstMessage: 8_200, final: 9_100 });
  const legacy = turnOf({ llmCalls: [call('thinker', 2_000, 100), call('thinker', 3_000, 100), call('voice', 4_000, 50)] });
  assert.deepEqual(turnPhases(legacy), { thinking: 5_000, voice: 4_000, firstSignal: null, firstMessage: 10_000, final: 10_000 });

  const result = (turns: TurnRecordOut[]): CaseResult => ({ id: 'x', persona: 'john', title: 't', expect: { good: 'g' }, turns, checks: [], judge: null, contextSummary: '' });
  const totals = summarize([result([turnOf({ llmCalls: [call('thinker', 1, 1_000, 900), call('voice', 1, 500, 0)] })])]);
  assert.equal(totals.tokens?.thinker.cacheHitRate, 0.9);
  assert.equal(totals.tokens?.voice.cacheHitRate, 0);
  assert.equal(summarize([result([legacy])]).tokens?.all.cacheHitRate, null, 'unknown for runs without cache counts');
});

test('models used names who answered the thinker and voice, and flags a backup', () => {
  const primaries = { thinker: ['openai/gpt-6.1-terra'], voice: ['google/gemini-4-hydrogen'] };
  const normal = modelsUsed([
    { role: 'thinker', model: 'openai/gpt-6.1-terra-20261201' },
    { role: 'thinker', model: 'openai/gpt-6.1-terra-20261201' },
    { role: 'holding', model: 'google/gemini-4-hydrogen' },
    { role: 'voice', model: 'google/gemini-4-hydrogen' },
  ], primaries);
  assert.deepEqual(normal, { thinker: ['openai/gpt-6.1-terra-20261201'], voice: ['google/gemini-4-hydrogen'], backupUsed: false, failedCalls: 0 });

  const fellBack = modelsUsed([
    { role: 'thinker', model: 'openai/gpt-6.1-terra' },
    { role: 'voice', model: null, error: 'timeout' },
    { role: 'voice', model: 'google/gemini-4-neon' },
  ], primaries);
  assert.deepEqual(fellBack, { thinker: ['openai/gpt-6.1-terra'], voice: ['google/gemini-4-neon'], backupUsed: true, failedCalls: 1 });
});
