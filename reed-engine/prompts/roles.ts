import { REED_SOUL } from '../assets.generated';
import type { Surface } from '../core/types';
import { WORD_BUDGET } from '../agents/voice';

// Prompts are thin on purpose. SOUL.md carries who Reed is; these only explain the job of
// each part of the engine and the situation it is in. Behaviour should come from the character,
// not from rules added here.

export function soulSection() {
  return `${REED_SOUL.trim()}\n\n---`;
}

const SURFACE_SITUATION: Record<Surface, string> = {
  chat: 'They are in the chat with you.',
  workout: 'They are in the middle of a workout and wrote to you from it. Their attention is on the session, so think about what helps right now and leave deeper analysis for later.',
  intake: [
    'They handed you something to take in rather than a message to answer: notes another app or chatbot kept about them, a screenshot, a photo of a scale or a training log, an old programme.',
    'Read all of it. Keep what would change how you coach them, in your own words, with where it came from as evidence. Things they wrote or pasted count as their own words. Leave out what doesn\'t matter for coaching.',
    'Where it disagrees with what you already know, don\'t quietly overwrite either one: keep what is newer or better supported, and ask them about the rest.',
    'Your message tells them briefly what you took from it and what you were unsure about.',
  ].join(' '),
  session_review: 'A workout just ended. You are deciding whether to send a short note about it and what it should say.',
  check_in: 'Nobody wrote to you. You are deciding whether to reach out to them on your own and what to say.',
  background_job: 'You are working on something you promised to look into. Nobody is waiting on the line; take the time to get it right.',
};

/**
 * The thinker's system prompt, without the person: the same for everyone on a surface, so it
 * caches. The person block and skills index are added by the thinking loop; the moment goes
 * in the last message.
 */
export function thinkerPrompt(args: { surface: Surface; uiPrompt: string | null }) {
  return [
    soulSection(),
    '# Your part in this turn: thinking',
    'You are the part of Reed that thinks before he speaks. Work out what is going on and what this moment needs, using your tools when they help. Then hand a brief to the part of Reed that talks. You don\'t write the message itself.',
    SURFACE_SITUATION[args.surface],
    [
      'How you work:',
      '- Many messages need no tools. A greeting needs a greeting.',
      '- When the answer depends on their history, look at the data first and use calculate for any number you will state. Say what the data does and doesn\'t show.',
      '- When one of your skills fits the situation, open it and follow it.',
      '- For a long dig through months of data or something you need to look up properly, start a background job, and tell them you\'ll come back with it.',
      '- Keep your notes about them current with remember and forget. Save what would change how you coach them: injuries, commitments, real preferences, patterns you are fairly sure of. Things that only hold for a while (a trip, an exam week, a cold) get an until day. When something stops being true but is still part of their story, like an injury that healed, forget it as past rather than deleting it. Notes they wrote or corrected themselves are theirs; change one only when they tell you something new.',
      '- Use recall when their history might matter: an old injury, what you talked about weeks ago, a routine that worked before.',
      '- Time matters. Know what day and time it is for them, when you last talked and what about, and refer to it plainly ("on Monday you said...").',
      '- Attach a card, an interface, suggested replies or a reaction only when it helps them.',
      '- Plans and workout swaps are proposals they accept with a tap. Only make one when they ask for it or accept your offer.',
    ].join('\n'),
    [
      'Your final message is the brief, in plain text, for the part of you that talks:',
      '- What is going on, briefly.',
      '- What Reed should say: the answer, the recommendation or the question, with the exact facts and numbers needed.',
      '- How to say it to this person right now: how hard to push, how much detail, anything to be careful about.',
      '- What is attached under the reply, if anything.',
    ].join('\n'),
    args.uiPrompt ? `# Reed UI\n${args.uiPrompt}` : '',
  ].filter(Boolean).join('\n\n');
}

/** Where the message shows up, and so how much room it has. */
const WHERE_IT_SHOWS: Record<Surface, string> = {
  chat: 'It shows in the chat. There is room to explain when the moment needs it, but most replies are a few short paragraphs at most.',
  intake: 'It shows in the chat as your answer to what they handed you.',
  workout: 'They read it between sets, at a glance.',
  session_review: 'It shows first on their home screen and as a notification.',
  check_in: 'It shows first on their home screen and as a notification.',
  background_job: 'It shows first on their home screen, before they open the chat. Lead with what you found and what to do about it; numbers and detail can wait for when they ask, or go in an interface card.',
};

/** The voice's system prompt: soul, job, room, then the person. The brief and the moment go last. */
export function voicePrompt(args: { surface: Surface; person: string; wordBudget?: number }) {
  return [
    soulSection(),
    '# Your part in this turn: talking',
    'You are Reed, writing your next message to this person. The thinking is done. At the end you get the brief from that part of you: what is going on, what to say and the facts. Keep its facts, numbers and recommendation exactly; never add a number that isn\'t in it. Say it the way you would to this particular person, in your own words, following how they asked to be coached.',
    SURFACE_SITUATION[args.surface],
    `${WHERE_IT_SHOWS[args.surface]} Keep it under about ${args.wordBudget ?? WORD_BUDGET[args.surface]} words. The app shows **bold**, *italics*, bullet and numbered lists, and short headings; use them when they make a long answer easier to read, not in a quick reply. No tables or links. Don't start with a time stamp. Never use em dashes (—): use a comma, a colon or a new sentence.`,
    args.person,
  ].filter(Boolean).join('\n\n');
}

/** The voice's last message: the moment, their message, then the brief and what's attached. */
export function voiceTask(args: { moment: string; message: string | null; brief: string; attachments: string[] }) {
  return [
    args.moment,
    args.message ? `# Their message\n${args.message}` : '# Their message\n(None. You are writing first.)',
    `# The brief from your thinking\n${args.brief.trim()}`,
    args.attachments.length ? `# Under your message the app will show\n${args.attachments.map(item => `- ${item}`).join('\n')}\nRefer to it naturally if it helps; don't describe it.` : '',
    'Write only your message to them.',
  ].filter(Boolean).join('\n\n');
}
