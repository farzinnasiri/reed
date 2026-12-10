// A free pre-route: when the person's words plainly call for one of Reed's skills, the turn opens
// it up front so the thinker doesn't spend a whole round on read_skill (in the 2026-12-07
// sentinel, five of seven turns began with a round that only read skills). Patterns are narrow on
// purpose: a wrong skill costs its tokens on every round of the turn, a missed one costs only the
// round the thinker would have spent anyway.
//
// It is a hint, not the frame. A routed skill is open for this turn only and stays only if the
// thinker reads it or the router matches it again while the conversation is hot
// (reed-engine/skill-lifecycle.ts). At most two open for one message, when it plainly needs both
// (pain plus a stiff ankle).

/** Skill names the routes point at. A rename is one line here. */
export const SKILL = {
  pain: 'pain-and-niggles',
  soreness: 'load-and-recovery',
  workingOutWhy: 'working-out-why',
  backOnTrack: 'getting-back-on-track',
  habits: 'building-habits',
  fuel: 'fuel-and-recovery-basics',
  mobility: 'mobility-and-movement-chain',
  commitments: 'commitments-and-challenges',
} as const;

const JOINT = String.raw`(?:knees?|ankles?|hips?|shoulders?|elbows?|wrists?|neck|(?:lower|upper|my) back|achilles|tendons?|it band|shins?|heel|foot|feet|fingers?|toes?|groin|ribs?)`;

type Route = { skill: string; pattern: RegExp };

/** In priority order: the first match is the skill the message is mostly about. */
export const ROUTES: readonly Route[] = [
  // Safety first: real pain beats every other topic. Plain soreness after training is not pain.
  { skill: SKILL.pain, pattern: /\b(pain|painful|hurts?|hurting|aches?|aching|niggle|injur(?:y|ed|ies)|tweak(?:ed)?|strain(?:ed)?|twinge|swollen|swelling|clicks?|clicking|numb(?:ness)?|tingl\w*|sprain(?:ed)?)\b/i },
  { skill: SKILL.pain, pattern: new RegExp(String.raw`\b(?:sore|aches?|aching|achy)\b[^.?!]{0,30}\b${JOINT}\b|\b${JOINT}\b[^.?!]{0,30}\b(?:sore|aches?|aching|achy|soreness)\b`, 'i') },
  // Sore after a hard session: recovery, not injury.
  { skill: SKILL.soreness, pattern: /\b(sore(?! throat)|soreness|doms|achy|stiff after|wrecked|destroyed|beat up)\b/i },
  // A why with no obvious answer: a stall, pain that keeps coming back, fatigue with no clear cause.
  { skill: SKILL.workingOutWhy, pattern: /\b(stuck|plateau(?:ed|ing)?|stall(?:ed|ing)?|not (?:improving|progressing|getting (?:better|stronger|faster))|why can'?t i|keeps? (?:hurting|coming back|flaring)|still (?:hurts|hurting|aches|aching|sore)|no better|every time i|again and again|(?:always|constantly|still|keep (?:feeling|getting)|been) (?:so )?(?:tired|exhausted|drained|wiped|flat|sluggish)|no energy|low energy|gone to (?:crap|shit)|getting weaker|feels? off|something(?:'s| is) off|fatigued?|run ?down|gassed|feel(?:ing)? flat|why am i (?:so )?(?:tired|weak|slow))\b/i },
  { skill: SKILL.backOnTrack, pattern: /\b(fell off|been away|been slacking|back after|haven'?t (?:trained|been training|worked out)|can'?t be bothered|lost (?:my )?(?:motivation|streak)|off the wagon|missed (?:a|the|my|two|three|\d+) (?:sessions?|workouts?|weeks?|days?))\b/i },
  { skill: SKILL.habits, pattern: /\b(keep (?:skipping|missing|forgetting|meaning to)|never (?:manage|get round|get around) to|can'?t (?:seem to )?stick (?:to|with)|stick to (?:it|a routine|my routine|the plan)|(?:build|no|keep) (?:a |my )?routine|habits?|forget(?:ting)? to|(?:be|stay|more) consistent|consistency)\b/i },
  { skill: SKILL.fuel, pattern: /\b(eat(?:ing)?|diet(?:ing)?|on a cut|cutting (?:weight|calories)|calorie(?:s| deficit)?|deficit|protein|iron|ferritin|b12|vitamin d|macros?|nutrition|fasting|carbs?|hydrat\w*|mak(?:e|ing) weight|vegan|vegetarian|creatine|caffeine|pre-?workout|energy crash(?:es)?|crash(?:ing)? (?:in|by) the afternoon|supplements?)\b/i },
  { skill: SKILL.mobility, pattern: /\b(stiff(?:ness)?|tightness|tight (?:hips?|hip flexors|hamstrings?|calves|ankles?|shoulders?|lower back|chest|lats?|t-?spine)|feel(?:s|ing)? tight|mobility|flexib\w*|stretch(?:es|ing)?|heels? (?:come|lift|want|pop)\w*|butt wink|banana|range of motion|limited range|full range|can'?t (?:reach|get (?:deep|low|down)|touch my toes)|ankle (?:range|dorsiflexion))\b/i },
  { skill: SKILL.commitments, pattern: /\b(challenge me|a challenge|commit(?:ment)? to|hold me (?:to|accountable)|keep me accountable)\b/i },
  { skill: 'sport-board-sports', pattern: /\b(snowboard\w*|wakeboard\w*|skiing|ski trip|surf(?:ing)?|skateboard\w*)\b/i },
  { skill: 'sport-climbing', pattern: /\b(climb(?:ing)?|boulder(?:ing)?)\b/i },
  { skill: 'sport-martial-arts', pattern: /\b(bjj|jiu[- ]?jitsu|judo|muay thai|boxing|karate|mma|kickboxing)\b/i },
  { skill: 'sport-running', pattern: /\b(5k|10k|half marathon|marathon|running)\b/i },
  { skill: 'sport-swimming-and-gymnastics', pattern: /\b(handstand|muscle[- ]?up|front lever|back lever|planche|calisthenics|swim(?:ming)?)\b/i },
  { skill: 'sport-mountaineering', pattern: /\b(trek(?:king)?|mountaineering|kilimanjaro|hike|hiking)\b/i },
];

/** At most this many routed skills for one message. */
export const MAX_ROUTED_SKILLS = 2;

/**
 * The skills their message plainly calls for, most important first, at most two. Skills already
 * open are left out (they answer the topic already) but still count toward the two, so an open
 * skill and a routed one never become three for the same words.
 */
export function routeSkills(message: string, available: ReadonlySet<string>, alreadyOpen: ReadonlySet<string> = new Set()): string[] {
  const matched: string[] = [];
  for (const route of ROUTES) {
    if (matched.length === MAX_ROUTED_SKILLS) break;
    if (!available.has(route.skill) || matched.includes(route.skill) || !route.pattern.test(message)) continue;
    // Pain outranks soreness: "sore knee" is pain, never pain plus recovery.
    if (route.skill === SKILL.soreness && matched.includes(SKILL.pain)) continue;
    matched.push(route.skill);
  }
  return matched.filter(skill => !alreadyOpen.has(skill));
}
