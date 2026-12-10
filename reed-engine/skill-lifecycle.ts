import { fitSkills, hotSkillNames, type ActiveContext, type OpenSkill } from './active-context';
import { routeSkills, SKILL } from './agents/skill-route';
import type { SkillDoc } from './agents/skills';
import type { PersonMemory } from './core/types';
import { MAX_QUESTION_SKILLS } from './questions';

// Which skills are open in a turn, and why. Three ways in, no model round for any of them:
// - hot: mounted earlier in this conversation and it hasn't cooled (active-context.ts);
// - routed: the person's words plainly call for it (agents/skill-route.ts), a hint for this turn;
// - a situation that lasts weeks: the message touches an open question (its skills, remembered
//   when Reed worked on it) or an active commitment.
// The list is capped (MAX_OPEN_SKILLS, SKILL_TOKEN_BUDGET): what this message matched comes first,
// then hot skills by how recently they were relevant. What stays after the turn is
// `advanceActiveContext`.

// Words that say nothing about what a message is about: a greeting or "how was training today"
// must touch no question.
const STOP_WORDS = new Set(`
a about after again all also am an and any anything are as at be been before being but by can cant
could did didnt do does doesnt doing done dont each even every few for from get gets getting go goes
going gone good got great had has have having he her here him his how i if im in into is it its ive
just know last left let like little lot lots make many maybe me more most much my need new next no
not now of off ok okay on once one only or other our out over please pretty quite really right same
see should since so some something still such sure take than thank thanks that thats the their them
then there these they thing things think this those though through to today tomorrow tonight too try
trying up us very want was way we well were what whats when where which while who why will with would
yeah yes yesterday yet you your youre
hey hi hello morning evening night afternoon cheers sounds cool nice fine back
day days week weeks time times minute minutes hour hours training train trained session sessions
workout workouts work worked working exercise exercises gym bit kind lately recently usual usually
`.trim().split(/\s+/));

function stem(word: string) {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  const suffix = word.length > 5 && word.endsWith('ing') ? 3 : word.length > 4 && word.endsWith('ed') ? 2 : 0;
  if (suffix) {
    const base = word.slice(0, -suffix);
    // "squatting" -> "squatt" -> "squat"
    return /([^aeiou])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/** The words of a text that could say what it is about, lightly stemmed. */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/);
  const kept = new Set<string>();
  for (const word of words) {
    if (word.length < 3 || !/[a-z]/.test(word) || STOP_WORDS.has(word)) continue;
    const base = stem(word);
    if (!STOP_WORDS.has(base)) kept.add(base);
  }
  return kept;
}

function overlaps(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  for (const word of a) if (b.has(word)) return true;
  return false;
}

/**
 * Skills for the situations this message touches: an open question (by plain word overlap with
 * the question and its explanations) brings the skills it was worked on with, or, for a question
 * saved without any, the skills its own words route to; an active commitment brings
 * commitments-and-challenges.
 */
export function situationSkills(message: string, memory: Pick<PersonMemory, 'questions' | 'commitments'>, available: ReadonlySet<string>): OpenSkill[] {
  const said = contentWords(message);
  if (!said.size) return [];
  const found: OpenSkill[] = [];
  const add = (name: string, why: OpenSkill['why'], about: string) => {
    if (available.has(name) && !found.some(skill => skill.name === name)) found.push({ name, why, about });
  };
  for (const question of memory.questions ?? []) {
    const own = [question.question, ...question.explanations.map(item => item.text)].join('. ');
    if (!overlaps(said, contentWords(`${own}. ${question.ruledOut.map(item => item.text).join('. ')}`))) continue;
    const linked = (question.skills ?? []).filter(name => available.has(name));
    for (const name of linked.length ? linked : routeSkills(own, available)) add(name, 'question', question.key);
  }
  for (const commitment of memory.commitments ?? []) {
    if (commitment.status !== 'active') continue;
    if (overlaps(said, contentWords([commitment.title, commitment.finishLine, commitment.dose].join('. ')))) add(SKILL.commitments, 'commitment', commitment.title);
  }
  return found;
}

/**
 * The skills open in this turn's last message, most relevant first. `route: false` (intake) keeps
 * only the hot ones: a paste is not the person talking about a situation.
 */
export function planTurnSkills(args: {
  activeContext: ActiveContext | null | undefined;
  message: string;
  memory: Pick<PersonMemory, 'questions' | 'commitments'>;
  skills: readonly SkillDoc[];
  now: number;
  route: boolean;
}): OpenSkill[] {
  const available = new Set(args.skills.map(skill => skill.name));
  const hot = hotSkillNames(args.activeContext, args.now).filter(name => available.has(name));
  const matched: OpenSkill[] = args.route
    ? [...routeSkills(args.message, available).map(name => ({ name, why: 'routed' as const })), ...situationSkills(args.message, args.memory, available)]
    : [];
  const ordered: OpenSkill[] = [];
  // A hot skill the message matches again moves to the front and stays "hot": it was already open.
  for (const skill of matched) {
    if (!ordered.some(item => item.name === skill.name)) ordered.push(hot.includes(skill.name) ? { name: skill.name, why: 'hot' } : skill);
  }
  for (const name of hot) if (!ordered.some(item => item.name === name)) ordered.push({ name, why: 'hot' });
  const fit = new Set(fitSkills(ordered.map(skill => skill.name), args.skills));
  return ordered.filter(skill => fit.has(skill.name));
}

/**
 * The skills a question worked on this turn should remember, so they come back with it weeks later:
 * what the thinker read, then what was open, at most MAX_QUESTION_SKILLS.
 */
export function skillsUsedThisTurn(readSkills: readonly string[], opened: readonly OpenSkill[]): string[] {
  return [...new Set([...[...readSkills].reverse(), ...opened.map(skill => skill.name)])].slice(0, MAX_QUESTION_SKILLS);
}

/** One trace field: "pain-and-niggles:hot,fuel-and-recovery-basics:routed". */
export function describeOpenSkills(opened: readonly OpenSkill[]) {
  return opened.map(skill => `${skill.name}:${skill.why}`).join(',');
}
