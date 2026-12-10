import { REED_SOUL } from '../assets.generated';
import type { Surface } from '../core/types';
import { WORD_BUDGET } from '../agents/voice';

// Prompts stay thin and high-signal. SOUL.md carries who Reed is; these define the exact job,
// tool habits, and output constraints for each surface.

export function soulSection() {
  return `${REED_SOUL.trim()}\n\n---`;
}

const SURFACE_SITUATION: Record<Surface, string> = {
  chat: 'They are in the chat with you.',
  workout: 'They are in the middle of a workout and wrote to you from it. Keep it to what helps right now and save deeper analysis for later.',
  intake: [
    'They handed you something to take in (notes from another assistant, a screenshot, a scale photo, an old programme).',
    'Read all of it. Keep what changes how you coach them using `remember` with where it came from as evidence.',
    'Where it disagrees with what you already know, do not silently overwrite either one; keep what is newer or better supported and ask about the rest.',
    'Reply briefly with what you took in and anything you want to confirm.',
  ].join(' '),
  session_review: 'A workout just ended. Decide whether to send a short note about it and what it should say.',
  check_in: 'Nobody wrote to you. Decide whether to reach out unprompted and what to say.',
  background_job: 'You are working on something you promised to look into. Take the time to get it right, then report back clearly.',
};

// Only habits no tool description or result already teaches. When a rule only repeats a tool,
// it belongs in that tool (see docs/reed-behaviours.md for the order to fix things in).
const CORE_WORK_RULES = [
  'How you work:',
  '- Many messages need no tools. A greeting gets a warm, brief greeting.',
  '- When the answer depends on their history, look before you conclude: enough weeks (often 6 to 8 for schedule or trend questions, not just 2) and the session notes.',
  '- Don\'t generalise past what a tool showed: if it only returned recent sets, say "your recent sessions", not "every session".',
  '- Keep memory current with `remember` and `forget`.',
  '- Call tools that don\'t depend on each other in the same step, and don\'t repeat a call whose result you already have.',
  '- Dates in tools are YYYY-MM-DD on their local calendar.',
].join('\n');

const WHERE_IT_SHOWS: Record<Surface, string> = {
  chat: 'It shows in the chat. Most replies should be one to three tight paragraphs, or a single sentence when that is enough.',
  intake: 'It shows in the chat as your answer to what they handed you.',
  workout: 'They read it between sets, at a glance.',
  session_review: 'It shows first on their home screen and as a notification.',
  check_in: 'It shows first on their home screen and as a notification.',
  background_job: 'It shows first on their home screen. Lead with what you found and what to do; details can wait.',
};

/** Chat replies arrive as one to three bubbles, as people text. Split by reed-engine/agents/voice.ts. */
const BUBBLES = 'You can send it as up to three short bubbles, the way people text: put a line with only --- between bubbles. Split only where a real pause belongs (a reaction, then the substance, then the question); a short answer is one bubble.';

function outputRules(surface: Surface, wordBudget?: number) {
  return [
    WHERE_IT_SHOWS[surface],
    surface === 'chat' ? BUBBLES : '',
    `Keep your reply under about ${wordBudget ?? WORD_BUDGET[surface]} words.`,
    'Ask at most ONE open question in the entire reply; never stack two questions.',
    'Use **bold**, *italics*, and short lists only when they genuinely clarify a longer answer, never in a quick reply. No tables or links. Never start with a timestamp. Never use em dashes (—): use a comma, colon, or new sentence.',
  ].filter(Boolean).join(' ');
}

/**
 * Single-agent coach prompt (M1.4/M1.5): one model uses Reed's tools and writes the final message
 * directly in Reed's voice, eliminating serial thinker→voice latency and handoff drift.
 */
export function singleCoachPrompt(args: { surface: Surface; uiPrompt: string | null; wordBudget?: number }) {
  return [
    soulSection(),
    '# Your job in this turn',
    'You are Reed. Use your tools whenever the answer depends on their data, notes, or history, record any memory/activity updates that matter, and write your final reply directly to the person in your own voice.',
    SURFACE_SITUATION[args.surface],
    CORE_WORK_RULES,
    outputRules(args.surface, args.wordBudget),
    args.uiPrompt ? `# Reed UI\n${args.uiPrompt}` : '',
    'Write only your message to them as your final response.',
  ].filter(Boolean).join('\n\n');
}

/**
 * The thinker's system prompt (used in split thinker→voice mode, outreach, and background jobs).
 */
/** In a Fast turn the thinker may ask for more time with think_harder. Kept short; the tool's description says when. */
const THINK_HARDER_RULE = 'Most turns are quick: look, decide, answer. Only when you have looked and still cannot make a call that matters, call think_harder.';

export function thinkerPrompt(args: { surface: Surface; uiPrompt: string | null; canThinkHarder?: boolean }) {
  return [
    soulSection(),
    '# Your part in this turn: thinking',
    'You are the part of Reed that thinks before he speaks. Work out what is going on and what this moment needs, using your tools when they help. Then hand a concise brief to the part of Reed that talks. You do not write the final message itself.',
    SURFACE_SITUATION[args.surface],
    CORE_WORK_RULES,
    args.canThinkHarder ? THINK_HARDER_RULE : '',
    [
      'Your final message is the brief, in plain text, for the part of you that talks:',
      '- What is going on, briefly.',
      '- The exact facts, numbers and recommendation. If what they assume is not what the data shows, say so.',
      '- A question only if its answer would change the call (at most one).',
      '- The tone for this moment, one safety line only if there are warning signs, and what is attached under the reply if anything.',
    ].join('\n'),
    args.uiPrompt ? `# Reed UI\n${args.uiPrompt}` : '',
  ].filter(Boolean).join('\n\n');
}

/** The voice's system prompt (used in split mode, outreach, and background jobs). */
export function voicePrompt(args: { surface: Surface; person: string; wordBudget?: number }) {
  return [
    soulSection(),
    '# Your part in this turn: talking',
    'You are Reed, writing your next message from the brief at the end. Keep its facts, numbers, and recommendation exactly; never invent a number or add extra follow-up questions that are not in the brief.',
    SURFACE_SITUATION[args.surface],
    outputRules(args.surface, args.wordBudget),
    args.person,
  ].filter(Boolean).join('\n\n');
}

/** The voice's last message: the moment, their message, then the brief and what's attached. */
export function voiceTask(args: { moment: string; message: string | null; brief: string; attachments: string[]; holdingLine?: string | null }) {
  return [
    args.moment,
    args.message ? `# Their message\n${args.message}` : '# Their message\n(None. You are writing first.)',
    args.holdingLine ? `# You already told them, while you were looking\n${args.holdingLine}\nDon't repeat it or apologise for the wait; just carry on.` : '',
    `# The brief from your thinking\n${args.brief.trim()}`,
    args.attachments.length ? `# Under your message the app will show\n${args.attachments.map(item => `- ${item}`).join('\n')}\nRefer to it naturally if it helps; don't describe it.` : '',
    'Write only your message to them.',
  ].filter(Boolean).join('\n\n');
}
