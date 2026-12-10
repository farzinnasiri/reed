import type { SkillDoc } from './agents/skills';

// What Reed is in the middle of with the person, carried across a few turns of one conversation:
// the topic, the skills that topic needed (kept mounted so the thinker doesn't reopen them every
// turn), the tool kits it used (kept loaded the same way, agents/tool-kits.ts), what is settled
// and what is still to ask. Memory and the journal hold long-term facts;
// this is the short-lived scratchpad. It decays on its own: skills drop after a few turns without
// being reopened, everything resets when the topic changes, and a long silence wipes it.

export type MountedSkill = { name: string; turnsLeft: number };

export type ActiveContext = {
  topic: string | null;
  mountedSkills: MountedSkill[];
  /** Tool kits used lately, loaded on the next turns' first call. Absent on scratchpads saved before kits. */
  kits?: MountedSkill[];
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

export const SKILL_MOUNT_TURNS = 3;
/** Turns a used tool kit stays loaded, as a skill stays mounted. */
export const KIT_STICKY_TURNS = 3;
export const MAX_MOUNTED_SKILLS = 3;
export const MAX_ESTABLISHED = 6;
export const MAX_OPEN_QUESTIONS = 3;
export const MAX_ITEM_CHARS = 140;
export const MAX_TOPIC_CHARS = 80;
/** After this long without a turn, the conversation starts fresh. */
export const ACTIVE_CONTEXT_TTL_MS = 48 * 60 * 60 * 1000;

const EMPTY: Omit<ActiveContext, 'updatedAt'> = { topic: null, mountedSkills: [], kits: [], established: [], openQuestions: [] };

export function isActiveContextEmpty(context: ActiveContext | null | undefined) {
  return !context || (!context.topic && !context.mountedSkills.length && !context.kits?.length && !context.established.length && !context.openQuestions.length);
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

/** The context after one turn: decay, the skills read this turn, and what the thinker wrote down. */
export function advanceActiveContext(
  previous: ActiveContext | null | undefined,
  args: { readSkills: readonly string[]; usedKits?: readonly string[]; update?: ActiveContextUpdate | null; validSkillNames?: ReadonlySet<string>; validKitNames?: ReadonlySet<string>; now: number },
): ActiveContext {
  const { update, validSkillNames, validKitNames, now } = args;
  const prior = previous && !isStale(previous, now) ? previous : { ...EMPTY, updatedAt: now };
  const valid = (name: string) => !validSkillNames || validSkillNames.has(name);
  const changed = update?.topicChanged === true;
  const dropped = new Set(update?.dropSkills ?? []);

  // Most recently read first.
  const readNow = [...new Set([...args.readSkills].reverse())].filter(valid);
  const carried = changed
    ? []
    : prior.mountedSkills
      .map(skill => ({ name: skill.name, turnsLeft: skill.turnsLeft - 1 }))
      .filter(skill => skill.turnsLeft > 0 && !dropped.has(skill.name) && valid(skill.name));
  const mountedSkills = [
    ...readNow.map(name => ({ name, turnsLeft: SKILL_MOUNT_TURNS })),
    ...carried.filter(skill => !readNow.includes(skill.name)),
  ].slice(0, MAX_MOUNTED_SKILLS);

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

  return { topic, mountedSkills, ...(kits.length ? { kits } : {}), established, openQuestions, updatedAt: now };
}

/** The kits still sticky from the last few turns (not stale). */
export function stickyKitNames(activeContext: ActiveContext | null | undefined, now: number): string[] {
  if (!activeContext || isStale(activeContext, now)) return [];
  return (activeContext.kits ?? []).map(kit => kit.name);
}

/** The skills already open in the thinker's last message (mounted and not stale). */
export function openSkillNames(activeContext: ActiveContext | null | undefined, now: number): Set<string> {
  if (!activeContext || isStale(activeContext, now)) return new Set();
  return new Set(activeContext.mountedSkills.map(skill => skill.name));
}

/** The context as the thinker reads it, just before the moment. Empty when there is nothing to carry. */
export function renderActiveContext(activeContext: ActiveContext | null | undefined, skills: readonly SkillDoc[], now: number): string {
  if (!activeContext || isStale(activeContext, now) || isActiveContextEmpty(activeContext)) return '';
  const lines = ['# Active conversation context', 'Your scratchpad for what you and they are in the middle of. Update it with update_context; it is not memory.'];
  if (activeContext.topic) lines.push('', `Topic: ${activeContext.topic}`);
  if (activeContext.established.length) lines.push('', 'Established so far:', ...activeContext.established.map(item => `- ${item}`));
  if (activeContext.openQuestions.length) lines.push('', 'Still to clarify:', ...activeContext.openQuestions.map(item => `- ${item}`));
  const mounted = activeContext.mountedSkills
    .map(skill => skills.find(doc => doc.name === skill.name))
    .filter((doc): doc is SkillDoc => Boolean(doc));
  for (const doc of mounted) {
    lines.push('', `## Skill already open: ${doc.name}`, 'You read this recently and it is still mounted; no need to call read_skill for it again. Open a different skill only if the situation calls for one.', '', doc.content.trim());
  }
  return lines.join('\n');
}
