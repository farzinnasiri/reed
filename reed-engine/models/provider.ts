import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOpenAI } from '@langchain/openai';
import { ChatXAI } from '@langchain/xai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

// Builds a LangChain chat model from a model name. The provider is inferred from the name:
// "vendor/model" goes through OpenRouter, "gpt-*" to OpenAI, "gemini-*" to Google, "grok-*" to xAI.

export type ModelProvider = 'google' | 'openai' | 'xai' | 'openrouter';
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'max';

/** OpenRouter routing for the speaking model. Mirrors the admin-editable coach reply settings. */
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
  /** Required for OpenRouter models. */
  openRouter?: OpenRouterSettings;
  /** A ready model, used as is. For scripted models in tests and offline runs. */
  instance?: BaseChatModel;
};

export function providerForModel(modelName: string): ModelProvider {
  const normalized = modelName.trim().toLowerCase();
  if (normalized.includes('/')) return 'openrouter';
  if (normalized.startsWith('grok')) return 'xai';
  if (normalized.startsWith('gemini')) return 'google';
  if (normalized.startsWith('gpt') || normalized.startsWith('o') || normalized.startsWith('chatgpt')) return 'openai';
  throw new Error(`Unsupported AI model provider for model "${modelName}".`);
}

export function hasApiKeyForModel(modelName: string) {
  const provider = providerForModel(modelName);
  if (provider === 'openrouter') return Boolean(process.env.OPENROUTER_API_KEY);
  if (provider === 'xai') return Boolean(process.env.XAI_API_KEY);
  if (provider === 'google') return Boolean(process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY);
  return Boolean(process.env.OPENAI_API_KEY);
}

export function modelSupportsTemperature(modelName: string) {
  const normalized = modelName.trim().toLowerCase();
  return !(providerForModel(modelName) === 'openai' && /^(gpt-5|gpt-6|o\d)/.test(normalized));
}

/** Retries are owned by the engine's resilience layer, so provider clients never retry on their own. */
export function createChatModel(spec: ModelSpec): BaseChatModel {
  if (spec.instance) return spec.instance;
  const provider = providerForModel(spec.model);
  const temperature = modelSupportsTemperature(spec.model) ? spec.temperature : undefined;
  if (provider === 'openrouter') {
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
      modelKwargs: config ? openRouterRequestSettings(config) : { reasoning: { enabled: true, exclude: true } },
    });
  }
  if (provider === 'xai') {
    if (!process.env.XAI_API_KEY) throw new Error(`xAI API key is not configured for ${spec.model}.`);
    return new ChatXAI({
      apiKey: process.env.XAI_API_KEY,
      model: spec.model,
      temperature,
      maxRetries: 0,
      reasoningEffort: spec.reasoningEffort,
    } as ConstructorParameters<typeof ChatXAI>[0] & { reasoningEffort?: string });
  }
  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error(`Google API key is not configured for ${spec.model}.`);
    return new ChatGoogleGenerativeAI({ apiKey, model: spec.model, temperature, maxRetries: 0, maxOutputTokens: spec.maxTokens });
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
