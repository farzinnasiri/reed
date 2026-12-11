import { tool } from '@langchain/core/tools';
import { createMiddleware } from 'langchain';
import { z } from 'zod/v4';

// Tool schemas lead every thinker request and are resent on every round, and most turns use two
// or three tools. So the thinker always has a small core (lookups, calculate, memory, skills,
// ask_probe, record_activity, think_harder, its specialists) and gets the rest in kits:
// - chosen before the first call, in code, from the surface, what is attached, the open skills
//   and their words (no model round);
// - kept for a few turns once used, so the list doesn't change every turn and stays cached;
// - loadable mid-turn with load_tools, which lists every kit in its own (fixed) description.
// The agent is built with every tool, so a kit tool called before it was loaded still runs (and
// its kit loads); `toolKitMiddleware` only decides which schemas each model call carries.

export type KitName = 'planning' | 'commitment' | 'cards' | 'background' | 'workout';

type Kit = { tools: readonly string[]; about: string };

export const KITS: Record<KitName, Kit> = {
  planning: { tools: ['planning_options', 'propose_plan', 'make_exercise'], about: 'a workout plan card; an exercise the catalog lacks' },
  commitment: { tools: ['propose_commitment'], about: 'a commitment or challenge card' },
  cards: { tools: ['show_widget', 'record_bodyweight', 'suggest_coaching_change'], about: 'app cards, a bodyweight, a coaching-settings change' },
  background: { tools: ['start_background_job'], about: 'hand long work off, reply now' },
  workout: { tools: ['workout_options', 'propose_workout_change'], about: 'add or swap an exercise mid-workout' },
};

/** Fixed order: kit tools follow the core, so a kit coming or going leaves the core's prefix alone. */
const KIT_ORDER: KitName[] = ['workout', 'planning', 'commitment', 'cards', 'background'];

const KIT_OF_TOOL = new Map<string, KitName>(KIT_ORDER.flatMap(kit => KITS[kit].tools.map(name => [name, kit] as const)));

export function kitOf(toolName: string): KitName | null {
  return KIT_OF_TOOL.get(toolName) ?? null;
}

export function isKitName(name: string): name is KitName {
  return name in KITS;
}

/** Skills whose procedure ends in a kit's tool. Open skill, loaded kit. */
const SKILL_KITS: Record<string, KitName> = {
  'choosing-exercises': 'planning',
  'planning-a-block': 'planning',
  'hybrid-week': 'planning',
  'commitments-and-challenges': 'commitment',
  'getting-back-on-track': 'commitment',
};

export function kitForSkill(skill: string): KitName | null {
  return SKILL_KITS[skill] ?? null;
}

// Plain cues in their message. Loose on purpose: a kit loaded for nothing costs its few hundred
// tokens for one turn; a kit missing costs a load_tools round.
const CUES: Array<{ kit: KitName; pattern: RegExp }> = [
  { kit: 'planning', pattern: /\b(plan|planning|programme|program|routine|split|schedule|block|days? a week|what should i (?:do|train)|(?:today|tomorrow)'?s? (?:session|workout)|(?:build|design|write|give) me|session for|workout for|exercises?|drills?|laps|physio\w*|pt|rehab)\b/i },
  { kit: 'commitment', pattern: /\b(challenge|commit(?:ment|ted)?|accountab\w*|hold me to|habit|every (?:day|morning|night|evening)|daily|\d+ days (?:straight|in a row)|streak)\b/i },
  { kit: 'cards', pattern: /\b(weigh(?:ed|ing|-in| in)?|weight is|bodyweight|body weight|scale|lost \d|gained \d|quick[- ]?log|my map|the map|journeys?|my focus|push me|be (?:harder|softer|gentler|nicer|blunter|more direct)|go easy on me|swear\w*|cursing|too (?:long|wordy|short)|shorter (?:answers|replies|messages)|more detail|less detail|check[- ]?ins?|stop checking)\b/i },
];

export type KitRoute = {
  surface: 'chat' | 'workout' | 'intake';
  message: string;
  /** Reed's last message: "yes, do it" answers an offer of a plan or a challenge made there. */
  lastReply?: string | null;
  /** Photos attached to this message: a scale, a screen of numbers, an old programme. */
  hasImages: boolean;
  /** Skills open in the first call: mounted, and routed for this message. */
  openSkills: Iterable<string>;
  /** Kits still sticky from the last few turns (`ActiveContext.kits`). */
  sticky: Iterable<string>;
};

/** The kits each surface can use. Workout has no plans, commitments or background work; it always has its changes, and make_exercise. */
export function surfaceKits(surface: KitRoute['surface']): { available: KitName[]; always: KitName[] } {
  if (surface === 'workout') return { available: ['workout', 'cards'], always: ['workout'] };
  // Intake takes in notes and photos (a scale, an old programme): it keeps its cards, and has no plans or commitments.
  if (surface === 'intake') return { available: ['cards', 'background'], always: ['cards'] };
  return { available: ['planning', 'commitment', 'cards', 'background'], always: [] };
}

/** The kits of one turn, with the first call's chosen from the route. */
export function kitsForTurn(route: KitRoute) {
  const { available, always } = surfaceKits(route.surface);
  return new ToolKits(available, routeKits(route), always);
}

/** The kits the first model call carries. Deterministic: no model round. */
export function routeKits(route: KitRoute): Set<KitName> {
  const { available, always } = surfaceKits(route.surface);
  const can = new Set(available);
  const kits = new Set<KitName>(always);
  const add = (kit: string | null) => { if (kit && isKitName(kit) && can.has(kit)) kits.add(kit); };
  for (const kit of route.sticky) add(kit);
  for (const skill of route.openSkills) add(kitForSkill(skill));
  if (route.hasImages) add('cards');
  for (const cue of CUES) if (cue.pattern.test(route.message) || (route.lastReply && cue.pattern.test(route.lastReply))) add(cue.kit);
  return kits;
}

/**
 * The kits of one thinking loop: what is loaded now, and what this turn used (kept sticky for
 * the next turns). `available` is fixed for the surface; only `loaded` changes during a turn.
 */
export class ToolKits {
  readonly available: readonly KitName[];
  /** Loaded on every turn of this surface, so not worth listing in load_tools. */
  readonly always: readonly KitName[];
  readonly start: readonly KitName[];
  private readonly loaded: Set<KitName>;
  /** Kits loaded mid-turn by load_tools, by a skill read, or by calling one of their tools. */
  readonly loadedMidTurn: KitName[] = [];
  /** Kits this turn used: a tool of theirs was called, or the thinker loaded them. */
  readonly used = new Set<KitName>();

  constructor(available: readonly KitName[], start: Iterable<KitName>, always: readonly KitName[] = []) {
    this.available = KIT_ORDER.filter(kit => available.includes(kit));
    this.always = always;
    this.loaded = new Set([...start].filter(kit => this.available.includes(kit)));
    this.start = this.available.filter(kit => this.loaded.has(kit));
  }

  /** Whether a tool's schema goes with the next model call. Tools in no kit always do. */
  visible(toolName: string) {
    const kit = kitOf(toolName);
    return !kit || !this.available.includes(kit) || this.loaded.has(kit);
  }

  isLoaded(kit: KitName) {
    return this.loaded.has(kit);
  }

  /** Loads a kit for the rest of the turn. False if it was already loaded or isn't on this surface. */
  load(kit: KitName, reason: 'asked' | 'skill' | 'called') {
    if (!this.available.includes(kit)) return false;
    if (reason !== 'skill') this.used.add(kit);
    if (this.loaded.has(kit)) return false;
    this.loaded.add(kit);
    this.loadedMidTurn.push(kit);
    return true;
  }

  /** Not loaded yet, in their fixed order. */
  get unloaded() {
    return this.available.filter(kit => !this.loaded.has(kit));
  }

  /** Orders tools for a model call: the core as given, then loaded kits in their fixed order. */
  arrange<T extends { name: string }>(tools: readonly T[]): T[] {
    const core = tools.filter(item => !kitOf(item.name) || !this.available.includes(kitOf(item.name)!));
    const kitTools = this.available.filter(kit => this.loaded.has(kit)).flatMap(kit => tools.filter(item => kitOf(item.name) === kit));
    return [...core, ...kitTools];
  }
}

/** The index of kits, in load_tools' own description so it never changes during a turn or between turns on a surface. */
export function kitIndex(kits: readonly KitName[]) {
  return kits.map(kit => `- ${kit}: ${KITS[kit].tools.join(', ')} (${KITS[kit].about})`).join('\n');
}

export function loadToolsTool(kits: ToolKits) {
  return tool(({ names }) => {
    const wanted = new Set<KitName>();
    const unknown: string[] = [];
    for (const name of names) {
      const kit = isKitName(name) ? name : kitOf(name);
      if (kit && kits.available.includes(kit)) wanted.add(kit);
      else unknown.push(name);
    }
    const added = [...wanted].filter(kit => kits.load(kit, 'asked'));
    const already = [...wanted].filter(kit => !added.includes(kit));
    return [
      added.length ? `Loaded ${added.map(kit => `${kit} (${KITS[kit].tools.join(', ')})`).join('; ')}: use them from your next step.` : '',
      already.length ? `${already.join(', ')} already loaded.` : '',
      unknown.length ? `Not available here: ${unknown.join(', ')}. Kits: ${kits.available.join(', ')}.` : '',
    ].filter(Boolean).join(' ');
  }, {
    name: 'load_tools',
    description: [
      'Load more tools, usable from your next step. Load with your lookups when you can.',
      kitIndex(kits.available.filter(kit => !kits.always.includes(kit))),
    ].join('\n'),
    schema: z.object({ names: z.array(z.string()).min(1).max(5).describe('Kits or tools') }),
  });
}

/**
 * Sends each model call only the core and the loaded kits, core first. A kit tool called while
 * hidden still runs (its arguments are checked as always) and loads its kit; a skill read loads
 * the kit its procedure needs. Goes inside the limit middlewares; the escalation and resilience
 * layers pass `tools` through untouched.
 */
export function toolKitMiddleware(kits: ToolKits) {
  return createMiddleware({
    name: 'ReedToolKits',
    wrapModelCall: async (request, handler) => {
      const named = request.tools as Array<(typeof request.tools)[number] & { name: string }>;
      return await handler({ ...request, tools: kits.arrange(named.filter(item => kits.visible(item.name))) });
    },
    wrapToolCall: async (request, handler) => {
      const { name, args } = request.toolCall;
      const kit = kitOf(name);
      if (kit) kits.load(kit, 'called');
      if (name === 'read_skill') {
        const skill = typeof (args as { name?: unknown })?.name === 'string' ? String((args as { name: string }).name) : '';
        const forSkill = kitForSkill(skill);
        if (forSkill) kits.load(forSkill, 'skill');
      }
      return await handler(request);
    },
  });
}
