import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod/v4';
import type { PersonMemory, PhotoKind } from '../core/types';
import { DEFAULT_RETRY, invokeResilient, type ModelPair } from '../models/resilience';
import { soulSection } from '../prompts/roles';
import { renderMemory } from '../prompts/context';
import type { OpenQuestion, QuestionDraft } from '../questions';
import type { EngineTracer } from '../tracing/tracer';
import { textOf } from '../agents/thinker';

// Background memory work: reflecting on recent evidence to update Reed's picture of a person,
// and compacting older conversation into a summary.

/** Question changes one reflection may make. */
const MAX_REFLECTION_QUESTIONS = 3;

const reflectionSchema = z.object({
  mentalModel: z.string().describe('The full updated working picture of the person, in first person as Reed, under 300 words'),
  changed: z.boolean().describe('Whether the picture changed meaningfully'),
  journeys: z.array(z.object({
    key: z.string().regex(/^[a-z0-9-]{2,60}$/).describe('The existing key when updating a thread; a new kebab-case key for a new one'),
    title: z.string(),
    status: z.enum(['active', 'background', 'dormant', 'archived']),
    strength: z.number().min(0).max(1),
    confidence: z.number().min(0).max(1),
    summary: z.string(),
  })).max(12),
  notesToSave: z.array(z.object({
    key: z.string(),
    kind: z.enum(['fact', 'preference', 'coaching_style', 'observation', 'commitment', 'health']),
    text: z.string(),
    evidence: z.string(),
    confidence: z.number().min(0).max(1),
  })).max(12),
  notesToRetire: z.array(z.object({ key: z.string(), reason: z.string() })).max(12).describe('Notes that were wrong'),
  notesToMakePast: z.array(z.object({ key: z.string(), reason: z.string() })).max(12).describe('Notes that were true but no longer are: they stay as history'),
  merges: z.array(z.object({ keep: z.string(), drop: z.array(z.string()).min(1), text: z.string() })).max(6).describe('Near-duplicate notes to fold into one, with the combined text'),
  questions: z.array(z.object({
    key: z.string().describe('The existing key, or a new kebab-case one'),
    ask: z.string().nullable().describe('The question, in plain words. Only to open one; null otherwise'),
    about: z.enum(['health', 'training', 'person']),
    explanations: z.array(z.object({
      key: z.string().describe('Short kebab-case, like "ankle-mobility"'),
      text: z.string(),
      confidence: z.enum(['guessing', 'fairly_sure', 'confident']),
      evidence: z.string().nullable().describe('For and against so far'),
      test: z.string().nullable().describe('Cheapest check that would settle it'),
      ruledOut: z.string().nullable().describe('What showed it is wrong, when it is ruled out'),
    })).max(4).describe('New explanations, or the ones that changed'),
    close: z.object({ conclusion: z.string(), held: z.string().nullable().describe('Key of the explanation that held') }).nullable(),
  })).max(MAX_REFLECTION_QUESTIONS).describe('Questions to open or move. Usually empty'),
});

type ReflectionOutput = z.infer<typeof reflectionSchema>;
export type Reflection = Omit<ReflectionOutput, 'questions'> & { questions: QuestionDraft[] };

/**
 * The model answers with null for what it leaves out; a question change simply omits it. An
 * explanation already ruled out stays so: restating one here would bring it back into play.
 */
export function questionDrafts(questions: ReflectionOutput['questions'], open: readonly OpenQuestion[] = []): QuestionDraft[] {
  const ruledOut = new Set(open.flatMap(question => question.ruledOut.map(item => `${question.key}--${item.key}`)));
  const said = <T extends object>(item: T) => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== ''));
  return questions.map(question => ({ ...question, explanations: question.explanations.filter(item => !ruledOut.has(`${question.key}--${item.key}`)) })).map(question => ({
    ...said({ key: question.key, ask: question.ask, about: question.about }) as Pick<QuestionDraft, 'key' | 'ask' | 'about'>,
    ...(question.explanations.length ? { explanations: question.explanations.map(item => said(item) as NonNullable<QuestionDraft['explanations']>[number]) } : {}),
    ...(question.close ? { close: said(question.close) as NonNullable<QuestionDraft['close']> } : {}),
  }));
}

/**
 * Updates the picture of a person from new evidence. Early on the picture moves a lot; once it
 * has many revisions behind it, it should only move when the evidence is clear.
 */
export async function reflect(args: {
  memory: PersonMemory;
  now: number;
  timeZone: string;
  evidence: unknown;
  models: ModelPair;
  tracer: EngineTracer;
}): Promise<Reflection> {
  const settled = args.memory.mentalModelRevisions >= 8;
  const system = [
    soulSection(),
    '# Your part now: reflecting',
    'Between conversations you step back and update what you know about this person from the new evidence below: recent conversations and workouts.',
    settled
      ? 'Your picture of them has many revisions behind it. People don\'t change quickly. Keep it as it is unless the new evidence clearly shows something new or shows you were wrong, and change only that part.'
      : 'You are still getting to know them, so let the picture move with the evidence.',
    'Things change, though: a new injury, a new season, a new job. When the evidence says something stopped being true, update it.',
    'Keep three kinds of knowledge apart: what they told you, what you inferred and how sure you are, and what you are assuming.',
    'Notes: save lasting things that would change how you coach them. Use existing keys to update a note. Keep the notes clean:',
    '- A note that was true and no longer is (an injury that healed, a routine they dropped, a goal that ended) goes to notesToMakePast. It stays as history you can recall later; that matters, an old injury can come back.',
    '- A note that was simply wrong goes to notesToRetire.',
    '- Patterns and observations need the data to keep supporting them. If the last two months of evidence no longer show a pattern, make it past.',
    '- Notes that say the same thing under different keys get merged.',
    '- If two notes contradict each other and you can\'t tell which is right, leave both and note it in your picture, so you can ask them.',
    'Questions: a conversation sometimes leaves something worth working out over days or weeks (an ache that keeps coming back, a lift that stalls, a habit that keeps failing). Open a question for it, with the plausible explanations from different areas and not only the obvious one, what speaks for and against each, and its cheapest test. A test you already gave them belongs to the explanation it tests. For a question you already have, move what the new evidence moved: what they tried and what it showed, what it rules out. Leave alone what they ruled out. Close it when one explanation held or it stopped mattering. Something answered on the spot is not a question.',
    'Learn how they want to be coached from how they respond. Their settings for that are theirs to change; if you think they want something different, say so in your picture rather than writing a coaching_style note that contradicts their settings.',
    'Journeys are the longer threads running through their training (a skill they are chasing, coming back from an injury, a season they are preparing for). Keep the list short, and keep a thread\'s key when you rename it.',
    'Notes they wrote or corrected themselves, and notes from what they told you, stay as they are; you can add your own observations next to them.',
    renderMemory(args.memory),
    args.memory.journeys.length ? `Current thread keys: ${args.memory.journeys.map(journey => `${journey.key} (${journey.title})`).join(', ')}` : '',
  ].filter(Boolean).join('\n\n');

  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const structured = model.withStructuredOutput(reflectionSchema, { name: 'reflection' });
    const reflection = await structured.invoke([
      new SystemMessage(system),
      new HumanMessage(`New evidence since you last reflected:\n${JSON.stringify(args.evidence)}`),
    ], { signal, callbacks: args.tracer.callbacks('reed.memory.reflect') }) as ReflectionOutput;
    return { ...reflection, questions: questionDrafts(reflection.questions, args.memory.questions) };
  }, DEFAULT_RETRY);
}

/**
 * One day of Reed's journal: what happened with this person that day, in his words. It replaces
 * the raw messages once they fall out of the recent window, and lets him say "on Monday...".
 */
export async function writeJournalEntry(args: {
  day: string;
  weekday: string;
  messages: Array<{ role: string; content: string; at: string }>;
  training: string[];
  previousEntry: string | null;
  models: ModelPair;
  tracer: EngineTracer;
}) {
  const system = [
    soulSection(),
    '# Your part now: keeping your journal',
    `Write your journal entry for ${args.weekday} ${args.day} about this person: what you talked about, what they told you, how they seemed, what you recommended or agreed, anything left open, and what they trained that day if it came up.`,
    'Write it for yourself, in the first person, in a few plain sentences (under 120 words). Keep facts and numbers exact. Leave out small talk. Don\'t judge them.',
    args.previousEntry ? `You already wrote this about the day earlier; rewrite it to cover the whole day:\n${args.previousEntry}` : '',
  ].filter(Boolean).join('\n\n');
  const evidence = [
    'The conversation that day:',
    ...args.messages.map(message => `[${message.at}] ${message.role === 'assistant' ? 'You' : 'Them'}: ${message.content}`),
    args.training.length ? `\nTraining logged that day:\n${args.training.map(line => `- ${line}`).join('\n')}` : '',
  ].join('\n');
  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const result = await model.invoke([new SystemMessage(system), new HumanMessage(evidence)], { signal, callbacks: args.tracer.callbacks('reed.memory.journal') });
    const text = textOf(result.content);
    if (!text) throw new Error('Empty journal entry.');
    return text.slice(0, 1_200);
  }, DEFAULT_RETRY);
}

/**
 * Takes something the person asked Reed to forget out of a piece of his own writing (his picture
 * of them, a journal entry). Returns the text unchanged when it isn't mentioned.
 */
export async function scrubForgotten(args: { text: string; forgotten: string; models: ModelPair; tracer: EngineTracer }) {
  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const result = await model.invoke([
      new SystemMessage('You edit a coach\'s private notes about a person. The person asked the coach to forget something. Rewrite the notes with every mention of it removed, including anything that only makes sense because of it. Change nothing else. If it isn\'t mentioned, return the notes exactly as they are. Write only the notes.'),
      new HumanMessage(`What to forget:\n${args.forgotten}\n\nThe notes:\n${args.text}`),
    ], { signal, callbacks: args.tracer.callbacks('reed.memory.forget') });
    const text = textOf(result.content);
    if (!text) throw new Error('Empty rewrite.');
    return text.slice(0, 4_000);
  }, DEFAULT_RETRY);
}

const photoSchema = z.object({
  kind: z.enum(['body', 'food', 'data_screen', 'text', 'exercise', 'injury', 'place_or_equipment', 'other']).describe('body: a progress or physique photo. data_screen: a scale, watch, app or machine display. text: a document, label, note, plan or message. exercise: someone moving or set up for an exercise. injury: a body part they are showing because it hurts or is hurt.'),
  extracted: z.string().describe('Every number, unit, date and line of text visible, copied exactly. Empty if none.'),
  description: z.string().describe('What matters for a coach, in a few sentences. Keep what you see apart from what you guess. No diagnosis.'),
});

type PhotoReading = { kind: PhotoKind; extracted: string; description: string; sensitive: boolean };

const PHOTO_SYSTEM = [
  'You look at a photo someone sent their coach, Reed, and record what it is and what it shows.',
  'Copy any text and numbers exactly, with units and dates. Describe what matters for coaching: the exercise and position, the food, the data, the injury they are showing.',
  'For photos of their body, describe only what a coach needs (posture, the area they point at); never comment on attractiveness, and never guess identity, age or health conditions.',
  'Separate what you can see from what you are guessing. Do not diagnose. Do not invent details.',
].join('\n');

function photoMessages(args: { base64: string; mediaType: string; index: number }, prompt: string) {
  return [
    new SystemMessage(PHOTO_SYSTEM),
    new HumanMessage({ content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: `data:${args.mediaType};base64,${args.base64}` } },
    ] }),
  ];
}

/** Reads a photo into a typed record. Falls back to a plain description if structured output fails. */
export async function describeImage(args: { base64: string; mediaType: string; index: number; models: ModelPair; tracer: EngineTracer; deadlineAt?: number }): Promise<PhotoReading> {
  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const messages = photoMessages(args, `Photo ${args.index + 1}.`);
    try {
      const reading = await model.withStructuredOutput(photoSchema, { name: 'photo' }).invoke(messages, { signal, callbacks: args.tracer.callbacks('reed.vision') }) as z.infer<typeof photoSchema>;
      if (!reading.description?.trim()) throw new Error('Empty photo reading.');
      return { kind: reading.kind, extracted: reading.extracted.trim().slice(0, 1_000), description: reading.description.trim().slice(0, 1_200), sensitive: reading.kind === 'body' || reading.kind === 'injury' };
    } catch (error) {
      if (signal.aborted) throw error;
      const result = await model.invoke(messages, { signal, callbacks: args.tracer.callbacks('reed.vision.plain') });
      const text = textOf(result.content);
      if (!text) throw new Error('Empty image description.');
      return { kind: 'other', extracted: '', description: text.slice(0, 1_200), sensitive: false };
    }
  }, { ...DEFAULT_RETRY, attemptTimeoutMs: 45_000, deadlineAt: args.deadlineAt });
}

/** The one-line form of a reading, for the prompt and for history. */
export function photoLine(reading: Pick<PhotoReading, 'kind' | 'extracted' | 'description'>) {
  return `${reading.kind.replace(/_/g, ' ')}: ${reading.description}${reading.extracted ? ` Shows: ${reading.extracted}` : ''}`;
}

/** Asks the vision model one specific question about a photo, when the first reading isn't enough. */
export async function lookAgain(args: { base64: string; mediaType: string; question: string; models: ModelPair; tracer: EngineTracer; deadlineAt?: number }) {
  return await invokeResilient(args.models, async (model, _spec, signal) => {
    const result = await model.invoke(photoMessages({ ...args, index: 0 }, `The coach asks: ${args.question}\nAnswer only that, plainly. Say if the photo can't answer it.`), { signal, callbacks: args.tracer.callbacks('reed.vision.look_again') });
    const text = textOf(result.content);
    if (!text) throw new Error('Empty answer.');
    return text.slice(0, 1_500);
  }, { ...DEFAULT_RETRY, attemptTimeoutMs: 45_000, deadlineAt: args.deadlineAt });
}
