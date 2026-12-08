import { analystSubagent, researcherSubagent } from '../agents/subagents';
import { BACKGROUND_LIMITS, CHAT_LIMITS, INTAKE_LIMITS, think, WORKOUT_LIMITS, type Limits } from '../agents/thinker';
import { cleanReply, enforceWordBudget, speak, WORD_BUDGET } from '../agents/voice';
import type { EnginePorts, RecoveryListener } from '../core/ports';
import type { TurnContext, TurnResult } from '../core/types';
import { advanceActiveContext, isActiveContextEmpty } from '../active-context';
import { REED_SKILLS } from '../agents/skills';
import type { ModelPair } from '../models/resilience';
import { renderMoment, renderPerson, withMoment } from '../prompts/context';
import { DEPTH_LENGTH_FACTOR } from '../prompts/agreement';
import { singleCoachPrompt, thinkerPrompt, voicePrompt, voiceTask } from '../prompts/roles';
import type { EngineTracer } from '../tracing/tracer';
import { activityTool, backgroundTools, bodyweightTool, planTools, workoutTools } from '../tools/actions';
import { dataTools } from '../tools/data';
import { contextTool, memoryTools } from '../tools/memory';
import { photoTools } from '../tools/photos';
import { TurnRecord, commitmentTool, presentationTools } from '../tools/presentation';
import { webSearchAvailable, webSearchTool } from '../tools/research';
import { DEFAULT_MODEL } from '../models/roles';

// A reply to something the person sent: a chat message, a message from inside a workout, or
// something they handed Reed to take in. All three share the same core; they differ in budget,
// situation and which tools they get.

export type CoachModels = { thinker: ModelPair; analyst: ModelPair; researcher: ModelPair; voice: ModelPair };

export type CoachSurface = 'chat' | 'workout' | 'intake';

export type CoachMode = 'single' | 'split';

type CoachTurnInput = {
  surface: CoachSurface;
  context: TurnContext;
  message: string;
  ports: EnginePorts;
  models: CoachModels;
  tracer: EngineTracer;
  onRecovery?: RecoveryListener;
  reactionAllowed: boolean;
  /** Epoch ms by which the whole turn, voice included, must be done. */
  deadlineAt: number;
  /** Split mode (default) runs thinker (Terra) then voice (Neon); single runs voice directly with tools. */
  mode?: CoachMode;
};

const LIMITS: Record<CoachSurface, Limits> = { chat: CHAT_LIMITS, workout: WORKOUT_LIMITS, intake: INTAKE_LIMITS };
/** Time kept back from thinking for the voice to write the message. */
const VOICE_RESERVE_MS = 40_000;

export function defaultCoachMode(env: Record<string, string | undefined> = process.env): CoachMode {
  return env.REED_ENGINE_MODE === 'single' ? 'single' : 'split';
}

export async function runCoachTurn(input: CoachTurnInput): Promise<TurnResult> {
  const { context, ports, surface } = input;
  const mode = input.mode ?? defaultCoachMode();
  const record = new TurnRecord();
  const inWorkout = surface === 'workout';
  const tools = [
    ...dataTools(ports.data),
    ...memoryTools(record, ports.memory),
    contextTool(record),
    ...presentationTools(record, context, { reactionAllowed: input.reactionAllowed && surface !== 'intake' }),
    bodyweightTool(record),
    activityTool(record),
    ...photoTools(ports.photos, context.images.length > 0 || context.recentMessages.some(message => message.attached?.includes('photo-'))),
    ...(surface === 'chat' ? [...planTools(ports.data, ports.actions, record), commitmentTool(record, context)] : []),
    ...(inWorkout ? workoutTools(ports.data, ports.actions, record) : []),
    ...(inWorkout ? [] : backgroundTools(ports.actions, record)),
  ];
  const person = renderPerson(context);
  const wordBudget = surface === 'chat' ? Math.round(WORD_BUDGET.chat * DEPTH_LENGTH_FACTOR[context.agreement.depth]) : WORD_BUDGET[surface];
  const thinkingDeadline = input.deadlineAt - VOICE_RESERVE_MS;
  const subagents = inWorkout ? [] : [analystSubagent(ports.data, input.models.analyst, thinkingDeadline), researcherSubagent(input.models.researcher, thinkingDeadline)];
  const readSkills: string[] = [];
  const onReadSkill = (name: string) => readSkills.push(name);

  let text: string;
  let brief: string;
  let toolCalls: string[];
  let timedOut: boolean;

  if (mode === 'single') {
    const systemPrompt = singleCoachPrompt({ surface, uiPrompt: null, wordBudget });
    const thought = await think({
      name: `reed.${surface}.voice`,
      systemPrompt,
      person,
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      message: withMoment(context, input.message),
      tools,
      subagents,
      models: input.models.voice,
      limits: LIMITS[surface],
      deadlineAt: thinkingDeadline,
      tracer: input.tracer,
      onRecovery: input.onRecovery,
      onReadSkill,
    });
    toolCalls = thought.toolCalls;
    timedOut = thought.timedOut;
    if (thought.timedOut) {
      brief = await timeoutBrief(record, input);
      text = await speak({
        name: `reed.${surface}.voice`,
        wordBudget,
        systemPrompt: voicePrompt({ surface, person, wordBudget }),
        history: context.recentMessages,
        timeZone: context.person.timeZone,
        task: voiceTask({ moment: renderMoment(context), message: input.message, brief, attachments: record.describe() }),
        models: input.models.voice,
        deadlineAt: input.deadlineAt,
        tracer: input.tracer,
        onRecovery: input.onRecovery,
      });
    } else {
      brief = '';
      text = await enforceWordBudget(cleanReply(thought.brief), {
        name: `reed.${surface}.voice`,
        wordBudget,
        systemPrompt: voicePrompt({ surface, person, wordBudget }),
        models: input.models.voice,
        deadlineAt: input.deadlineAt,
        tracer: input.tracer,
      });
    }
  } else {
    const thought = await think({
      name: `reed.${surface}.thinker`,
      systemPrompt: thinkerPrompt({ surface, uiPrompt: null }),
      person,
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      message: withMoment(context, input.message),
      tools,
      subagents,
      models: input.models.thinker,
      limits: LIMITS[surface],
      deadlineAt: thinkingDeadline,
      tracer: input.tracer,
      onRecovery: input.onRecovery,
      onReadSkill,
    });
    toolCalls = thought.toolCalls;
    timedOut = thought.timedOut;
    brief = thought.timedOut ? await timeoutBrief(record, input) : thought.brief;
    text = await speak({
      name: `reed.${surface}.voice`,
      wordBudget,
      systemPrompt: voicePrompt({ surface, person, wordBudget }),
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      task: voiceTask({ moment: renderMoment(context), message: input.message, brief, attachments: record.describe() }),
      models: input.models.voice,
      deadlineAt: input.deadlineAt,
      tracer: input.tracer,
      onRecovery: input.onRecovery,
    });
  }

  // Carry the conversation's scratchpad forward. Saved only when there is something to keep or
  // something to clear, so a quiet turn on an empty thread writes nothing.
  const activeContext = advanceActiveContext(context.activeContext, {
    readSkills,
    update: record.effects.activeContextUpdate,
    validSkillNames: new Set(REED_SKILLS.map(skill => skill.name)),
    now: context.now,
  });
  if (!isActiveContextEmpty(activeContext) || context.activeContext) record.effects.activeContext = activeContext;

  const presentation = record.presentation;
  input.tracer.capture('reed_engine_turn', {
    mode,
    surface,
    tool_calls: toolCalls.length,
    tools: toolCalls.join(','),
    timed_out: timedOut,
    probe: record.effects.probe?.kind ?? null,
    commitment_proposed: Boolean(record.effects.commitment),
    widget: presentation.widget?.kind ?? null,
    notes: record.effects.notes.length,
    proposal: record.effects.plan ? 'plan' : record.effects.workoutSwap ? 'swap' : null,
    jobs: record.effects.jobs.length,
    activities: record.effects.activities?.length ?? 0,
    mounted_skills: activeContext.mountedSkills.map(skill => skill.name).join(','),
    topic_changed: record.effects.activeContextUpdate?.topicChanged ?? false,
  });
  return { text, presentation, effects: record.effects, brief, toolCalls, timedOut };
}

/**
 * The thinking ran out of time. Half-made cards and proposals are dropped; notes stay. Outside a
 * workout the question becomes a background job, so "I'll come back to you" is true.
 */
async function timeoutBrief(record: TurnRecord, input: CoachTurnInput) {
  record.abandon();
  if (input.surface === 'workout') {
    return 'You ran out of time to look into this properly. Tell them honestly you can\'t dig into it mid-workout, answer anything simple you can, and offer to look at it after the session.';
  }
  const check = record.effects.jobs.length ? { ok: true as const } : await input.ports.actions.checkJob().catch(() => ({ ok: false as const }));
  if (check.ok && !record.effects.jobs.length) {
    record.effects.jobs.push({
      kind: 'analysis',
      title: input.message.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Their last message',
      brief: `They asked this and it took longer than a reply allows. Work it out properly.\n\nTheir message: ${input.message.slice(0, 1_200)}`,
    });
  }
  return check.ok
    ? 'Looking into this properly takes longer than a reply allows, so you started working on it in the background. Tell them plainly you\'re on it and will post what you find here in a few minutes. Answer anything simple in the meantime.'
    : 'Looking into this properly takes longer than a reply allows, and you can\'t start more background work for them right now. Tell them honestly, answer what you can from what you already know, and suggest asking a narrower question.';
}

/** Work Reed promised to do later. The result is posted to the chat as a new message. */
export async function runBackgroundJob(input: {
  job: { kind: 'analysis' | 'research'; title: string; brief: string };
  context: TurnContext;
  ports: EnginePorts;
  models: CoachModels;
  tracer: EngineTracer;
  deadlineAt: number;
}): Promise<TurnResult> {
  const { context, ports, job } = input;
  const record = new TurnRecord();
  const thinkingDeadline = input.deadlineAt - VOICE_RESERVE_MS;
  const tools = [
    ...dataTools(ports.data),
    ...memoryTools(record, ports.memory),
    ...presentationTools(record, context, { reactionAllowed: false })
      // A job's result has no turn to answer a probe in, nor a reaction to make.
      .filter(tool => tool.name !== 'react' && tool.name !== 'ask_probe'),
    ...(job.kind === 'research' && webSearchAvailable() ? [webSearchTool(process.env.REED_WEB_SEARCH_MODEL ?? DEFAULT_MODEL, thinkingDeadline)] : []),
  ];
  const person = renderPerson(context);
  const thought = await think({
    name: `reed.job.${job.kind}.thinker`,
    systemPrompt: thinkerPrompt({ surface: 'background_job', uiPrompt: null }),
    person,
    history: context.recentMessages,
    timeZone: context.person.timeZone,
    message: withMoment(context, `You told them you would look into this. Do it properly now, then brief yourself on what to tell them.\n\nWhat: ${job.title}\n\n${job.brief}`, 'Your task'),
    tools,
    subagents: [analystSubagent(ports.data, input.models.analyst, thinkingDeadline), researcherSubagent(input.models.researcher, thinkingDeadline)],
    models: input.models.thinker,
    limits: BACKGROUND_LIMITS,
    deadlineAt: thinkingDeadline,
    tracer: input.tracer,
  });
  if (thought.timedOut) record.abandon();
  const brief = thought.timedOut
    ? `You tried to work out "${job.title}" and couldn't finish in the time you had. Tell them honestly, share anything solid you already know, and suggest a narrower question.`
    : thought.brief;
  const text = await speak({
    name: `reed.job.${job.kind}.voice`,
    wordBudget: WORD_BUDGET.background_job,
    systemPrompt: voicePrompt({ surface: 'background_job', person }),
    history: context.recentMessages,
    timeZone: context.person.timeZone,
    // The last chat turn may be an open question about something else; the job result comes first.
    task: voiceTask({ moment: renderMoment(context), message: null, brief: `You're getting back to them about something you promised to look into: "${job.title}". This message is about that, even if the chat has moved on since.\n\n${brief}`, attachments: record.describe() }),
    models: input.models.voice,
    deadlineAt: input.deadlineAt,
    tracer: input.tracer,
  });
  return { text, presentation: record.presentation, effects: record.effects, brief, toolCalls: thought.toolCalls, timedOut: thought.timedOut };
}
