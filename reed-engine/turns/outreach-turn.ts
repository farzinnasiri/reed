import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { think, type Limits } from '../agents/thinker';
import { speak, WORD_BUDGET } from '../agents/voice';
import type { TrainingDataPort } from '../core/ports';
import type { TurnContext, TurnEffects } from '../core/types';
import type { ModelPair } from '../models/resilience';
import { renderMoment, renderPerson, withMoment } from '../prompts/context';
import { soulSection, thinkerPrompt, voicePrompt, voiceTask } from '../prompts/roles';
import type { EngineTracer } from '../tracing/tracer';
import { dataTools } from '../tools/data';
import { memoryTools } from '../tools/memory';
import { TurnRecord } from '../tools/presentation';

// Reed speaking first: after a workout ends, and when he decides to check in on his own.
// The thinker records a decision with the `decide` tool; most of the time the right decision is
// to stay quiet. When it sends, the voice writes the chat message and the push notification.

export type OutreachKind = 'post_workout' | 'absence_check_in' | 'commitment_follow_up' | 'goal_drift' | 'reward' | 'weekly_reflection';

type OutreachDecision = { send: false; reason: string } | { send: true; reason: string; kind: OutreachKind; sendInHours: number };

export type OutreachResult = { decision: OutreachDecision; chatMessage: string | null; pushTitle: string | null; pushBody: string | null; brief: string; effects: TurnEffects };

const OUTREACH_LIMITS: Limits = { modelCalls: 8, toolCalls: 16, timeoutMs: 120_000 };
const OUTREACH_DEADLINE_MS = 200_000;
/** A note about a workout that just ended is no use days later. */
const MAX_POST_WORKOUT_DELAY_HOURS = 12;

export async function runOutreachTurn(input: {
  surface: 'session_review' | 'check_in';
  context: TurnContext;
  /** What triggered this: the ended workout, or the state of the last weeks. */
  situation: unknown;
  ports: { data: TrainingDataPort };
  models: { thinker: ModelPair; voice: ModelPair };
  tracer: EngineTracer;
}): Promise<OutreachResult> {
  const deadlineAt = Date.now() + OUTREACH_DEADLINE_MS;
  const record = new TurnRecord();
  const maxDelay = input.surface === 'session_review' ? MAX_POST_WORKOUT_DELAY_HOURS : 72;
  let decision: OutreachDecision = { send: false, reason: 'no decision recorded' };
  const decide = tool(async args => {
    decision = args.send
      ? { send: true, reason: args.reason, kind: args.kind ?? (input.surface === 'session_review' ? 'post_workout' : 'weekly_reflection'), sendInHours: Math.min(Math.max(args.sendInHours ?? 0, 0), maxDelay) }
      : { send: false, reason: args.reason };
    return args.send ? 'Recorded: send. Now write the brief for the message.' : 'Recorded: stay quiet. Your brief can be one line.';
  }, {
    name: 'decide',
    description: 'Record whether to send a message now. Call exactly once.',
    schema: z.object({
      send: z.boolean(),
      reason: z.string().max(240),
      kind: z.enum(['post_workout', 'absence_check_in', 'commitment_follow_up', 'goal_drift', 'reward', 'weekly_reflection']).optional(),
      sendInHours: z.number().min(0).max(72).optional().describe('Delay so it lands at a sensible time for them, e.g. not at 3am'),
    }),
  });

  const person = renderPerson(input.context);
  const task = input.surface === 'session_review'
    ? 'A workout just ended. Here it is. Decide whether a short note from you would really help them now (a real milestone, something worth noticing, a concern, an answer to something they asked about), or whether to stay quiet. Silence is often right; they just finished and saw the summary.'
    : 'Nobody wrote to you. Here is how the last weeks look. Decide whether to reach out now. Good reasons: a commitment they made that is due, real progress worth naming, a plan drifting from what they said they wanted. Someone going quiet is not on its own a reason to chase them; you are glad when they come back. Don\'t send just to be present. If the trigger is experiment_ended, an experiment on one of your open questions just ended: its result is under that question. That is a good reason for one short message that names the result and asks the one thing its check needs.';
  const thought = await think({
    name: `reed.${input.surface}.thinker`,
    systemPrompt: thinkerPrompt({ surface: input.surface, uiPrompt: null }),
    person,
    history: input.context.recentMessages,
    message: withMoment(input.context, `${task}\n\n${JSON.stringify(input.situation)}`, 'Your task'),
    timeZone: input.context.person.timeZone,
    tools: [decide, ...dataTools(input.ports.data), ...memoryTools(record)],
    models: input.models.thinker,
    limits: OUTREACH_LIMITS,
    deadlineAt: deadlineAt - 60_000,
    tracer: input.tracer,
  });
  const finalDecision = (thought.timedOut ? { send: false, reason: 'ran out of time deciding' } : decision) as OutreachDecision;
  if (!finalDecision.send) return { decision: finalDecision, chatMessage: null, pushTitle: null, pushBody: null, brief: thought.brief, effects: record.effects };

  const chatMessage = await speak({
    name: `reed.${input.surface}.voice`,
    wordBudget: WORD_BUDGET[input.surface],
    systemPrompt: voicePrompt({ surface: input.surface, person: renderPerson(input.context, { questions: false }) }),
    history: input.context.recentMessages,
    task: voiceTask({ moment: renderMoment(input.context), message: null, brief: thought.brief, attachments: [] }),
    timeZone: input.context.person.timeZone,
    models: input.models.voice,
    deadlineAt,
    tracer: input.tracer,
  });
  const push = await speak({
    name: `reed.${input.surface}.push`,
    systemPrompt: [
      soulSection(),
      'Write the push notification for the message below, in your voice. Two lines exactly:',
      'TITLE: up to 40 characters',
      'BODY: up to 140 characters, one good reason to open the app',
      `The message:\n${chatMessage}`,
    ].join('\n\n'),
    history: [],
    task: 'Write the notification.',
    timeZone: input.context.person.timeZone,
    models: input.models.voice,
    deadlineAt,
    tracer: input.tracer,
  }).catch(() => '');
  // A notification that misses the format still goes out, built from the message itself.
  const title = /TITLE:\s*(.+)/i.exec(push)?.[1]?.trim().slice(0, 60) || 'Reed';
  const body = /BODY:\s*([\s\S]+)/i.exec(push)?.[1]?.trim().slice(0, 180) || firstSentence(chatMessage);
  return { decision: finalDecision, chatMessage, pushTitle: title, pushBody: body, brief: thought.brief, effects: record.effects };
}

function firstSentence(text: string) {
  const sentence = /^[\s\S]*?[.!?](\s|$)/.exec(text)?.[0]?.trim() ?? text;
  return sentence.slice(0, 160);
}
