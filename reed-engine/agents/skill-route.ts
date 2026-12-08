// A free pre-route: when the person's words plainly call for one of Reed's skills, the turn opens
// it up front so the thinker doesn't spend a whole round on read_skill (in the 2026-12-07
// sentinel, five of seven turns began with a round that only read skills). Patterns are narrow on
// purpose: a wrong skill costs its tokens on every round of the turn, a missed one costs only the
// round the thinker would have spent anyway. One skill at most; it is open for this turn only,
// and carried forward only if the thinker reads it.

const ROUTES: Array<{ skill: string; pattern: RegExp }> = [
  // Safety first: pain beats every other topic.
  { skill: 'pain-and-niggles', pattern: /\b(pain|painful|hurts?|hurting|sore|soreness|niggle|injur(?:y|ed|ies)|tweak(?:ed)?|strain(?:ed)?|aches?|aching|twinge)\b/i },
  { skill: 'getting-back-on-track', pattern: /\b(fell off|been away|been slacking|back after|haven'?t (?:trained|been training|worked out)|can'?t be bothered|lost (?:my )?(?:motivation|streak)|off the wagon|missed (?:a|the|my|two|three|\d+) (?:sessions?|workouts?|weeks?|days?))\b/i },
  { skill: 'finding-the-bottleneck', pattern: /\b(stuck|plateau(?:ed|ing)?|stall(?:ed|ing)?|not (?:improving|progressing)|why can'?t i)\b/i },
  { skill: 'commitments-and-challenges', pattern: /\b(challenge me|a challenge|commit(?:ment)? to|hold me (?:to|accountable)|keep me accountable)\b/i },
  { skill: 'sport-board-sports', pattern: /\b(snowboard\w*|wakeboard\w*|skiing|ski trip|surf(?:ing)?|skateboard\w*)\b/i },
  { skill: 'sport-climbing', pattern: /\b(climb(?:ing)?|boulder(?:ing)?)\b/i },
  { skill: 'sport-martial-arts', pattern: /\b(bjj|jiu[- ]?jitsu|judo|muay thai|boxing|karate|mma|kickboxing)\b/i },
  { skill: 'sport-running', pattern: /\b(5k|10k|half marathon|marathon|running)\b/i },
  { skill: 'sport-swimming-and-gymnastics', pattern: /\b(handstand|muscle[- ]?up|front lever|back lever|planche|calisthenics|swim(?:ming)?)\b/i },
  { skill: 'sport-mountaineering', pattern: /\b(trek(?:king)?|mountaineering|kilimanjaro|hike|hiking)\b/i },
];

/** The one skill their message plainly calls for, if any, that isn't already open. */
export function routeSkill(message: string, available: ReadonlySet<string>, alreadyOpen: ReadonlySet<string> = new Set()): string | null {
  for (const route of ROUTES) {
    if (!available.has(route.skill) || !route.pattern.test(message)) continue;
    // An open skill answers the topic; don't add a second one for the same words.
    return alreadyOpen.has(route.skill) ? null : route.skill;
  }
  return null;
}
