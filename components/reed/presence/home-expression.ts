import type { MascotExpression } from '../mascot/mascot-engine';
import type { ReedMessage } from '../reed.types';
import type { ReedPresenceState } from './presence-state';

export type HomeMoment = { today: boolean; checkIn?: boolean; note: ReedMessage | null; reading: boolean };

/** A settled face belongs to the words being read. Only use Reed's side of the
 * exchange, including his reaction on the user's row, never the reader's emoji. */
export function deliveryFace(message: ReedMessage, reaction?: ReedMessage['reaction']): MascotExpression {
  const words = (message.replyText ?? message.text).replace(/\b(?:no pain|pain[- ]free|doesn['’]t hurt|no longer hurts)\b/gi, '');
  if (reaction === '😢' || reaction === '😞' ||
      /\b(?:hurts?|pain(?:ful)?|injur(?:y|ed)|ashamed|grief|sorry to hear|sounds (?:really )?(?:hard|tough)|that['’]s (?:hard|tough))\b/i.test(words)) return 'concerned';
  if (reaction === '👏' || reaction === '🔥' || reaction === '😊' || reaction === '😂' ||
      /\b(?:well done|nicely done|congratulations|proud of you|you nailed it|you did it)\b/i.test(words)) return 'happy';
  if (reaction === '💪' || reaction === '👍' || message.relatedSession) return 'encouraging';
  if (reaction === '🤔' || words.trimEnd().endsWith('?')) return 'curious';
  return 'listening';
}

export function homeExpression(state: ReedPresenceState, home: HomeMoment, messages: ReedMessage[], looking: boolean): MascotExpression {
  if (state === 'following' || (state === 'thinking' && looking)) return 'focused';
  if (state === 'celebrating') return 'happy';
  if (state !== 'resting' && state !== 'speaking' && state !== 'waitingOnYou') return 'listening';
  if (home.today) return home.note ? deliveryFace(home.note) : home.checkIn ? 'curious' : 'listening';
  const last = messages.at(-1);
  if (home.reading || last?.role !== 'assistant' || last.status !== 'sent' || last.isAgentThinkingMessage) return 'listening';
  // An older turn's reaction must not spill into an unrelated answer.
  const previous = messages.at(-2);
  const user = !last.isCoachNote && !last.isShared && previous?.role === 'user' && previous.chapterId === last.chapterId
    ? previous : undefined;
  return deliveryFace(last, user?.reaction);
}
