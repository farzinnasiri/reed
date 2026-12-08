import { ChatOpenAI } from '@langchain/openai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

// Builds a LangChain chat model from a model name. Reed reaches every model through OpenRouter
// ("vendor/model", e.g. "google/gemini-4-neon"), so one key covers all of them. A bare "gpt-*"
// name still goes straight to OpenAI for anyone who sets one explicitly.

type ModelProvider = 'openai' | 'openrouter';
/** `none` turns reasoning off where the model allows it; `minimal` is the smallest budget. */
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'max';

/**
 * OpenRouter provider routing for one role (https://openrouter.ai/docs/features/provider-routing).
 * `order` tries hosts in turn and, with fallbacks allowed, then any other host; `only` restricts
 * to the list. Both, and `sort`, bypass OpenRouter's sticky routing, so cache hits on a role that
 * uses them depend on the host's own cache.
 */
export type ProviderRouting = {
  order?: string[];
  only?: string[];
  sort?: 'throughput' | 'latency' | 'price';
  allowFallbacks?: boolean;
};

/** Extra OpenRouter routing for one model (GLM uses it to pin fast, cheap hosts). */
export type OpenRouterSettings = {
  model: string;
  reasoning: { mode: 'effort'; effort: 'low' | 'high' | 'max' } | { mode: 'native' };
  maxCompletionTokens: number;
  routing: { providers: string[]; preferredMinThroughput: number; maxPrice: { prompt: number; completion: number } };
};

export type ModelSpec = {
  model: string;
  reasoningEffort?: ReasoningEffort;
  temperature?: number;
  maxTokens?: number;
  /** Full OpenRouter settings for a model that needs them (GLM pins fast, cheap hosts). */
  openRouter?: OpenRouterSettings;
  /** Host routing for an OpenRouter model; without it OpenRouter picks the host. */
  routing?: ProviderRouting;
  /**
   * OpenRouter `session_id`: requests that share it stick to one host from the first success,
   * so a prompt prefix cached there is hit again. An opaque key, never a name or email.
   */
  sessionId?: string;
  /** Mark the end of the stable prompt with a `cache_control` breakpoint (Gemini explicit caching). */
  explicitCache?: boolean;
  /** A ready model, used as is. For scripted models in tests and offline runs. */
  instance?: BaseChatModel;
};

export function providerForModel(modelName: string): ModelProvider {
  const normalized = modelName.trim().toLowerCase();
  if (normalized.includes('/')) return 'openrouter';
  if (/^(gpt|o\d|chatgpt)/.test(normalized)) return 'openai';
  throw new Error(`Unsupported AI model "${modelName}". Use an OpenRouter id such as "google/gemini-4-neon".`);
}

export function hasApiKeyForModel(modelName: string) {
  return providerForModel(modelName) === 'openrouter' ? Boolean(process.env.OPENROUTER_API_KEY) : Boolean(process.env.OPENAI_API_KEY);
}

/** Reasoning models own their sampling: OpenAI's reject temperature, and Gemini 4 ignores or rejects it. */
export function modelSupportsTemperature(modelName: string) {
  const name = modelName.trim().toLowerCase().replace(/^[^/]+\//, '');
  return !/^(gpt-5|gpt-6|o\d|gemini-4)/.test(name);
}

/** Retries are owned by the engine's resilience layer, so provider clients never retry on their own. */
export function createChatModel(spec: ModelSpec): BaseChatModel {
  if (spec.instance) return spec.instance;
  const temperature = modelSupportsTemperature(spec.model) ? spec.temperature : undefined;
  if (providerForModel(spec.model) === 'openrouter') {
    if (!process.env.OPENROUTER_API_KEY) throw new Error('OpenRouter API key is not configured.');
    const config = spec.openRouter;
    return new ChatOpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      model: spec.model,
      useResponsesApi: false,
      configuration: { baseURL: 'https://openrouter.ai/api/v1', defaultHeaders: { 'X-OpenRouter-Title': 'Reed' } },
      temperature,
      maxRetries: 0,
      maxTokens: config?.maxCompletionTokens ?? spec.maxTokens,
      modelKwargs: {
        ...(config ? openRouterRequestSettings(config) : { reasoning: reasoningFor(spec.reasoningEffort) }),
        ...(!config && spec.routing ? { provider: providerRequest(spec.routing) } : {}),
        ...(spec.sessionId ? { session_id: spec.sessionId } : {}),
      },
    });
  }
  if (!process.env.OPENAI_API_KEY) throw new Error(`OpenAI API key is not configured for ${spec.model}.`);
  return new ChatOpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    model: spec.model,
    temperature,
    maxRetries: 0,
    maxTokens: spec.maxTokens,
    // Reasoning models only accept function tools on the Responses API.
    useResponsesApi: true,
    reasoning: spec.reasoningEffort ? { effort: spec.reasoningEffort === 'max' ? 'high' : spec.reasoningEffort } : undefined,
  } as ConstructorParameters<typeof ChatOpenAI>[0] & { reasoning?: { effort: string } });
}

/**
 * OpenRouter's unified reasoning setting. The model's thinking stays on the server. `minimal` and
 * `none` go through as they are; a model that does not accept one answers with an error, which the
 * resilience layer treats like any failed attempt (retries, then the backup).
 */
export function reasoningFor(effort: ReasoningEffort | undefined) {
  if (!effort) return { enabled: true, exclude: true };
  if (effort === 'none') return { effort: 'none' };
  return { effort: effort === 'max' ? 'high' : effort, exclude: true };
}

export function providerRequest(routing: ProviderRouting) {
  return {
    ...(routing.order?.length ? { order: routing.order } : {}),
    ...(routing.only?.length ? { only: routing.only } : {}),
    ...(routing.sort ? { sort: routing.sort } : {}),
    allow_fallbacks: routing.allowFallbacks ?? true,
  };
}

/** OpenRouter's Chat Completions extensions. */
export function openRouterRequestSettings(config: OpenRouterSettings) {
  return {
    reasoning: config.reasoning.mode === 'effort'
      ? { effort: config.reasoning.effort, enabled: true, exclude: true }
      : { enabled: true, exclude: true },
    provider: {
      only: config.routing.providers,
      allow_fallbacks: true,
      require_parameters: true,
      sort: 'throughput',
      preferred_min_throughput: config.routing.preferredMinThroughput,
      max_price: config.routing.maxPrice,
    },
  };
}
