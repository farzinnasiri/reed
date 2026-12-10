import type { SkillDoc } from './agents/skills';

// What Reed is in the middle of with the person, carried across the turns of one conversation:
// the topic, the skills that topic needed (kept mounted so the thinker doesn't reopen them every
// turn), the tool kits it used (kept loaded a few turns, agents/tool-kits.ts), what is settled
// and what is still to ask. Memory and the journal hold long-term facts; this is the short-lived
// scratchpad. It decays on its own: skills stay while the conversation is hot and drop when it
// cools, the topic changes or the thinker drops them; everything resets after a long silence.
// Which skills open for a turn, and why, is reed-engine/skill-lifecycle.ts.

/** A skill kept open for the next turn. The list is most recently relevant first. */
export type MountedSkill = { name: string };

export type ActiveContext = {
  topic: string | null;
  mountedSkills: MountedSkill[];
  /** Tool kits used lately, loaded on the next turns' first call. Absent on scratchpads saved before kits. */
  kits?: StickyKit[];
  /**
   * Skills the router opened once in this hot conversation that the thinker didn't read. A second
   * match while the conversation is still hot mounts them (the router alone never frames a whole
   * conversation from one word).
   */
  routedOnce?: string[];
  established: string[];
  openQuestions: string[];
  updatedAt: number;
};

/** What the thinker asked to change with `update_context`. Lists replace the current ones. */
export type ActiveContextUpdate = {
  topic?: string | null;
  topicChanged?: boolean;
  established?: string[];
  openQuestions?: string[];
  dropSkills?: string[];
};

/** Turns a used tool kit stays loaded. */
export const KIT_STICKY_TURNS = 3;

/** A tool kit used lately. */
export type StickyKit = { name: string; turnsLeft: number };

/** Why a skill is open in this turn's last message. */
export type OpenSkillReason = 'hot' | 'routed' | 'question' | 'commitment';

/** A skill open in this turn, most relevant first. `about` names the question or commitment that opened it. */
export type OpenSkill = { name: string; why: OpenSkillReason; about?: string };

/** Skills open in one turn's last message, mounted or opened for it. */
export const MAX_OPEN_SKILLS = 3;
/**
 * Estimated tokens all open skills may take together. A skill costs its whole length on every
 * model call of a turn (the last message isn't cached), so this bounds the worst case: three
 * skills of today's largest size fit, a fourth or an oversized newcomer doesn't.
 */
export const SKILL_TOKEN_BUDGET = 3_000;
/** A gap longer than this between turns and the conversation has cooled: its skills drop. Matches "warm" in convex/reed.ts. */
export const CONVERSATION_HOT_MS = 60 * 60 * 1000;
const MAX_ROUTED_ONCE = 4;
export const MAX_ESTABLISHED = 6;
export const MAX_OPEN_QUESTIONS = 3;
export const MAX_ITEM_CHARS = 140;
export const MAX_TOPIC_CHARS = 80;
/** After this long without a turn, the conversation starts fresh. */
export const ACTIVE_CONTEXT_TTL_MS = 48 * 60 * 60 * 1000;

const EMPTY: Omit<ActiveContext, 'updatedAt'> = { topic: null, mountedSkills: [], kits: [], established: [], openQuestions: [] };

export function isActiveContextEmpty(context: ActiveContext | null | undefined) {
  return !context || (!context.topic && !context.mountedSkills.length && !context.routedOnce?.length && !context.kits?.length && !context.established.length && !context.openQuestions.length);
}

function isStale(context: ActiveContext, now: number) {
  return now - context.updatedAt > ACTIVE_CONTEXT_TTL_MS;
}

function clip(text: string, max: number) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function bullets(items: readonly string[], max: number) {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const item of items) {
    const text = clip(item, MAX_ITEM_CHARS);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length === max) break;
  }
  return kept;
}

/** Rough tokens of a skill's body: about four characters a token. */
export function skillTokens(doc: Pick<SkillDoc, 'content'>) {
  return Math.ceil(doc.content.length / 4);
}

/**
 * The names that fit, in order: at most MAX_OPEN_SKILLS and SKILL_TOKEN_BUDGET together. The first
 * always fits; a later one that would break the budget is skipped, so the least recently relevant
 * go first. Unknown names are dropped.
 */
export function fitSkills(names: readonly string[], skills: readonly SkillDoc[]): string[] {
  const kept: string[] = [];
  let tokens = 0;
  for (const name of new Set(names)) {
    const doc = skills.find(skill => skill.name === name);
    if (!doc || kept.length === MAX_OPEN_SKILLS) continue;
    const cost = skillTokens(doc);
    if (kept.length && tokens + cost > SKILL_TOKEN_BUDGET) continue;
    kept.push(name);
    tokens += cost;
  }
  return kept;
}

/** Still in the same conversation: the scratchpad was written within the last hour. */
export function isConversationHot(context: ActiveContext | null | undefined, now: number) {
  return Boolean(context) && now - context!.updatedAt <= CONVERSATION_HOT_MS;
}

/**
 * The context after one turn: the skills that were open (hot, routed or for a situation), the
 * skills read this turn, and what the thinker wrote down.
 *
 * Skills: what was read this turn comes first, then what was open, in order. A routed skill stays
 * only if the thinker read it or the router matched it earlier in this hot conversation; otherwise it is remembered in `routedOnce`. A topic change keeps only what
 * this message opened or the thinker read; `dropSkills` unmounts. Then the cap and budget.
 */
export function advanceActiveContext(
  previous: ActiveContext | null | undefined,
  args: { opened?: readonly OpenSkill[]; readSkills: readonly string[]; usedKits?: readonly string[]; update?: ActiveContextUpdate | null; skills: readonly SkillDoc[]; validKitNames?: ReadonlySet<string>; now: number },
): ActiveContext {
  const { update, skills, validKitNames, now } = args;
  const prior = previous && !isStale(previous, now) ? previous : { ...EMPTY, updatedAt: now };
  const hot = isConversationHot(previous, now);
  const changed = update?.topicChanged === true;
  const dropped = new Set(update?.dropSkills ?? []);
  const opened = args.opened ?? [];

  // Most recently read first.
  const readNow = [...new Set([...args.readSkills].reverse())];
  const routedBefore = new Set(hot && !changed ? prior.routedOnce ?? [] : []);
  const routedOnce: string[] = [];
  const keep = (skill: OpenSkill) => {
    if (changed && skill.why === 'hot') return false;
    if (skill.why !== 'routed' || readNow.includes(skill.name) || routedBefore.has(skill.name)) return true;
    routedOnce.push(skill.name);
    return false;
  };
  const candidates = [...readNow, ...opened.filter(keep).map(skill => skill.name)].filter(name => !dropped.has(name));
  const mountedSkills = fitSkills(candidates, skills).map(name => ({ name }));
  const mountedNames = new Set(mountedSkills.map(skill => skill.name));
  const stillOnce = [...new Set([...routedOnce, ...routedBefore])].filter(name => !mountedNames.has(name) && !dropped.has(name)).slice(0, MAX_ROUTED_ONCE);

  // Kits decay like skills; a topic change clears them too.
  const usedNow = [...new Set(args.usedKits ?? [])].filter(name => !validKitNames || validKitNames.has(name));
  const keptKits = changed
    ? []
    : (prior.kits ?? [])
      .map(kit => ({ name: kit.name, turnsLeft: kit.turnsLeft - 1 }))
      .filter(kit => kit.turnsLeft > 0 && !usedNow.includes(kit.name) && (!validKitNames || validKitNames.has(kit.name)));
  const kits = [...usedNow.map(name => ({ name, turnsLeft: KIT_STICKY_TURNS })), ...keptKits];

  const topicSource = update?.topic !== undefined ? update.topic : changed ? null : prior.topic;
  const topic = topicSource ? clip(topicSource, MAX_TOPIC_CHARS) || null : null;
  const established = bullets(update?.established ?? (changed ? [] : prior.established), MAX_ESTABLISHED);
  const openQuestions = bullets(update?.openQuestions ?? (changed ? [] : prior.openQuestions), MAX_OPEN_QUESTIONS);

  return { topic, mountedSkills, ...(stillOnce.length ? { routedOnce: stillOnce } : {}), ...(kits.length ? { kits } : {}), established, openQuestions, updatedAt: now };
}

/** The kits still sticky from the last few turns (not stale). */
export function stickyKitNames(activeContext: ActiveContext | null | undefined, now: number): string[] {
  if (!activeContext || isStale(activeContext, now)) return [];
  return (activeContext.kits ?? []).map(kit => kit.name);
}

/** The skills still mounted from earlier in a hot conversation, most recently relevant first. */
export function hotSkillNames(activeContext: ActiveContext | null | undefined, now: number): string[] {
  if (!activeContext || isStale(activeContext, now) || !isConversationHot(activeContext, now)) return [];
  return activeContext.mountedSkills.map(skill => skill.name);
}

/** The scratchpad as the thinker reads it, just before the moment. Empty when there is nothing to carry. The open skills are rendered with it by `withMoment`. */
export function renderActiveContext(activeContext: ActiveContext | null | undefined, now: number): string {
  if (!activeContext || isStale(activeContext, now)) return '';
  if (!activeContext.topic && !activeContext.established.length && !activeContext.openQuestions.length) return '';
  const lines = ['# Active conversation context', 'Your scratchpad for what you and they are in the middle of. Update it with update_context; it is not memory.'];
  if (activeContext.topic) lines.push('', `Topic: ${activeContext.topic}`);
  if (activeContext.established.length) lines.push('', 'Established so far:', ...activeContext.established.map(item => `- ${item}`));
  if (activeContext.openQuestions.length) lines.push('', 'Still to clarify:', ...activeContext.openQuestions.map(item => `- ${item}`));
  return lines.join('\n');
}
