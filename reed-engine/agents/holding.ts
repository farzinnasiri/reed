import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { CoachingAgreement } from '../core/types';
import { createChatModel } from '../models/provider';
import type { ModelPair } from '../models/resilience';
import type { EngineTracer } from '../tracing/tracer';
import { textOf } from './thinker';
import { cleanReply } from './voice';

// The holding line: when a reply runs long, Reed sends one short real message so the person
// knows he is on it ("pulling up your last few squat sessions, give me a sec"). It is written by
// a small fast model from their message and what Reed is really doing (the running tool's label),
// never answers anything, never names work that isn't happening, and is thrown away rather than
// sent late or wrong.

/** How long a reply may run before Reed says he's on it. */
export const HOLDING_LINE_AFTER_MS = 8_000;
const MAX_CHARS = 120;

const SYSTEM = [
  'You are Reed, a movement coach, texting someone who just messaged you.',
  'You need a little longer to answer properly. Write ONE short casual line, under 15 words, that tells them you are on it, in a natural way that fits what they said.',
  'Only say what you are really doing. If you are told what you are doing right now, you may say that in its own terms and add nothing to it. If not, you are still thinking it over: say so without claiming to look at, check or pull up anything.',
  'You are the coach: their training, logs and body are "your", never "my".',
  'Never name work that is not happening (a form or setup check, a video, a plan, a message to come).',
  'Do not answer, guess, advise, ask anything or promise a result. No greeting, no emoji, no quotation marks, no em dashes. Lowercase is fine.',
  'Write only the line.',
].join('\n');

export async function writeHoldingLine(args: {
  message: string;
  activity: string | null;
  language: CoachingAgreement['language'];
  models: ModelPair;
  tracer: EngineTracer;
  signal: AbortSignal;
}): Promise<string | null> {
  const model = createChatModel(args.models.primary);
  const task = [
    `Their message: ${args.message.slice(0, 600)}`,
    args.activity ? `What you're doing right now: ${args.activity.toLowerCase()}` : 'What you\'re doing right now: thinking it over (nothing is being looked up)',
    args.language === 'clean' ? 'Keep it clean.' : '',
  ].filter(Boolean).join('\n');
  const result = await model.invoke([new SystemMessage(SYSTEM), new HumanMessage(task)], { signal: args.signal, callbacks: args.tracer.callbacks('reed.holding') });
  return acceptHoldingLine(textOf(result.content), args.activity);
}

// A line that claims a lookup is honest only while a lookup is running; one that names evidence
// Reed would need from them (a video of their setup) is honest only while he is reading one.
const CLAIMS_LOOKUP = /\b(look(s|ing)?|check(s|ing)?|pull(s|ing)? up|go(es|ing)? (through|over)|review(s|ing)?|dig(s|ging)?|scan(s|ning)?|read(s|ing)?|open(s|ing)?|search(es|ing)?|crunch(es|ing)?|run(s|ning)? the numbers)\b/i;
const NAMES_EVIDENCE = /\b(form|set-?up|technique|video|clip|photo|footage|pictures?)\b/i;
// Reed talking about the training as if it were his own.
const THEIRS_AS_MINE = /\bmy (own |last |recent )?(training|logs?|workouts?|sessions?|lifts?|sets?|numbers|history|week|knees?|legs?|body)\b/i;

/**
 * A holding line we are willing to send, or null. It must not ask, answer at length or wrap, and
 * it must not name work that isn't running: `activity` is the label of the tool that is (or null).
 */
export function acceptHoldingLine(raw: string, activity: string | null): string | null {
  const line = cleanReply(raw).replace(/^["'“]|["'”]$/g, '').trim();
  if (!line || line.includes('\n') || line.includes('?') || line.length > MAX_CHARS) return null;
  if (THEIRS_AS_MINE.test(line)) return null;
  const doing = activity ?? '';
  if (CLAIMS_LOOKUP.test(line) && !CLAIMS_LOOKUP.test(doing)) return null;
  if (NAMES_EVIDENCE.test(line) && !NAMES_EVIDENCE.test(doing)) return null;
  return line;
}
