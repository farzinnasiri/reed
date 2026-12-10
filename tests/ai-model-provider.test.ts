import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatModel, modelSupportsTemperature, openRouterRequestSettings, providerForModel, providerRequest, reasoningFor } from '../reed-engine/models/provider';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { withCacheBreakpoint } from '../reed-engine/agents/voice';
import { DEFAULT_MODEL, FLASH_MODEL, THINKING_VOICE_MODEL, VOICE_MODEL, engineModelRoles, thinkingModelRoles, withSessionAffinity } from '../reed-engine/models/roles';

test('vendor/model names go through OpenRouter; bare gpt names go straight to OpenAI', () => {
  assert.equal(providerForModel('google/gemini-4-neon'), 'openrouter');
  assert.equal(providerForModel('openai/gpt-6.1-terra'), 'openrouter');
  assert.equal(providerForModel('gpt-6.1-terra'), 'openai');
  assert.equal(providerForModel('o3'), 'openai');
  assert.throws(() => providerForModel('gemini-2.5-flash'), /Unsupported AI model/);
});

test('the voice is Gemini 4 Hydrogen at low thinking backed by Neon, the thinker Terra, background writing DeepSeek Flash, with GLM as the backup', () => {
  const roles = engineModelRoles({});
  assert.equal(DEFAULT_MODEL, 'openai/gpt-6.1-terra');
  assert.equal(VOICE_MODEL, 'google/gemini-4-hydrogen');
  assert.equal(THINKING_VOICE_MODEL, 'google/gemini-4-neon');
  assert.equal(FLASH_MODEL, 'deepseek/deepseek-v4.1-flash-1017');
  const expected: Record<string, [string, string]> = {
    voice: [VOICE_MODEL, 'low'],
    thinker: [DEFAULT_MODEL, 'low'],
    analyst: [DEFAULT_MODEL, 'medium'],
    researcher: [DEFAULT_MODEL, 'medium'],
    memory: [DEFAULT_MODEL, 'low'],
    summary: [FLASH_MODEL, 'low'],
    vision: [DEFAULT_MODEL, 'low'],
    holding: [FLASH_MODEL, 'none'],
    profileInsight: [FLASH_MODEL, 'low'],
  };
  assert.deepEqual(Object.keys(roles).sort(), Object.keys(expected).sort());
  for (const [role, pair] of Object.entries(roles)) {
    assert.equal(pair.primary.model, expected[role][0], role);
    assert.equal(pair.primary.reasoningEffort, expected[role][1], role);
    if (role === 'vision') assert.equal(pair.backup?.model, 'google/gemini-3.1-flash-lite');
    else if (role === 'holding') assert.equal(pair.backup, undefined, 'a late holding line is worse than none');
    else if (role === 'voice') assert.deepEqual(pair.backup, { model: THINKING_VOICE_MODEL, reasoningEffort: 'low', temperature: 0.6 }, 'Neon backs up the Fast voice');
    else assert.equal(pair.backup?.openRouter?.model, 'z-ai/glm-5.3-flash', role);
  }
  assert.deepEqual(roles.holding.primary.routing, { sort: 'latency' });
  assert.equal(roles.voice.primary.explicitCache, undefined);
  const request = openRouterRequestSettings(roles.thinker.backup!.openRouter!);
  assert.deepEqual(request.reasoning, { effort: 'low', enabled: true, exclude: true });
  assert.deepEqual(request.provider.only, ['coreweave', 'fireworks/us']);
  assert.equal(request.provider.require_parameters, true);
  assert.equal(modelSupportsTemperature('google/gemini-4-neon'), false);
  assert.equal(modelSupportsTemperature('google/gemini-4-hydrogen'), false);
  assert.equal(modelSupportsTemperature('openai/gpt-6.1-terra'), false);
  assert.equal(modelSupportsTemperature('z-ai/glm-5.3-flash'), true);
});

test('every role switches model, reasoning and hosts from the environment', () => {
  const env = {
    REED_VOICE_MODEL: 'gpt-5.1-mini',
    REED_VOICE_REASONING_EFFORT: 'minimal',
    REED_VOICE_CACHE: 'explicit',
    REED_THINKER_MODEL: FLASH_MODEL,
    REED_THINKER_REASONING_EFFORT: 'low',
    REED_THINKER_PROVIDER_ORDER: 'together/fast, baseten/fast',
    REED_THINKER_PROVIDER_SORT: 'throughput',
    REED_ANALYST_MODEL: 'openai/gpt-6.1-terra',
    REED_SUMMARY_PROVIDER_ONLY: 'crusoe/fp8/fast',
    REED_HOLDING_REASONING_EFFORT: 'bogus',
    REED_COACHING_MEMORY_MODEL: 'legacy/model',
  };
  const roles = engineModelRoles(env);
  assert.equal(roles.voice.primary.model, 'gpt-5.1-mini');
  assert.equal(roles.voice.primary.reasoningEffort, 'minimal');
  assert.equal(roles.voice.primary.explicitCache, true);
  assert.deepEqual(roles.thinker.primary, { model: FLASH_MODEL, reasoningEffort: 'low', routing: { order: ['together/fast', 'baseten/fast'], sort: 'throughput' } });
  // The researcher has no model of its own, so it follows the thinker and its hosts; the analyst named one.
  assert.equal(roles.researcher.primary.model, FLASH_MODEL);
  assert.deepEqual(roles.researcher.primary.routing, roles.thinker.primary.routing);
  assert.equal(roles.analyst.primary.model, 'openai/gpt-6.1-terra');
  assert.equal(roles.analyst.primary.routing, undefined);
  assert.deepEqual(roles.summary.primary.routing, { only: ['crusoe/fp8/fast'] });
  // An unknown effort keeps the default; the old memory variable still works.
  assert.equal(roles.holding.primary.reasoningEffort, 'none');
  assert.equal(roles.memory.primary.model, 'legacy/model');
});

test('Thinking runs the thinker and its specialists at high effort and writes with Neon, backed by the Fast voice', () => {
  const thinking = thinkingModelRoles({});
  const fast = engineModelRoles({});
  assert.deepEqual(Object.keys(thinking).sort(), ['analyst', 'researcher', 'thinker', 'voice']);
  for (const role of ['thinker', 'analyst', 'researcher'] as const) {
    assert.equal(thinking[role].primary.model, fast[role].primary.model, role);
    assert.equal(thinking[role].primary.reasoningEffort, 'high', role);
    assert.equal(fast[role].primary.reasoningEffort, role === 'thinker' ? 'low' : 'medium', role);
    assert.equal(thinking[role].backup?.openRouter?.model, 'z-ai/glm-5.3-flash', role);
  }
  assert.deepEqual(thinking.voice.primary, { model: THINKING_VOICE_MODEL, reasoningEffort: 'low', temperature: 0.6 });
  assert.deepEqual(thinking.voice.backup, fast.voice.primary, 'the two voices back each other up');
  assert.equal(thinking.voice.backup?.model, VOICE_MODEL);

  // REED_VOICE_MODEL still sets the Fast voice (and so the Thinking backup); REED_VOICE_THINKING_MODEL the Thinking one.
  const env = { REED_VOICE_MODEL: 'google/gemini-4-x', REED_VOICE_THINKING_MODEL: 'google/gemini-4-y', REED_BACKUP_MODEL: 'some/backup', REED_VOICE_CACHE: 'explicit' };
  const overridden = { fast: engineModelRoles(env), thinking: thinkingModelRoles(env) };
  assert.equal(overridden.fast.voice.primary.model, 'google/gemini-4-x');
  assert.equal(overridden.fast.voice.backup?.model, 'google/gemini-4-y', 'REED_BACKUP_MODEL does not replace the voice backup');
  assert.equal(overridden.fast.voice.backup?.explicitCache, true);
  assert.equal(overridden.thinking.voice.primary.model, 'google/gemini-4-y');
  assert.equal(overridden.thinking.voice.backup?.model, 'google/gemini-4-x');
  assert.equal(overridden.fast.thinker.backup?.model, 'some/backup');
});

test('reasoning effort reaches OpenRouter as given, including minimal and none', () => {
  assert.deepEqual(reasoningFor('minimal'), { effort: 'minimal', exclude: true });
  assert.deepEqual(reasoningFor('none'), { effort: 'none' });
  assert.deepEqual(reasoningFor('max'), { effort: 'high', exclude: true });
  assert.deepEqual(reasoningFor(undefined), { enabled: true, exclude: true });
  assert.deepEqual(providerRequest({ order: ['together/fast'], sort: 'latency' }), { order: ['together/fast'], sort: 'latency', allow_fallbacks: true });
});

test('session affinity gives every role one opaque OpenRouter session per person', async () => {
  const roles = withSessionAffinity(engineModelRoles({}), 'kd7profile123');
  const ids = new Set(Object.values(roles).flatMap(pair => [pair.primary.sessionId, pair.backup?.sessionId].filter(Boolean)));
  assert.equal(ids.size, 1);
  const [id] = ids;
  assert.match(String(id), /^reed-[0-9a-f]{8}$/);
  assert.doesNotMatch(String(id), /kd7profile123/);
  assert.equal(withSessionAffinity(engineModelRoles({}), 'kd7profile123').voice.primary.sessionId, id, 'stable for the same person');
  assert.notEqual(withSessionAffinity(engineModelRoles({}), 'someone-else').voice.primary.sessionId, id);
  // Nested sets (the coach's Thinking models) are pinned to the same session.
  const nested = withSessionAffinity({ voice: engineModelRoles({}).voice, thinking: thinkingModelRoles({}) }, 'kd7profile123');
  assert.equal(nested.thinking.voice.primary.sessionId, id);
  assert.equal(nested.thinking.thinker.backup?.sessionId, id);

  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-placeholder';
  try {
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'test', model: FLASH_MODEL, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi.' } }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }), { headers: { 'Content-Type': 'application/json' } });
    };
    const holding = withSessionAffinity(engineModelRoles({}), 'kd7profile123').holding.primary;
    await createChatModel(holding).invoke('Hello');
    assert.equal(requestBody?.session_id, id);
    assert.deepEqual(requestBody?.reasoning, { effort: 'none' });
    assert.deepEqual(requestBody?.provider, { sort: 'latency', allow_fallbacks: true });
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test('LangChain sends OpenRouter chat extensions and can bind tools for later agent steps', async () => {
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-placeholder';
  try {
    const preset = engineModelRoles({}).thinker.backup!.openRouter!;
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /openrouter\.ai\/api\/v1\/chat\/completions$/);
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'test', model: preset.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'A real reply.' } }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } }), { headers: { 'Content-Type': 'application/json' } });
    };
    const model = createChatModel({ model: preset.model, openRouter: preset });
    const reply = await model.bindTools!([{ type: 'function', function: { name: 'readTraining', description: 'Read training context', parameters: { type: 'object', properties: {} } } }]).invoke('Hello');
    assert.equal(reply.content, 'A real reply.');
    assert.equal(requestBody?.model, preset.model);
    assert.equal(requestBody?.max_tokens, 8192);
    assert.deepEqual(requestBody?.reasoning, { effort: 'low', enabled: true, exclude: true });
    assert.deepEqual(requestBody?.provider, openRouterRequestSettings(preset).provider);
    assert.equal((requestBody?.tools as unknown[]).length, 1);
    assert.equal(requestBody?.reasoning_effort, undefined);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test('the voice request asks OpenRouter for Gemini 4 Hydrogen at low reasoning, with no temperature', async () => {
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-placeholder';
  try {
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'test', model: 'google/gemini-4-neon', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi.' } }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }), { headers: { 'Content-Type': 'application/json' } });
    };
    await createChatModel(engineModelRoles({}).voice.primary).invoke('Hello');
    assert.equal(requestBody?.model, 'google/gemini-4-hydrogen');
    assert.deepEqual(requestBody?.reasoning, { effort: 'low', exclude: true });
    assert.equal(requestBody?.temperature, undefined);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test('the voice cache breakpoint reaches OpenRouter on the last message of the stable prefix', async () => {
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-placeholder';
  try {
    let requestBody: { messages?: Array<{ role: string; content: unknown }> } | undefined;
    globalThis.fetch = async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'test', model: 'google/gemini-4-neon', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi.' } }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }), { headers: { 'Content-Type': 'application/json' } });
    };
    const prefix = withCacheBreakpoint([new SystemMessage('Who Reed is.'), new HumanMessage('[09:00] hi'), new AIMessage('[09:01] hey')]);
    await createChatModel(engineModelRoles({ REED_VOICE_CACHE: 'explicit' }).voice.primary).invoke([...prefix, new HumanMessage('The task.')]);
    const messages = requestBody?.messages ?? [];
    assert.equal(messages.length, 4);
    assert.deepEqual(messages[2].content, [{ type: 'text', text: '[09:01] hey', cache_control: { type: 'ephemeral' } }]);
    assert.equal(messages[0].content, 'Who Reed is.');
    assert.equal(messages[3].content, 'The task.');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});
