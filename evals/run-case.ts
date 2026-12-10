import { THINKING_REPLY_BUDGET_MS, replyBudgetMs } from '../convex/reedEngineBudget';
import type { CoachModels, ReplyMode } from '../reed-engine';
import type { ModelPair } from '../reed-engine/models/resilience';
import { withSessionAffinity } from '../reed-engine/models/roles';
import { DEPTH_LENGTH_FACTOR } from '../reed-engine/prompts/agreement';
import { renderMoment, renderPerson } from '../reed-engine/prompts/context';
import { WORD_BUDGET } from '../reed-engine/agents/voice';
import { runCoachTurn } from '../reed-engine/turns/coach-turn';
import { loadPersonaBackend } from './backend';
import { hardChecks, wordCount } from './checks';
import { judgeCase } from './judge';
import { PERSONAS } from './personas';
import { continueContext, evalContext, evalPorts, evalTurnPort } from './ports';
import { createEvalTracer } from './tracer';
import { turnAdded, turnMessage, type CaseResult, type CheckResult, type EvalCase, type TurnRecordOut } from './types';

// One case, start to finish: the persona's world at the case's moment, the real coach turn for
// each scripted message, the hard checks, then (optionally) the judge.

export type CaseRunOptions = {
  models: CoachModels;
  judge: boolean;
  judgeModels?: ModelPair;
  /** Fast (default) or Thinking, as if chosen with the composer's switch. */
  replyMode?: ReplyMode;
};

/** Seconds between Reed's reply and the person's next scripted message. */
const NEXT_MESSAGE_AFTER_MS = 30_000;

export async function runCase(evalCase: EvalCase, options: CaseRunOptions): Promise<CaseResult> {
  const persona = PERSONAS[evalCase.persona];
  const start = evalCase.now ?? persona.now;
  const backend = await loadPersonaBackend(persona, start);
  let context = await evalContext(backend, evalCase, start);
  const contextSummary = [renderPerson(context), renderMoment(context)].join('\n\n');
  const result: CaseResult = { id: evalCase.id, persona: evalCase.persona, title: evalCase.title, source: evalCase.source, expect: evalCase.expect, ...(evalCase.rubric?.length ? { rubric: evalCase.rubric } : {}), turns: [], checks: [], judge: null, contextSummary };

  try {
    let now = start;
    for (const [index, evalTurn] of evalCase.turns.entries()) {
      const message = turnMessage(evalTurn);
      const previous = result.turns.at(-1);
      if (previous) {
        const repliedAt = previous.now + previous.latencyMs;
        now = repliedAt + NEXT_MESSAGE_AFTER_MS;
        const theirs = [previous.message, ...(previous.added ?? []).map(item => item.content)].map((content, offset) => ({ role: 'user' as const, content, at: previous.now + offset * 2_000 }));
        const reed = [...(previous.holdingLine ? [previous.holdingLine] : []), ...(previous.bubbles ?? [previous.reply])].map((content, offset) => ({ role: 'assistant' as const, content, at: repliedAt + offset }));
        context = continueContext(context, [...theirs, ...reed], now, previous.effects);
      }
      const tracer = createEvalTracer(`${evalCase.id}-${index + 1}`);
      // Someone is watching, as in the app: labels, the holding line, and any double texts.
      const watching = evalTurnPort(turnAdded(evalTurn), now);
      const started = Date.now();
      const turn = await runCoachTurn({
        surface: 'chat',
        context,
        message,
        turn: watching.port,
        ports: evalPorts(backend, now),
        // One OpenRouter session per persona, as production pins one per person.
        models: withSessionAffinity(options.models, `eval-${evalCase.persona}`),
        tracer,
        reactionAllowed: true,
        replyMode: options.replyMode ?? 'fast',
        deadlineAt: started + replyBudgetMs('chat', options.replyMode ?? 'fast'),
        thinkingDeadlineAt: started + THINKING_REPLY_BUDGET_MS.chat,
      });
      const latencyMs = Date.now() - started;
      const costs = tracer.llmCalls.map(call => call.costUsd ?? 0);
      const watched = watching.record();
      const added = turnAdded(evalTurn).map(content => ({ content, taken: watched.taken.includes(content) }));
      const record: TurnRecordOut = {
        message, now, reply: turn.text, brief: turn.brief,
        ...(added.length ? { added } : {}),
        bubbles: turn.bubbles ?? [turn.text], holdingLine: watched.holdingLine, activity: watched.activity, words: wordCount(turn.text), latencyMs, timedOut: turn.timedOut,
        costUsd: costs.reduce((a, b) => a + b, 0), toolCalls: tracer.toolCalls, llmCalls: tracer.llmCalls, effects: turn.effects,
        widget: turn.presentation.widget?.kind ?? null,
        ...(turn.timings ? { timings: turn.timings } : {}),
        ...(turn.thinking ? { thinking: turn.thinking } : {}),
        ...(turn.kits ? { kits: turn.kits } : {}),
        ...(turn.skills ? { skills: turn.skills } : {}),
      };
      result.turns.push(record);
      const surfaceWordBudget = Math.round(WORD_BUDGET.chat * DEPTH_LENGTH_FACTOR[context.agreement.depth]);
      const isLast = index === evalCase.turns.length - 1;
      const checks = hardChecks({
        // Tool and assertion checks belong to the whole conversation and run once, on the last reply.
        evalCase: isLast ? evalCase : { ...evalCase, requireDataTool: false, forbidTools: false, assertions: [] },
        reply: turn.text, bubbles: record.bubbles, added, latencyMs, timedOut: turn.timedOut, surfaceWordBudget, effects: turn.effects, brief: turn.brief, context,
        toolCalls: isLast ? result.turns.flatMap(entry => entry.toolCalls) : tracer.toolCalls,
      });
      result.checks.push(...checks.map((check): CheckResult => (evalCase.turns.length > 1 ? { ...check, name: `turn ${index + 1}: ${check.name}` } : check)));
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    return result;
  }

  if (options.judge) {
    try {
      result.judge = await judgeCase({ evalCase, persona, turns: result.turns, contextSummary, models: options.judgeModels });
    } catch (error) {
      result.judgeError = error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}
