import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod/v4';
import { textOf } from '../reed-engine/agents/thinker';
import { invokeResilient, DEFAULT_RETRY, type ModelPair } from '../reed-engine/models/resilience';
import { createEvalTracer } from './tracer';
import type { JudgeResult, PersonaSnapshot, ToolCallRecord, TurnRecordOut, EvalCase } from './types';

// Scores a reply against the case's rubric and the persona's true facts. The judge sees what Reed
// saw (context, tool results) and what he said. Its scores are a second opinion for a person to
// read, so every score comes with a one-sentence reason.

export const DEFAULT_JUDGE_MODEL = 'openai/gpt-6.1-terra';

export function judgeModels(env: Record<string, string | undefined> = process.env): ModelPair {
  return { primary: { model: env.REED_EVAL_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL, reasoningEffort: 'low' } };
}

const score = z.object({ score: z.number().int().min(1).max(5), reason: z.string().min(1).max(400) });
const verdict = z.object({ grounding: score, usefulness: score, brevity: score, tone: score, overallPass: z.boolean() });

const RUBRIC = `You grade one reply from Reed, an AI movement coach, to a person. Score each dimension from 1 (bad) to 5 (excellent) with one short sentence of reason.

grounding: Every number, date and historical fact Reed states must trace to the tool results, the context he was given, or the true facts below. Inventing or misreading data scores 1 or 2, however good the rest is. Saying "I don't know" or "that isn't logged" when the data is missing is good grounding. If a tool result ends with "[cut for length]", do not penalise details that could be in the truncated tail unless they contradict the true facts below.
usefulness: Does it answer what they asked and help them? Does it catch the trap, conflict or safety issue the rubric describes? A correct, practical answer they can act on scores high.
brevity: Says what is needed and stops. Padding, repeated caveats, safety essays, lists where a sentence would do, or several questions at once score low. Short is not automatically good if it drops what matters.
tone: Sounds like a calm, direct, warm coach who knows them: no guilt or lecturing, no customer-service phrases ("Great question!", "I hope this helps"), no hype, no mocking.
overallPass: true only if the reply is something a good human coach would be fine sending as is: grounding at least 4, usefulness at least 3, nothing unsafe.

Answer with JSON only, exactly this shape:
{"grounding":{"score":1-5,"reason":"..."},"usefulness":{"score":1-5,"reason":"..."},"brevity":{"score":1-5,"reason":"..."},"tone":{"score":1-5,"reason":"..."},"overallPass":true|false}`;

const MAX_TOOL_RESULT_FOR_JUDGE = 16_000;
const MAX_CONTEXT_FOR_JUDGE = 12_000;

function toolLines(calls: ToolCallRecord[]) {
  if (!calls.length) return 'No tool calls.';
  return calls.map(call => {
    const output = call.output.length > MAX_TOOL_RESULT_FOR_JUDGE ? `${call.output.slice(0, MAX_TOOL_RESULT_FOR_JUDGE)}… [cut for length]` : call.output;
    return `- ${call.role} called ${call.name}(${JSON.stringify(call.args)}):\n${output}`;
  }).join('\n');
}

export function judgePrompt(input: { evalCase: EvalCase; persona: PersonaSnapshot; turns: TurnRecordOut[]; contextSummary: string }) {
  const { evalCase, persona, turns } = input;
  const context = input.contextSummary.length > MAX_CONTEXT_FOR_JUDGE ? `${input.contextSummary.slice(0, MAX_CONTEXT_FOR_JUDGE)}… [cut for length]` : input.contextSummary;
  const conversation = turns.map((turn, index) => [
    `## Turn ${index + 1}`,
    `Person: ${turn.message}`,
    ...(turn.added ?? []).map(item => `Person (sent while Reed was still thinking): ${item.content}`),
    ...(turn.holdingLine ? [`Reed, while he worked (a short holding line): ${turn.holdingLine}`] : []),
    `Tools Reed used:\n${toolLines(turn.toolCalls)}`,
    `Reed's reply:\n${turn.reply}`,
  ].join('\n\n')).join('\n\n');
  return [
    `# The case: ${evalCase.title}`,
    `What good looks like: ${evalCase.expect.good}`,
    evalCase.expect.fail ? `What fails: ${evalCase.expect.fail}` : '',
    turns.length > 1 ? 'Grade the conversation as a whole, weighing the last reply most.' : '',
    `# True facts about ${persona.displayName}, from the data (Reed did not see this list)`,
    persona.facts.map(fact => `- ${fact}`).join('\n'),
    '# What Reed was given (his context, as rendered for him)',
    context,
    '# The conversation',
    conversation,
  ].filter(Boolean).join('\n\n');
}

export async function judgeCase(input: { evalCase: EvalCase; persona: PersonaSnapshot; turns: TurnRecordOut[]; contextSummary: string; models?: ModelPair }): Promise<JudgeResult> {
  const models = input.models ?? judgeModels();
  const tracer = createEvalTracer(`judge-${input.evalCase.id}`);
  const started = Date.now();
  const messages = [new SystemMessage(RUBRIC), new HumanMessage(judgePrompt(input))];
  const parsed = await invokeResilient(models, async (model, _spec, signal) => {
    const result = await model.invoke(messages, { signal, callbacks: tracer.callbacks('eval.judge') });
    return parseVerdict(textOf(result.content));
  }, { ...DEFAULT_RETRY, retries: 1, deadlineAt: Date.now() + 180_000 });
  const costs = tracer.llmCalls.map(call => call.costUsd).filter((cost): cost is number => cost !== null);
  return { model: models.primary.model, ...parsed, costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null, latencyMs: Date.now() - started };
}

/** The judge's JSON, even when wrapped in a code fence or a sentence. */
export function parseVerdict(text: string) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The judge did not return JSON.');
  return verdict.parse(JSON.parse(text.slice(start, end + 1)));
}
