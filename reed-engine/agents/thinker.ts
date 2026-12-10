import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { createSubAgentMiddleware, type SubAgent } from 'deepagents';
import { createAgent, createMiddleware, modelCallLimitMiddleware, toolCallLimitMiddleware } from 'langchain';
import type { RecoveryListener } from '../core/ports';
import type { ConversationMessage } from '../core/types';
import { createChatModel } from '../models/provider';
import { DEFAULT_RETRY, resilienceMiddleware, type ModelPair } from '../models/resilience';
import type { EngineTracer } from '../tracing/tracer';
import { escalationMiddleware, type Escalation, type EscalationRole } from './escalation';
import { REED_SKILLS, readSkillTool, skillsIndex } from './skills';
import { toolGuardMiddleware } from './tool-guard';
import { loadToolsTool, toolKitMiddleware, type ToolKits } from './tool-kits';

// The thinking loop: an agent with Reed's tools and skills, and specialists it can delegate to
// through Deep Agents' `task` tool. It gathers what it needs, records what it wants to change,
// and ends with a plain-text brief for the voice. It only has the tools it is given: no
// filesystem, no shell, no generic helper agent.

export type Limits = {
  /** Model calls in one run, including the final brief. Subagents have their own. */
  modelCalls: number;
  toolCalls: number;
  /** Wall-clock budget for thinking. The run is aborted when it is spent. */
  timeoutMs: number;
};

export const CHAT_LIMITS: Limits = { modelCalls: 14, toolCalls: 30, timeoutMs: 150_000 };
export const WORKOUT_LIMITS: Limits = { modelCalls: 8, toolCalls: 14, timeoutMs: 50_000 };
export const INTAKE_LIMITS: Limits = { modelCalls: 16, toolCalls: 40, timeoutMs: 300_000 };
export const BACKGROUND_LIMITS: Limits = { modelCalls: 30, toolCalls: 80, timeoutMs: 420_000 };
export const SUBAGENT_LIMITS: Limits = { modelCalls: 10, toolCalls: 24, timeoutMs: 0 };
// A Thinking reply (chosen, or escalated from Fast): more rounds and more time. The timeouts sit
// inside the Thinking reply budgets (convex/reedEngineBudget.ts) minus the voice's reserve.
export const THINKING_CHAT_LIMITS: Limits = { modelCalls: 22, toolCalls: 45, timeoutMs: 330_000 };
export const THINKING_WORKOUT_LIMITS: Limits = { modelCalls: 12, toolCalls: 20, timeoutMs: 110_000 };
export const THINKING_INTAKE_LIMITS: Limits = { modelCalls: 22, toolCalls: 50, timeoutMs: 400_000 };

type ThinkArgs = {
  name: string;
  /** Instructions that are the same for everyone on this surface. Cached across people. */
  systemPrompt: string;
  /** Who this person is and what Reed knows. Cached across a day of their turns. */
  person: string;
  history: ConversationMessage[];
  timeZone: string;
  /** The last message: the moment, then what they said or the task. */
  message: string;
  tools: StructuredToolInterface[];
  subagents?: SubAgent[];
  models: ModelPair;
  limits: Limits;
  /** Epoch ms by which the thinking must be done, whatever the limits say. */
  deadlineAt: number;
  tracer: EngineTracer;
  onRecovery?: RecoveryListener;
  /** Hears each skill the loop opens with read_skill. */
  onReadSkill?: (name: string) => void;
  /** Skills already in the last message, so read_skill doesn't send them twice. */
  openSkills?: ReadonlySet<string>;
  /** Hears each tool call as it starts, for the honest "looking at..." label. */
  onToolStart?: (name: string, args: Record<string, unknown>) => void;
  /** Double texting: what they added while the loop runs, as a message for it to read. */
  steer?: Steer;
  /** A Fast turn that may escalate: then the loop switches to the Thinking model, limits and deadline. */
  escalation?: Escalation;
  /** Which situational tools each model call carries (agents/tool-kits.ts). Without it, every tool, every call. */
  kits?: ToolKits;
};

/**
 * How a thinking loop hears messages added mid-turn. `take` is asked before each model call after
 * the first; `finish` when the loop has its answer, and returns anything that arrived just before
 * it was done (only while `allowMore`), in which case the loop picks up again.
 */
export type Steer = {
  take(): Promise<string | null>;
  finish(allowMore: boolean): Promise<string | null>;
};

/** Times a finished loop picks up again for messages that arrived at the very end. */
const MAX_RESUMES = 2;

type ThinkResult = { brief: string; toolCalls: string[]; timedOut: boolean };

/** The tools every thinking loop gets besides its own: reading skills. */
export function thinkingTools<T extends StructuredToolInterface>(tools: T[], onReadSkill?: (name: string) => void, openSkills?: ReadonlySet<string>): Array<T | ReturnType<typeof readSkillTool>> {
  return REED_SKILLS.length ? [...tools, readSkillTool(REED_SKILLS, onReadSkill, openSkills)] : tools;
}

/** Stable parts first, so the cached prefix is as long as possible. */
export function composeSystemPrompt(systemPrompt: string, person = '') {
  return [systemPrompt, skillsIndex(REED_SKILLS), person].filter(Boolean).join('\n\n');
}

/**
 * Middleware that bounds one agent run: retries and backup, model calls, tool calls. With an
 * escalation, the run also switches to its Thinking model, limits (the thinker's only) and deadline
 * when the turn escalates. Both LangChain limit middlewares read their options on every call, so
 * raising them mid-run takes effect (tests/reed-engine-turn.test.ts covers it).
 */
export function limitMiddleware(models: ModelPair, limits: Limits, deadlineAt?: number, onRecovery?: RecoveryListener, escalation?: { state: Escalation; role: EscalationRole }) {
  const policy = { ...DEFAULT_RETRY, deadlineAt, onRecovery };
  const modelCalls = { runLimit: limits.modelCalls, exitBehavior: 'end' as const };
  const toolCalls = { runLimit: limits.toolCalls, exitBehavior: 'continue' as const };
  escalation?.state.onEscalate(() => {
    const to = escalation.state.to;
    policy.deadlineAt = to.deadlineAt;
    if (escalation.role !== 'thinker') return;
    modelCalls.runLimit = Math.max(modelCalls.runLimit, to.limits.modelCalls);
    toolCalls.runLimit = Math.max(toolCalls.runLimit, to.limits.toolCalls);
  });
  return [
    ...(escalation ? [escalationMiddleware(escalation.state, escalation.role)] : []),
    resilienceMiddleware(models, policy),
    modelCallLimitMiddleware(modelCalls),
    toolCallLimitMiddleware(toolCalls),
  ];
}

/**
 * Conversation history as the models see it: each message carries its local time, and the first
 * message of each day is headed by the day, so "on Monday we talked about..." is possible.
 */
export function toLangChainHistory(history: ConversationMessage[], timeZone: string): BaseMessage[] {
  let lastDay = '';
  return history
    .filter(message => message.content.trim() || message.attached)
    .map(message => {
      const day = dayLabel(message.at, timeZone);
      const header = day !== lastDay ? `— ${day} —\n` : '';
      lastDay = day;
      const reaction = message.reaction ? ` [${message.role === 'assistant' ? 'they' : 'you'} reacted ${message.reaction}]` : '';
      const attached = message.attached ? ` [${message.attached}]` : '';
      const text = `${header}[${clock(message.at, timeZone)}] ${message.content}${attached}${reaction}`;
      return message.role === 'assistant' ? new AIMessage(text) : new HumanMessage(text);
    });
}

function dayLabel(at: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(new Date(at));
}

function clock(at: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(at));
}

export async function think(args: ThinkArgs): Promise<ThinkResult> {
  const model = createChatModel(args.models.primary);
  const subagents = args.subagents ?? [];
  const agent = createAgent({
    name: args.name,
    model,
    tools: [...thinkingTools(args.tools, args.onReadSkill, args.openSkills), ...(args.kits ? [loadToolsTool(args.kits)] : [])],
    systemPrompt: composeSystemPrompt(args.systemPrompt, args.person),
    middleware: [
      ...limitMiddleware(args.models, args.limits, args.deadlineAt, args.onRecovery, args.escalation && { state: args.escalation, role: 'thinker' }),
      toolGuardMiddleware(args.onToolStart),
      ...(args.kits ? [toolKitMiddleware(args.kits)] : []),
      ...(args.steer ? [steerMiddleware(args.steer)] : []),
      ...(subagents.length ? [subagentMiddleware(model, subagents)] : []),
    ],
  });

  const startedAt = Date.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const arm = (limits: Limits, deadlineAt: number) => {
    if (done) return;
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), Math.max(0, Math.min(startedAt + limits.timeoutMs, deadlineAt) - Date.now()));
  };
  arm(args.limits, args.deadlineAt);
  // Escalating gives the rest of the loop the Thinking time, counted from when thinking began.
  const escalation = args.escalation;
  escalation?.onEscalate(() => arm(escalation.to.limits, escalation.to.deadlineAt));
  const modelCalls = Math.max(args.limits.modelCalls, escalation?.to.limits.modelCalls ?? 0);
  const toolCalls: string[] = [];
  try {
    // A round is about six graph steps (middleware hooks, the model, the tools), so the model-call
    // limit, not LangGraph's recursion limit, is what ends a long loop.
    const options = { recursionLimit: modelCalls * 8 + 20, signal: controller.signal, callbacks: args.tracer.callbacks(args.name) };
    let messages = (await agent.invoke({ messages: [...toLangChainHistory(args.history, args.timeZone), new HumanMessage(args.message)] }, options)).messages as BaseMessage[];
    // They wrote again just as the loop finished: read it and pick up where it left off.
    for (let resumes = 0; args.steer; resumes += 1) {
      const added = await args.steer.finish(resumes < MAX_RESUMES);
      if (!added) break;
      messages = (await agent.invoke({ messages: [...messages, new HumanMessage(added)] }, options)).messages as BaseMessage[];
    }
    for (const message of messages) {
      if (AIMessage.isInstance(message)) for (const call of message.tool_calls ?? []) toolCalls.push(call.name);
    }
    const last = [...messages].reverse().find(message => AIMessage.isInstance(message) && !(message.tool_calls?.length));
    return { brief: textOf(last?.content) || EMPTY_BRIEF, toolCalls, timedOut: false };
  } catch (error) {
    if (controller.signal.aborted) {
      args.tracer.capture('reed_engine_think_timeout', { name: args.name });
      return { brief: '', toolCalls, timedOut: true };
    }
    throw error;
  } finally {
    done = true;
    clearTimeout(timer);
  }
}

/** Before each model call but the first, folds in what they added since the loop started. */
function steerMiddleware(steer: Steer) {
  let calls = 0;
  return createMiddleware({
    name: 'ReedSteer',
    beforeModel: async () => {
      calls += 1;
      if (calls === 1) return undefined;
      const added = await steer.take().catch(() => null);
      return added ? { messages: [new HumanMessage(added)] } : undefined;
    },
  });
}

export function subagentMiddleware(model: BaseChatModel, subagents: SubAgent[]) {
  const taskDescription = [
    'Hand one focused question to a specialist. It starts with only what you write (the exact question, dates, what you want back) and reports to you, never to them. Independent tasks can run at once.',
    ...subagents.map(agent => `- ${agent.name}: ${agent.description}`),
  ].join('\n');
  return createSubAgentMiddleware({ defaultModel: model, defaultTools: [], subagents, generalPurposeAgent: false, taskDescription });
}

const EMPTY_BRIEF = 'The thinking step ended without a conclusion. Answer briefly and honestly from what you know, and offer to look deeper if it matters.';

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : part && typeof part === 'object' && 'text' in part && typeof part.text === 'string' ? part.text : '')).join('').trim();
  }
  return '';
}
