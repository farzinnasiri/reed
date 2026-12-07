import type { ModelPair } from './resilience';
import type { ModelSpec, OpenRouterSettings, ReasoningEffort } from './provider';

// Each job in the engine has a role, and each role has a model; change one with an environment
// variable. All of them go through OpenRouter. Reed's voice is Gemini 4 Neon at low thinking: it
// is the model that sounds most like a person. Every other role is GPT-6.1 Terra. GLM is the
// cheap backup everywhere except vision, which needs a model that reads images.

type ModelRole = 'voice' | 'thinker' | 'analyst' | 'researcher' | 'memory' | 'summary' | 'vision';

type Env = Record<string, string | undefined>;

const effort = (value: string | undefined, fallback: ReasoningEffort): ReasoningEffort =>
  value === 'minimal' || value === 'low' || value === 'medium' || value === 'high' || value === 'max' ? value : fallback;

function spec(model: string, reasoningEffort?: ReasoningEffort, temperature?: number): ModelSpec {
  return { model, reasoningEffort, temperature };
}

export const DEFAULT_MODEL = 'openai/gpt-6.1-terra';
export const VOICE_MODEL = 'google/gemini-4-neon';
// A different provider than the primaries, and one that accepts full JSON-schema tools.
const DEFAULT_BACKUP = 'z-ai/glm-5.3-flash';

/** OpenRouter routing for GLM. Reasoning is mandatory for it; low keeps the backup fast. */
const GLM_ROUTING: OpenRouterSettings = {
  model: DEFAULT_BACKUP,
  reasoning: { mode: 'effort', effort: 'low' },
  // Reasoning and visible output share this budget.
  maxCompletionTokens: 8192,
  // USD per million tokens, as OpenRouter's max_price expects.
  routing: { providers: ['coreweave', 'fireworks/us'], preferredMinThroughput: 60, maxPrice: { prompt: 0.25, completion: 0.8 } },
};

function backupSpec(model: string, temperature: number): ModelSpec {
  return { model, temperature, ...(model === DEFAULT_BACKUP ? { openRouter: GLM_ROUTING } : {}) };
}

/** Model pairs for every role, read from the environment. */
export function engineModelRoles(env: Env = process.env): Record<ModelRole, ModelPair> {
  const thinker = env.REED_THINKER_MODEL ?? DEFAULT_MODEL;
  const backupModel = env.REED_BACKUP_MODEL ?? DEFAULT_BACKUP;
  const backup = (temperature: number) => backupSpec(backupModel, temperature);
  return {
    voice: {
      primary: spec(env.REED_VOICE_MODEL ?? VOICE_MODEL, effort(env.REED_VOICE_REASONING_EFFORT, 'low'), 0.6),
      backup: backup(0.6),
    },
    thinker: {
      primary: spec(thinker, effort(env.REED_THINKER_REASONING_EFFORT, 'medium')),
      backup: backup(0.3),
    },
    analyst: {
      primary: spec(env.REED_ANALYST_MODEL ?? thinker, effort(env.REED_ANALYST_REASONING_EFFORT, 'medium')),
      backup: backup(0.2),
    },
    researcher: {
      primary: spec(env.REED_RESEARCH_MODEL ?? thinker, effort(env.REED_RESEARCH_REASONING_EFFORT, 'medium')),
      backup: backup(0.2),
    },
    memory: {
      primary: spec(env.REED_COACHING_MEMORY_MODEL ?? DEFAULT_MODEL, effort(env.REED_MEMORY_REASONING_EFFORT, 'low'), 0.1),
      backup: backup(0.1),
    },
    summary: {
      primary: spec(env.REED_SUMMARY_MODEL ?? DEFAULT_MODEL, effort(env.REED_SUMMARY_REASONING_EFFORT, 'low'), 0.1),
      backup: backup(0.1),
    },
    vision: {
      primary: spec(env.REED_IMAGE_ANALYSIS_MODEL ?? DEFAULT_MODEL, effort(env.REED_IMAGE_ANALYSIS_REASONING_EFFORT, 'low'), 0.2),
      backup: spec(env.REED_IMAGE_ANALYSIS_BACKUP_MODEL ?? 'google/gemini-3.1-flash-lite', undefined, 0.2),
    },
  };
}

