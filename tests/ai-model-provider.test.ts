import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatModel, modelSupportsTemperature, openRouterRequestSettings, providerForModel } from '../reed-engine/models/provider';
import { DEFAULT_MODEL, engineModelRoles } from '../reed-engine/models/roles';

test('configured Reed chat models route to their own provider', () => {
  assert.equal(providerForModel('grok-4.3'), 'xai');
  assert.equal(providerForModel('gpt-5.1-mini'), 'openai');
  assert.equal(providerForModel('o3'), 'openai');
  assert.equal(providerForModel('gpt-6.1-terra'), 'openai');
  assert.equal(providerForModel('gemini-2.5-flash'), 'google');
  assert.throws(() => providerForModel('unsupported'), /Unsupported AI model provider/);
});

test('every role defaults to GPT-6.1 Terra with GLM through OpenRouter as the backup', () => {
  const roles = engineModelRoles({});
  assert.equal(DEFAULT_MODEL, 'gpt-6.1-terra');
  for (const [role, pair] of Object.entries(roles)) {
    assert.equal(pair.primary.model, 'gpt-6.1-terra', role);
    assert.equal(pair.primary.reasoningEffort, ['voice', 'thinker', 'analyst', 'researcher'].includes(role) ? 'medium' : 'low', role);
    if (role === 'vision') assert.equal(pair.backup?.model, 'gemini-3.1-flash-lite');
    else assert.equal(pair.backup?.openRouter?.model, 'z-ai/glm-5.3-flash', role);
  }
  const request = openRouterRequestSettings(roles.voice.backup!.openRouter!);
  assert.deepEqual(request.reasoning, { effort: 'low', enabled: true, exclude: true });
  assert.deepEqual(request.provider.only, ['coreweave', 'fireworks/us']);
  assert.equal(request.provider.require_parameters, true);
  assert.equal(engineModelRoles({ REED_VOICE_MODEL: 'gpt-5.1-mini', REED_VOICE_REASONING_EFFORT: 'low' }).voice.primary.reasoningEffort, 'low');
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

test('chat model settings retain xAI temperature and omit it for GPT-5 and later', () => {
  assert.equal(modelSupportsTemperature('grok-4.3'), true);
  assert.equal(modelSupportsTemperature('gpt-5.1-mini'), false);
  assert.equal(modelSupportsTemperature('gpt-6-luna'), false);
});
