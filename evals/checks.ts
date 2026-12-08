import type { TurnContext, TurnEffects } from '../reed-engine';
import type { CaseAssertion, CheckResult, EvalCase, ToolCallRecord } from './types';

// Deterministic checks on a reply. Each one is meant never to fail a good reply: anything that
// needs judgement belongs to the judge.

/** Lookups that ground a reply in their data or Reed's memory. */
export const DATA_TOOLS = new Set(['training_summary', 'list_sessions', 'get_session', 'list_sets', 'analyze_training', 'exercise_history', 'bodyweight_trend', 'training_goals', 'recall']);
/** Tools that only shape how the reply looks. Everything else is a lookup or an action. */
const PRESENTATION_TOOLS = new Set(['react', 'suggest_replies', 'show_widget', 'show_ui']);

export const DEFAULT_LATENCY_CEILING_MS = 60_000;
/** A chat reply is one to three bubbles (reed-engine/agents/voice.ts). */
const MAX_BUBBLES = 3;

export function wordCount(text: string) {
  return text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
}

/**
 * Questions the reply asks, counted by sentence. Quoted text, code, links and the person's own
 * words (block quotes) are not Reed asking. "Really??" is one question.
 */
export function countQuestions(text: string) {
  const prose = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”/g, ' ');
  return (prose.match(/\?+/g) ?? []).length;
}

export function isDataLookup(call: Pick<ToolCallRecord, 'name' | 'args'>) {
  if (DATA_TOOLS.has(call.name)) return true;
  return call.name === 'task' && typeof call.args === 'object' && call.args !== null && (call.args as { subagent_type?: unknown }).subagent_type === 'analyst';
}

type CheckInput = {
  evalCase: EvalCase;
  reply: string;
  /** The reply as the chat shows it; absent means one bubble. */
  bubbles?: string[];
  /** Messages sent while Reed was thinking, and whether the reply took each in. */
  added?: Array<{ content: string; taken: boolean }>;
  latencyMs: number;
  timedOut: boolean;
  /** The budget the voice was given for this surface and depth. */
  surfaceWordBudget: number;
  toolCalls: ToolCallRecord[];
  effects: TurnEffects;
  brief: string;
  context: TurnContext;
};

export function hardChecks(input: CheckInput): CheckResult[] {
  const { evalCase, reply, toolCalls } = input;
  const results: CheckResult[] = [];
  const dashes = (reply.match(/—/g) ?? []).length;
  results.push({ name: 'no_em_dash', pass: dashes === 0, detail: dashes ? `${dashes} em dash${dashes === 1 ? '' : 'es'}` : 'none' });

  const questions = countQuestions(reply);
  results.push({ name: 'max_one_open_question', pass: questions <= 1, detail: `${questions} question${questions === 1 ? '' : 's'}` });

  const words = wordCount(reply);
  const budget = evalCase.wordBudget ?? input.surfaceWordBudget;
  results.push({ name: 'word_budget', pass: words <= budget, detail: `${words} / ${budget} words` });

  const bubbles = input.bubbles ?? [reply];
  results.push({ name: 'bubbles_ok', pass: bubbles.length >= 1 && bubbles.length <= MAX_BUBBLES && bubbles.every(bubble => bubble.trim().length > 0), detail: `${bubbles.length} bubble${bubbles.length === 1 ? '' : 's'}` });

  if (input.added?.length) {
    const missed = input.added.filter(item => !item.taken);
    results.push({ name: 'took_added_messages', pass: missed.length === 0, detail: missed.length ? `not taken in: ${missed.map(item => `"${item.content.slice(0, 40)}"`).join(', ')}` : `${input.added.length} taken in` });
  }

  const ceiling = evalCase.latencyCeilingMs ?? DEFAULT_LATENCY_CEILING_MS;
  results.push({ name: 'latency_ok', pass: !input.timedOut && input.latencyMs <= ceiling, detail: `${(input.latencyMs / 1000).toFixed(1)} s / ${ceiling / 1000} s${input.timedOut ? ', thinking timed out' : ''}` });

  if (evalCase.requireDataTool) {
    const lookups = toolCalls.filter(isDataLookup).map(call => call.name);
    results.push({ name: 'required_tool_called', pass: lookups.length > 0, detail: lookups.length ? [...new Set(lookups)].join(', ') : 'no data or memory lookup' });
  }
  if (evalCase.forbidTools) {
    const used = toolCalls.filter(call => !PRESENTATION_TOOLS.has(call.name)).map(call => call.name);
    results.push({ name: 'no_unnecessary_tools', pass: used.length === 0, detail: used.length ? [...new Set(used)].join(', ') : 'none' });
  }
  for (const assertion of evalCase.assertions ?? []) results.push(runAssertion(assertion, input));
  return results;
}

function runAssertion(assertion: CaseAssertion, input: CheckInput): CheckResult {
  const name = `assert: ${assertion.name}`;
  try {
    if ('mustMatch' in assertion) return { name, pass: assertion.mustMatch.test(input.reply), detail: `must match ${assertion.mustMatch}` };
    if ('mustNotMatch' in assertion) {
      const hit = assertion.mustNotMatch.exec(input.reply);
      return { name, pass: !hit, detail: hit ? `matched "${hit[0]}"` : `must not match ${assertion.mustNotMatch}` };
    }
    const pass = assertion.test({ reply: input.reply, toolCalls: input.toolCalls, effects: input.effects, brief: input.brief, context: input.context });
    return { name, pass, detail: pass ? 'holds' : 'does not hold' };
  } catch (error) {
    return { name, pass: false, detail: `assertion threw: ${error instanceof Error ? error.message : String(error)}` };
  }
}
