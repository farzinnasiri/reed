import type { SubAgent } from 'deepagents';
import type { TrainingDataPort } from '../core/ports';
import { createChatModel } from '../models/provider';
import type { ModelPair } from '../models/resilience';
import { dataTools } from '../tools/data';
import { webSearchAvailable, webSearchTool } from '../tools/research';
import type { Escalation } from './escalation';
import { limitMiddleware, SUBAGENT_LIMITS, thinkingTools } from './thinker';
import { DEFAULT_MODEL } from '../models/roles';

// Specialists the thinker can hand a focused task to with the `task` tool. Each one starts
// clean, sees only the task it was given, has read-only tools and its own call limits, and
// reports back to the thinker, not to the person.

// In a Fast turn that may escalate, a specialist also moves to its Thinking model and deadline
// once the turn escalates.

export function analystSubagent(data: TrainingDataPort, models: ModelPair, deadlineAt: number, escalation?: Escalation): SubAgent {
  return {
    name: 'analyst',
    description: 'Digs through the person\'s training data to answer one specific question with numbers, e.g. "how has weekly volume changed since June" or "do they fade in the second half of sessions". Give it the question, the date range and what you want back.',
    systemPrompt: [
      'You analyse one person\'s training data for their coach, Reed. You never talk to the person.',
      'Use the data tools, pull raw rows when the fixed analyses are not enough, and use calculate for every number.',
      'Report back plainly: the answer, the numbers behind it, how confident you are, and anything in the data that cuts against it. Say when data is missing or a read was cut short rather than guessing.',
    ].join('\n'),
    tools: thinkingTools(dataTools(data)),
    model: createChatModel(models.primary),
    middleware: limitMiddleware(models, SUBAGENT_LIMITS, deadlineAt, undefined, escalation && { state: escalation, role: 'analyst' }),
  };
}

export function researcherSubagent(models: ModelPair, deadlineAt: number, escalation?: Escalation): SubAgent {
  const canSearch = webSearchAvailable();
  return {
    name: 'researcher',
    description: 'Looks up something Reed doesn\'t know well: a sport\'s skill progressions, what research says about a training question, how a technique works. Give it the exact question, written as a general training question without personal details.',
    systemPrompt: [
      'You research training questions for a coach, Reed. You never talk to the person.',
      canSearch
        ? 'Use web_search. Prefer research, governing bodies and experienced coaches over marketing. Note where sources disagree.'
        : 'You have no web access. Answer from what you know, mark anything you are unsure of, and say clearly that it was not checked against sources.',
      'Report: the answer in practical terms, how solid the evidence is, and the sources (with links when you have them).',
    ].join('\n'),
    tools: canSearch ? [webSearchTool(process.env.REED_WEB_SEARCH_MODEL ?? DEFAULT_MODEL, deadlineAt)] : [],
    model: createChatModel(models.primary),
    middleware: limitMiddleware(models, SUBAGENT_LIMITS, deadlineAt, undefined, escalation && { state: escalation, role: 'researcher' }),
  };
}
