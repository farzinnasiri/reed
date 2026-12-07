import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatModel, modelSupportsTemperature, openRouterRequestSettings, providerForModel } from '../reed-engine/models/provider';
import { DEFAULT_MODEL, VOICE_MODEL, engineModelRoles } from '../reed-engine/models/roles';

test('vendor/model names go through OpenRouter; bare gpt names go straight to OpenAI', () => {
  assert.equal(providerForModel('google/gemini-4-neon'), 'openrouter');
  assert.equal(providerForModel('openai/gpt-6.1-terra'), 'openrouter');
  assert.equal(providerForModel('gpt-6.1-terra'), 'openai');
  assert.equal(providerForModel('o3'), 'openai');
  assert.throws(() => providerForModel('gemini-2.5-flash'), /Unsupported AI model/);
});

test('the voice is Gemini 4 Neon at low thinking, every other role GPT-6.1 Terra, with GLM as the backup', () => {
  const roles = engineModelRoles({});
  assert.equal(DEFAULT_MODEL, 'openai/gpt-6.1-terra');
  assert.equal(VOICE_MODEL, 'google/gemini-4-neon');
  for (const [role, pair] of Object.entries(roles)) {
    assert.equal(pair.primary.model, role === 'voice' ? 'google/gemini-4-neon' : 'openai/gpt-6.1-terra', role);
    assert.equal(pair.primary.reasoningEffort, ['thinker', 'analyst', 'researcher'].includes(role) ? 'medium' : 'low', role);
    if (role === 'vision') assert.equal(pair.backup?.model, 'google/gemini-3.1-flash-lite');
    else assert.equal(pair.backup?.openRouter?.model, 'z-ai/glm-5.3-flash', role);
  }
  const request = openRouterRequestSettings(roles.voice.backup!.openRouter!);
  assert.deepEqual(request.reasoning, { effort: 'low', enabled: true, exclude: true });
  assert.deepEqual(request.provider.only, ['coreweave', 'fireworks/us']);
  assert.equal(request.provider.require_parameters, true);
  assert.equal(engineModelRoles({ REED_VOICE_MODEL: 'gpt-5.1-mini', REED_VOICE_REASONING_EFFORT: 'high' }).voice.primary.reasoningEffort, 'high');
  assert.equal(modelSupportsTemperature('google/gemini-4-neon'), false);
  assert.equal(modelSupportsTemperature('openai/gpt-6.1-terra'), false);
  assert.equal(modelSupportsTemperature('z-ai/glm-5.3-flash'), true);
});

test('LangChain sends OpenRouter chat extensions and can bind tools for later agent steps', async () => {
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-placeholder';
  try {
    const preset = engineModelRoles({}).voice.backup!.openRouter!;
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

test('the voice request asks OpenRouter for Gemini 4 Neon at low reasoning, with no temperature', async () => {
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
    assert.equal(requestBody?.model, 'google/gemini-4-neon');
    assert.deepEqual(requestBody?.reasoning, { effort: 'low', exclude: true });
    assert.equal(requestBody?.temperature, undefined);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});
