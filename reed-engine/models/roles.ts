import type { ModelPair } from './resilience';
import type { ModelSpec, OpenRouterSettings, ProviderRouting, ReasoningEffort } from './provider';

// Each job in the engine has a role, and each role has a model; change one with environment
// variables. All of them go through OpenRouter. Reed's voice is Gemini 4 Neon at low thinking: it
// is the model that sounds most like a person. The thinker and the specialists are GPT-6.1 Terra.
// Background writing nobody waits on (the journal, the profile page's text) and the holding line
// run on DeepSeek V4.1 Flash, which is far cheaper. GLM is the cheap backup everywhere except
// vision, which needs a model that reads images.
//
// Every role reads the same five variables, with its prefix P from ROLE_ENV:
//   REED_P_MODEL               an OpenRouter id
//   REED_P_REASONING_EFFORT    none | minimal | low | medium | high | max
//   REED_P_PROVIDER_ORDER      hosts to try first, comma separated (e.g. "together/fast,baseten/fast")
//   REED_P_PROVIDER_ONLY       hosts allowed, comma separated
//   REED_P_PROVIDER_SORT       throughput | latency | price
// REED_BACKUP_MODEL changes the backup for every role but vision (REED_IMAGE_ANALYSIS_BACKUP_MODEL).

export type ModelRole = 'voice' | 'thinker' | 'analyst' | 'researcher' | 'memory' | 'summary' | 'vision' | 'holding' | 'profileInsight';

type Env = Record<string, string | undefined>;

// Kept here rather than imported from provider.ts: Convex's default runtime reads this file
// (profile insight) and must not pull in the LangChain client.
const REASONING_EFFORTS: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'max'];

/** The environment prefix of each role, e.g. REED_VOICE_MODEL. */
export const ROLE_ENV: Record<ModelRole, string> = {
  voice: 'VOICE',
  thinker: 'THINKER',
  analyst: 'ANALYST',
  researcher: 'RESEARCH',
  memory: 'MEMORY',
  summary: 'SUMMARY',
  vision: 'IMAGE_ANALYSIS',
  holding: 'HOLDING',
  profileInsight: 'PROFILE_INSIGHT',
};

export const DEFAULT_MODEL = 'openai/gpt-6.1-terra';
export const VOICE_MODEL = 'google/gemini-4-neon';
/** DeepSeek's newest V4.1 Flash. Cheap and quick; used where a slip costs little. */
export const FLASH_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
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

type RoleDefault = { model: string; effort?: ReasoningEffort; temperature?: number; routing?: ProviderRouting };

const DEFAULTS: Record<ModelRole, RoleDefault> = {
  voice: { model: VOICE_MODEL, effort: 'low', temperature: 0.6 },
  thinker: { model: DEFAULT_MODEL, effort: 'medium' },
  analyst: { model: DEFAULT_MODEL, effort: 'medium', temperature: 0.2 },
  researcher: { model: DEFAULT_MODEL, effort: 'medium', temperature: 0.2 },
  // Reflection writes beliefs and journeys as structured output; it stays on Terra until an eval
  // shows DeepSeek keeps it right (REED_MEMORY_MODEL to try it).
  memory: { model: DEFAULT_MODEL, effort: 'low', temperature: 0.1 },
  summary: { model: FLASH_MODEL, effort: 'low', temperature: 0.1 },
  vision: { model: DEFAULT_MODEL, effort: 'low', temperature: 0.2 },
  // A one-line "pulling your weigh-ins" while thinking runs long: no reasoning, quickest host.
  holding: { model: FLASH_MODEL, effort: 'none', temperature: 0.7, routing: { sort: 'latency' } },
  profileInsight: { model: FLASH_MODEL, effort: 'low', temperature: 0.35 },
};

const list = (value: string | undefined) => value?.split(',').map(item => item.trim()).filter(Boolean);

function effort(value: string | undefined, fallback: ReasoningEffort | undefined): ReasoningEffort | undefined {
  return REASONING_EFFORTS.includes(value as ReasoningEffort) ? value as ReasoningEffort : fallback;
}

function routingFor(prefix: string, env: Env, fallback?: ProviderRouting): ProviderRouting | undefined {
  const order = list(env[`REED_${prefix}_PROVIDER_ORDER`]);
  const only = list(env[`REED_${prefix}_PROVIDER_ONLY`]);
  const sortValue = env[`REED_${prefix}_PROVIDER_SORT`];
  const sort = sortValue === 'throughput' || sortValue === 'latency' || sortValue === 'price' ? sortValue : undefined;
  if (!order && !only && !sort) return fallback;
  return { ...(order ? { order } : {}), ...(only ? { only } : {}), ...(sort ? { sort } : {}) };
}

/** One role's primary model, from its defaults and the environment. */
export function roleSpec(role: ModelRole, env: Env = process.env, follow?: ModelSpec): ModelSpec {
  const prefix = ROLE_ENV[role];
  const base = DEFAULTS[role];
  // Older variable names stay accepted.
  const legacyModel = role === 'memory' ? env.REED_COACHING_MEMORY_MODEL : undefined;
  const own = env[`REED_${prefix}_MODEL`] ?? legacyModel;
  const model = own ?? follow?.model ?? base.model;
  // A role that follows another model also follows its hosts, unless it names its own.
  const routing = routingFor(prefix, env, !own && follow ? follow.routing : model === base.model ? base.routing : undefined);
  return {
    model,
    reasoningEffort: effort(env[`REED_${prefix}_REASONING_EFFORT`], base.effort),
    ...(base.temperature !== undefined ? { temperature: base.temperature } : {}),
    ...(routing ? { routing } : {}),
    ...(role === 'voice' && env.REED_VOICE_CACHE === 'explicit' ? { explicitCache: true } : {}),
  };
}

function backupSpec(model: string, temperature?: number): ModelSpec {
  return { model, temperature, ...(model === DEFAULT_BACKUP ? { openRouter: GLM_ROUTING } : {}) };
}

/** Model pairs for every role, read from the environment. */
export function engineModelRoles(env: Env = process.env): Record<ModelRole, ModelPair> {
  const backupModel = env.REED_BACKUP_MODEL ?? DEFAULT_BACKUP;
  const thinker = roleSpec('thinker', env);
  const pair = (role: ModelRole, primary: ModelSpec = roleSpec(role, env)): ModelPair => ({ primary, backup: backupSpec(backupModel, primary.temperature ?? 0.3) });
  return {
    voice: pair('voice'),
    thinker: pair('thinker', thinker),
    // Specialists follow the thinker's model unless set on their own.
    analyst: pair('analyst', roleSpec('analyst', env, env.REED_THINKER_MODEL ? thinker : undefined)),
    researcher: pair('researcher', roleSpec('researcher', env, env.REED_THINKER_MODEL ? thinker : undefined)),
    memory: pair('memory'),
    summary: pair('summary'),
    vision: { primary: roleSpec('vision', env), backup: { model: env.REED_IMAGE_ANALYSIS_BACKUP_MODEL ?? 'google/gemini-3.1-flash-lite', temperature: 0.2 } },
    // A holding line that fails is simply not sent; no backup, so it never arrives late.
    holding: { primary: roleSpec('holding', env) },
    profileInsight: pair('profileInsight'),
  };
}

/**
 * The same pairs with an OpenRouter session id on every model, so one person's calls stick to the
 * host that already holds their cached prompt. The key is opaque (a hash of an id).
 */
export function withSessionAffinity<T extends Record<string, ModelPair>>(models: T, key: string | null | undefined): T {
  if (!key) return models;
  const sessionId = `reed-${fnv1a(key)}`;
  const stick = (spec: ModelSpec): ModelSpec => (spec.instance ? spec : { ...spec, sessionId });
  return Object.fromEntries(Object.entries(models).map(([role, pair]) => [role, { primary: stick(pair.primary), ...(pair.backup ? { backup: stick(pair.backup) } : {}) }])) as T;
}

function fnv1a(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
