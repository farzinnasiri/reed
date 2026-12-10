import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { TurnContext } from '../core/types';
import {
  MAX_QUESTION_CHANGES_PER_TURN,
  reviseQuestion,
  stateOfOpenQuestion,
  type ExplanationChange,
  type QuestionDraft,
  type QuestionState,
} from '../questions';
import type { TurnRecord } from './presentation';

// track_question: the line of thought that lasts. Each call is one change to one question,
// checked against where the question stands (including earlier calls this turn) and saved in
// order with the reply, so a turn that fails leaves the questions as they were.

// Lengths and key shapes are checked (and clipped) by reviseQuestion, not spelled out here: the
// schema goes into every thinker call.
const explanationSchema = z.object({
  key: z.string(),
  text: z.string().optional(),
  confidence: z.enum(['guessing', 'fairly_sure', 'confident']).optional(),
  evidence: z.string().optional().describe('For and against so far'),
  test: z.string().optional().describe('Cheapest check that would settle it'),
  ruledOut: z.string().optional().describe('Why it is ruled out'),
});

/** The change without the fields the model left out. */
function definedOnly(item: z.infer<typeof explanationSchema>): ExplanationChange {
  return Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as ExplanationChange;
}

const localDay = (now: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(now));

export function questionTool(record: TurnRecord, context: Pick<TurnContext, 'now' | 'person' | 'memory'>) {
  // Where each question stands, as the thinker's calls move it.
  const states = new Map<string, QuestionState>((context.memory.questions ?? []).map(question => [question.key, stateOfOpenQuestion(question)]));
  const today = localDay(context.now, context.person.timeZone);

  return tool(input => {
    const saved = record.effects.questions ?? [];
    if (saved.length >= MAX_QUESTION_CHANGES_PER_TURN) return `Not saved: at most ${MAX_QUESTION_CHANGES_PER_TURN} question changes per turn.`;
    const openOthers = [...states.values()].filter(state => state.status === 'open' && state.key !== input.key).length;
    const draft: QuestionDraft = {
      key: input.key,
      ...(input.ask ? { ask: input.ask } : {}),
      ...(input.about ? { about: input.about } : {}),
      ...(input.explanations?.length ? { explanations: input.explanations.map(definedOnly) } : {}),
      ...(input.close ? { close: { conclusion: input.close.conclusion, ...(input.close.held ? { held: input.close.held } : {}) } } : {}),
    };
    const result = reviseQuestion(states.get(input.key) ?? null, draft, { openOthers, today });
    if (!result.ok) return `Nothing saved. ${result.problems.join(' ')}`;
    states.set(input.key, result.state);
    record.effects.questions = [...saved, draft];
    const live = result.state.explanations.filter(item => item.status === 'live').length;
    return result.state.status === 'closed'
      ? `"${input.key}" will close with your reply${input.close?.held ? `; "${input.close.held}" becomes a note` : ''}.`
      : `"${input.key}" will be saved with your reply: ${live} explanation${live === 1 ? '' : 's'} in play.`;
  }, {
    name: 'track_question',
    description: `A question you work out over days or weeks ("why does the left knee hurt in deep squats"). Give the plausible explanations, not only the obvious one, each with its cheapest test. Rule one out with what showed it. Close when one held (it becomes a note) or it stopped mattering.`,
    schema: z.object({
      key: z.string().describe('Stable, like "left-knee-squat"'),
      ask: z.string().optional().describe('The question; opens or reopens it'),
      about: z.enum(['health', 'training', 'person']).optional(),
      explanations: z.array(explanationSchema).optional().describe('New, or changes by key'),
      close: z.object({ conclusion: z.string(), held: z.string().optional().describe('Explanation that held') }).optional(),
    }),
  });
}
