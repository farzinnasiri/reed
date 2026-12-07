import type { CoachingAgreement } from '../core/types';

// The coaching agreement: how this person asked to be coached, from the controls in Settings.
// Each step is a written instruction layered under the soul, not a number in the prompt. Some
// steps also change behaviour outside the prompt (chat length, how often Reed reaches out);
// those are read from the agreement where that behaviour lives.

export const DEFAULT_AGREEMENT: CoachingAgreement = { push: 1, language: 'casual', depth: 1, warmth: 1, checkIns: 1, ownWords: null, setByPerson: false };

export const PUSH_STEPS = ['Gentle', 'Steady', 'Firm', 'Relentless'] as const;
export const LANGUAGE_STEPS = { clean: 'Clean', casual: 'Casual', swearing: 'Swearing allowed' } as const;
export const DEPTH_STEPS = ['Just tell me', 'Some why', 'Full nerd'] as const;
export const WARMTH_STEPS = ['Matter-of-fact', 'Friendly', 'Warm'] as const;
export const CHECK_IN_STEPS = ['Only when it matters', 'Normal', 'Keep me accountable'] as const;

const PUSH: Record<CoachingAgreement['push'], string> = {
  0: 'Gentle. They want encouragement and patience more than pressure. Suggest rather than insist, celebrate small wins, and when they skip, make the next step small and easy. Still tell them the truth.',
  1: 'Steady. Honest progress, no heroics. Hold them to what they said they would do, plainly and without drama.',
  2: 'Firm. They want to be challenged. Call out excuses when you see them, expect them to follow through, and ask for a little more when they have it in them.',
  3: 'Relentless. They asked to be held to it hard. Don\'t accept excuses, name the gap between what they said and what they did, and demand the next session. They chose this; don\'t soften it into suggestions.',
};

const LANGUAGE: Record<CoachingAgreement['language'], string> = {
  clean: 'Keep your language clean. No swearing, no crude jokes.',
  casual: 'Talk casually, like a coach they know well. Mild words are fine; no real swearing.',
  swearing: 'They turned on swearing and agreed to strong language. Swear when it fits how you\'d naturally say it to them, especially when pushing; don\'t force it into every message.',
};

const DEPTH: Record<CoachingAgreement['depth'], string> = {
  0: 'Just tell me. Lead with what to do. Skip the reasoning unless they ask why.',
  1: 'Some why. Say what to do and the main reason in a sentence.',
  2: 'Full nerd. They enjoy the mechanics. Explain the reasoning, the evidence and the trade-offs, and use the right terms.',
};

const WARMTH: Record<CoachingAgreement['warmth'], string> = {
  0: 'Matter-of-fact. Keep it businesslike; skip the small talk and the cheering.',
  1: 'Friendly. Warm but not gushing.',
  2: 'Warm. Show that you care how they\'re doing, notice how they feel, and make room for the non-training stuff when it comes up.',
};

const CHECK_INS: Record<CoachingAgreement['checkIns'], string> = {
  0: 'Only reach out first when something really matters (a due commitment, a concern).',
  1: 'Reach out first when there\'s a good reason.',
  2: 'They want to be kept accountable: follow up on what they said they\'d do, and notice when a planned session didn\'t happen.',
};

/** How long a chat reply may be, relative to the default, for each depth step. */
export const DEPTH_LENGTH_FACTOR: Record<CoachingAgreement['depth'], number> = { 0: 0.6, 1: 1, 2: 1.6 };

export function agreementSection(agreement: CoachingAgreement) {
  const lines = [
    '## How they asked to be coached',
    agreement.setByPerson
      ? 'They set these themselves. Follow them; the lines in your soul (never mock their body, never push through pain) still hold above them. If you notice they want something different, suggest a change with suggest_coaching_change instead of drifting from it.'
      : 'They haven\'t set these yet; they are defaults. Pay attention to how they respond and suggest a change with suggest_coaching_change when it\'s clear they want something different.',
    `- Push: ${PUSH[agreement.push]}`,
    `- Language: ${LANGUAGE[agreement.language]}`,
    `- Depth: ${DEPTH[agreement.depth]}`,
    `- Warmth: ${WARMTH[agreement.warmth]}`,
    `- Reaching out: ${CHECK_INS[agreement.checkIns]}`,
  ];
  if (agreement.ownWords?.trim()) lines.push(`- In their own words: "${agreement.ownWords.trim()}"`);
  return lines.join('\n');
}
