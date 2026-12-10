import type { ModelPair } from './resilience';
import type { ModelSpec, OpenRouterSettings, ProviderRouting, ReasoningEffort } from './provider';

// Each job in the engine has a role, and each role has a model; change one with environment
// variables. All of them go through OpenRouter. Reed's voice is Gemini 4 Hydrogen at low thinking:
// it sounds like a person and costs half of Gemini 4 Neon. The thinker and the specialists are
// GPT-6.1 Terra. Background writing nobody waits on (the journal, the profile page's text) and the
// holding line run on DeepSeek V4.1 Flash, which is far cheaper. GLM is the cheap backup everywhere
// except vision, which needs a model that reads images, and the voice, whose two models back each
// other up.
//
// A reply runs Fast or Thinking (the person's switch, or the thinker's think_harder in a Fast
// turn). Fast is the table below. Thinking (`thinkingModelRoles`) runs the thinker and its
// specialists at high effort (a Fast thinker runs at low) and writes with Gemini 4 Neon (REED_VOICE_THINKING_MODEL), with
// the Fast voice as its backup.
//
// Every role reads the same five variables, with its prefix P from ROLE_ENV:
//   REED_P_MODEL               an OpenRouter id
//   REED_P_REASONING_EFFORT    none | minimal | low | medium | high | max
//   REED_P_PROVIDER_ORDER      hosts to try first, comma separated (e.g. "together/fast,baseten/fast")
//   REED_P_PROVIDER_ONLY       hosts allowed, comma separated
//   REED_P_PROVIDER_SORT       throughput | latency | price
// REED_BACKUP_MODEL changes the backup for every role but vision (REED_IMAGE_ANALYSIS_BACKUP_MODEL)
// and the voice.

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
/** The Fast voice. */
export const VOICE_MODEL = 'google/gemini-4-hydrogen';
/** The Thinking voice, and the Fast voice's backup. */
export const THINKING_VOICE_MODEL = 'google/gemini-4-neon';
/** How hard the thinker and its specialists reason in a Thinking reply. */
export const THINKING_EFFORT: ReasoningEffort = 'high';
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
  // Low keeps a Fast reply to a few quick rounds (15 to 26 s live against 42 to 70 s at medium, with
  // the same substance). Thinking replies and turns nobody waits on run at THINKING_EFFORT.
  thinker: { model: DEFAULT_MODEL, effort: 'low' },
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

/** The Thinking voice: Neon at low effort, like the voice before it. Only its model is set by environment. */
function thinkingVoiceSpec(env: Env): ModelSpec {
  return {
    model: env.REED_VOICE_THINKING_MODEL ?? THINKING_VOICE_MODEL,
    reasoningEffort: DEFAULTS.voice.effort,
    temperature: DEFAULTS.voice.temperature,
    ...(env.REED_VOICE_CACHE === 'explicit' ? { explicitCache: true } : {}),
  };
}

/** Model pairs for every role, read from the environment. These are the Fast ones. */
export function engineModelRoles(env: Env = process.env): Record<ModelRole, ModelPair> {
  const backupModel = env.REED_BACKUP_MODEL ?? DEFAULT_BACKUP;
  const thinker = roleSpec('thinker', env);
  const pair = (role: ModelRole, primary: ModelSpec = roleSpec(role, env)): ModelPair => ({ primary, backup: backupSpec(backupModel, primary.temperature ?? 0.3) });
  return {
    // The two voices back each other up.
    voice: { primary: roleSpec('voice', env), backup: thinkingVoiceSpec(env) },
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

/** The roles a Thinking reply changes. Everything else runs as in Fast. */
export type ThinkingModelRoles = Record<'thinker' | 'analyst' | 'researcher' | 'voice', ModelPair>;

/**
 * A Thinking reply: the thinker and its specialists on the same models at THINKING_EFFORT, and
 * the Thinking voice (Neon) with the Fast voice as its backup.
 */
export function thinkingModelRoles(env: Env = process.env): ThinkingModelRoles {
  const fast = engineModelRoles(env);
  const deeper = (pair: ModelPair): ModelPair => ({ ...pair, primary: { ...pair.primary, reasoningEffort: THINKING_EFFORT } });
  return {
    thinker: deeper(fast.thinker),
    analyst: deeper(fast.analyst),
    researcher: deeper(fast.researcher),
    voice: { primary: thinkingVoiceSpec(env), backup: fast.voice.primary },
  };
}

/**
 * The same pairs with an OpenRouter session id on every model, so one person's calls stick to the
 * host that already holds their cached prompt. The key is opaque (a hash of an id). Nested sets of
 * pairs (the coach's Thinking models) get it too.
 */
export function withSessionAffinity<T extends object>(models: T, key: string | null | undefined): T {
  if (!key) return models;
  const sessionId = `reed-${fnv1a(key)}`;
  const stick = (spec: ModelSpec): ModelSpec => (spec.instance ? spec : { ...spec, sessionId });
  const pin = (value: unknown): unknown => {
    if (!value || typeof value !== 'object') return value;
    if ('primary' in value) {
      const pair = value as ModelPair;
      return { primary: stick(pair.primary), ...(pair.backup ? { backup: stick(pair.backup) } : {}) };
    }
    return Object.fromEntries(Object.entries(value).map(([role, inner]) => [role, pin(inner)]));
  };
  return pin(models) as T;
}

function fnv1a(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
