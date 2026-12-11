import { analystSubagent, researcherSubagent } from '../agents/subagents';
import { Escalation, thinkHarderTool } from '../agents/escalation';
import { BACKGROUND_LIMITS, CHAT_LIMITS, INTAKE_LIMITS, think, THINKING_CHAT_LIMITS, THINKING_INTAKE_LIMITS, THINKING_WORKOUT_LIMITS, WORKOUT_LIMITS, type Limits } from '../agents/thinker';
import { cleanReply, enforceWordBudget, speak, splitBubbles, WORD_BUDGET } from '../agents/voice';
import { ReplyProgress } from './reply-progress';
import type { EnginePorts, RecoveryListener, TurnPort } from '../core/ports';
import type { ReplyMode, TurnContext, TurnResult } from '../core/types';
import { advanceActiveContext, isActiveContextEmpty, stickyKitNames } from '../active-context';
import { KITS, kitsForTurn } from '../agents/tool-kits';
import { REED_SKILLS } from '../agents/skills';
import type { ModelPair } from '../models/resilience';
import { renderMoment, renderPerson, withMoment } from '../prompts/context';
import { describeOpenSkills, planTurnSkills, skillsUsedThisTurn } from '../skill-lifecycle';
import { DEPTH_LENGTH_FACTOR } from '../prompts/agreement';
import { singleCoachPrompt, thinkerPrompt, voicePrompt, voiceTask } from '../prompts/roles';
import type { EngineTracer } from '../tracing/tracer';
import { cacheHitRate, meteredTracer, modelsUsed, totalUsage, UsageMeter } from '../tracing/usage';
import { activityTool, backgroundTools, bodyweightTool, planTools, workoutTools } from '../tools/actions';
import { dataTools } from '../tools/data';
import { contextTool, memoryTools } from '../tools/memory';
import { questionTool } from '../tools/questions';
import { photoTools } from '../tools/photos';
import { TurnRecord, commitmentTool, presentationTools } from '../tools/presentation';
import { webSearchAvailable, webSearchTool } from '../tools/research';
import { DEFAULT_MODEL } from '../models/roles';

// A reply to something the person sent: a chat message, a message from inside a workout, or
// something they handed Reed to take in. All three share the same core; they differ in budget,
// situation and which tools they get.

type ReplyModels = { thinker: ModelPair; analyst: ModelPair; researcher: ModelPair; voice: ModelPair };

/** The Fast models, plus the Thinking ones (`thinkingModelRoles`). Without `thinking`, Thinking uses the Fast models with its own limits. */
export type CoachModels = ReplyModels & { holding?: ModelPair; thinking?: ReplyModels };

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
  /** Fast (default) or Thinking, as the person chose. A Fast turn may escalate to Thinking. */
  replyMode?: ReplyMode;
  /** The deadline once the turn runs as Thinking (chosen or escalated). Defaults to `deadlineAt`. */
  thinkingDeadlineAt?: number;
  /** Split mode (default) runs thinker (Terra) then voice (Neon); single runs voice directly with tools. */
  mode?: CoachMode;
  /** The person watching the reply: progress labels, double texting, the holding line. */
  turn?: TurnPort;
};

const LIMITS: Record<ReplyMode, Record<CoachSurface, Limits>> = {
  fast: { chat: CHAT_LIMITS, workout: WORKOUT_LIMITS, intake: INTAKE_LIMITS },
  thinking: { chat: THINKING_CHAT_LIMITS, workout: THINKING_WORKOUT_LIMITS, intake: THINKING_INTAKE_LIMITS },
};
/** Time kept back from thinking for the voice to write the message. */
const VOICE_RESERVE_MS = 40_000;

export function defaultCoachMode(env: Record<string, string | undefined> = process.env): CoachMode {
  return env.REED_ENGINE_MODE === 'single' ? 'single' : 'split';
}

/**
 * Every tool a reply's thinking can use on each surface. Each model call carries only the core
 * and the loaded kits (agents/tool-kits.ts). Shared with the prompt audit (evals/prompt-audit.ts).
 */
export function coachTools(args: { surface: CoachSurface; context: TurnContext; ports: EnginePorts; record: TurnRecord; reactionAllowed: boolean; escalation?: Escalation | null }) {
  const { surface, context, ports, record } = args;
  const inWorkout = surface === 'workout';
  return [
    ...dataTools(ports.data),
    ...memoryTools(record, ports.memory),
    contextTool(record),
    questionTool(record, context),
    ...presentationTools(record, context, { reactionAllowed: args.reactionAllowed && surface !== 'intake' }),
    bodyweightTool(record),
    activityTool(record),
    ...photoTools(ports.photos, context.images.length > 0 || context.recentMessages.some(message => message.attached?.includes('photo-'))),
    ...(surface === 'chat' ? [...planTools(ports.data, ports.actions, record), commitmentTool(record, context)] : []),
    ...(inWorkout ? workoutTools(ports.data, ports.actions, record) : []),
    ...(inWorkout ? [] : backgroundTools(ports.actions, record)),
    ...(args.escalation ? [thinkHarderTool(args.escalation)] : []),
  ];
}

export async function runCoachTurn(input: CoachTurnInput): Promise<TurnResult> {
  const startedAt = Date.now();
  const meter = new UsageMeter();
  const tracer = meteredTracer(input.tracer, meter);
  const progress = new ReplyProgress(input.turn, input.context.person.timeZone);
  try {
    return await coachTurn({ ...input, tracer }, startedAt, meter, progress);
  } finally {
    // A turn that throws must not leave a holding line on its way.
    progress.cancelHolding();
  }
}

async function coachTurn(input: CoachTurnInput, startedAt: number, meter: UsageMeter, progress: ReplyProgress): Promise<TurnResult> {
  const { context, ports, surface } = input;
  const mode = input.mode ?? defaultCoachMode();
  const replyMode = input.replyMode ?? 'fast';
  const record = new TurnRecord();
  const inWorkout = surface === 'workout';
  // Fast or Thinking. A Fast split turn can escalate: from then on it runs as Thinking.
  const thinkingModels = input.models.thinking ?? input.models;
  const thinkingDeadlineAt = Math.max(input.deadlineAt, input.thinkingDeadlineAt ?? input.deadlineAt);
  const startsThinking = replyMode === 'thinking';
  const models = startsThinking ? thinkingModels : input.models;
  const escalation = !startsThinking && mode === 'split'
    ? new Escalation({ thinker: thinkingModels.thinker, analyst: thinkingModels.analyst, researcher: thinkingModels.researcher, limits: LIMITS.thinking[surface], deadlineAt: thinkingDeadlineAt - VOICE_RESERVE_MS })
    : null;
  escalation?.onEscalate(() => progress.escalate());
  const inThinking = () => startsThinking || Boolean(escalation?.escalated);
  const voiceModels = () => (inThinking() ? thinkingModels.voice : input.models.voice);
  const deadlineAt = () => (inThinking() ? thinkingDeadlineAt : input.deadlineAt);
  const tools = coachTools({ surface, context, ports, record, reactionAllowed: input.reactionAllowed, escalation });
  const person = renderPerson(context);
  // The voice writes the one clear call from the brief; the questions under investigation stay with the thinker.
  const voicePerson = renderPerson(context, { questions: false });
  const wordBudget = surface === 'chat' ? Math.round(WORD_BUDGET.chat * DEPTH_LENGTH_FACTOR[context.agreement.depth]) : WORD_BUDGET[surface];
  const thinkingDeadline = deadlineAt() - VOICE_RESERVE_MS;
  const subagents = inWorkout ? [] : [analystSubagent(ports.data, models.analyst, thinkingDeadline, escalation ?? undefined), researcherSubagent(models.researcher, thinkingDeadline, escalation ?? undefined)];
  const readSkills: string[] = [];
  const onReadSkill = (name: string) => readSkills.push(name);
  // The skills already in the last message, so the thinker spends no round reading them: still open
  // from earlier in a hot conversation, called for by their words, or brought by a question or
  // commitment this message touches.
  const opened = planTurnSkills({ activeContext: context.activeContext, message: input.message, memory: context.memory, skills: REED_SKILLS, now: context.now, route: surface !== 'intake' });
  const openSkills = new Set(opened.map(skill => skill.name));
  const lastMessage = withMoment(context, input.message, 'Their message', opened);
  // The situational tools the first call carries, chosen here in code; the rest load with load_tools.
  const lastReply = context.recentMessages.findLast(item => item.role === 'assistant')?.content ?? null;
  const kits = kitsForTurn({ surface, message: input.message, lastReply, hasImages: context.images.length > 0, openSkills, sticky: stickyKitNames(context.activeContext, context.now) });
  progress.startHoldingTimer({ message: () => progress.withAdded(input.message), language: context.agreement.language, models: input.models.holding, tracer: input.tracer });
  const steer = progress.steer();
  // Everything the voice needs once thinking is over: their messages, and the holding line if one went out.
  const afterThinking = async () => {
    await progress.startWriting();
    await progress.settleHolding();
    return { message: progress.withAdded(input.message), holdingLine: progress.holdingLine };
  };

  let text: string;
  let brief: string;
  let toolCalls: string[];
  let timedOut: boolean;
  let thoughtAt = startedAt;

  if (mode === 'single') {
    const systemPrompt = singleCoachPrompt({ surface, uiPrompt: null, wordBudget });
    const thought = await think({
      name: `reed.${surface}.voice`,
      systemPrompt,
      person,
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      message: lastMessage,
      tools,
      subagents,
      models: models.voice,
      limits: LIMITS[replyMode][surface],
      deadlineAt: thinkingDeadline,
      tracer: input.tracer,
      onRecovery: input.onRecovery,
      onReadSkill,
      openSkills,
      onToolStart: progress.onToolStart,
      steer,
      kits,
    });
    toolCalls = thought.toolCalls;
    timedOut = thought.timedOut;
    const heard = await afterThinking();
    thoughtAt = Date.now();
    if (thought.timedOut) {
      brief = await timeoutBrief(record, input);
      text = await speak({
        name: `reed.${surface}.voice`,
        wordBudget,
        systemPrompt: voicePrompt({ surface, person: voicePerson, wordBudget }),
        history: context.recentMessages,
        timeZone: context.person.timeZone,
        task: voiceTask({ moment: renderMoment(context), message: heard.message, brief, attachments: record.describe(), holdingLine: heard.holdingLine }),
        models: voiceModels(),
        deadlineAt: deadlineAt(),
        tracer: input.tracer,
        onRecovery: input.onRecovery,
      });
    } else {
      brief = '';
      text = await enforceWordBudget(cleanReply(thought.brief), {
        name: `reed.${surface}.voice`,
        wordBudget,
        systemPrompt: voicePrompt({ surface, person: voicePerson, wordBudget }),
        models: voiceModels(),
        deadlineAt: deadlineAt(),
        tracer: input.tracer,
      });
    }
  } else {
    const thought = await think({
      name: `reed.${surface}.thinker`,
      systemPrompt: thinkerPrompt({ surface, uiPrompt: null, canThinkHarder: Boolean(escalation) }),
      person,
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      message: lastMessage,
      tools,
      subagents,
      models: models.thinker,
      limits: LIMITS[replyMode][surface],
      deadlineAt: thinkingDeadline,
      escalation: escalation ?? undefined,
      tracer: input.tracer,
      onRecovery: input.onRecovery,
      onReadSkill,
      openSkills,
      onToolStart: progress.onToolStart,
      steer,
      kits,
    });
    toolCalls = thought.toolCalls;
    timedOut = thought.timedOut;
    const heard = await afterThinking();
    brief = thought.timedOut ? await timeoutBrief(record, input) : thought.brief;
    thoughtAt = Date.now();
    text = await speak({
      name: `reed.${surface}.voice`,
      wordBudget,
      systemPrompt: voicePrompt({ surface, person: voicePerson, wordBudget }),
      history: context.recentMessages,
      timeZone: context.person.timeZone,
      task: voiceTask({ moment: renderMoment(context), message: heard.message, brief, attachments: record.describe(), holdingLine: heard.holdingLine }),
      models: voiceModels(),
      deadlineAt: deadlineAt(),
      tracer: input.tracer,
      onRecovery: input.onRecovery,
    });
  }

  // A chat reply is one to three bubbles; elsewhere it is one message.
  const parts = splitBubbles(text);
  const bubbles = surface === 'chat' ? parts : [parts.join('\n\n')];
  text = bubbles.join('\n\n');

  // Carry the conversation's scratchpad forward. Saved only when there is something to keep or
  // something to clear, so a quiet turn on an empty thread writes nothing.
  const activeContext = advanceActiveContext(context.activeContext, {
    opened,
    readSkills,
    usedKits: [...kits.used],
    update: record.effects.activeContextUpdate,
    skills: REED_SKILLS,
    validKitNames: new Set(Object.keys(KITS)),
    now: context.now,
  });
  if (!isActiveContextEmpty(activeContext) || context.activeContext) record.effects.activeContext = activeContext;
  // A question worked on this turn remembers the skills it was worked with, so they come back with it.
  const usedSkills = skillsUsedThisTurn(readSkills, opened);
  if (record.effects.questions?.length && usedSkills.length) record.effects.questions = record.effects.questions.map(draft => ({ ...draft, skills: usedSkills }));
  const mountedNames = activeContext.mountedSkills.map(skill => skill.name);
  const skills = { open: opened, read: [...new Set(readSkills)], kept: mountedNames, left: opened.map(skill => skill.name).filter(name => !mountedNames.includes(name)) };

  const finishedAt = Date.now();
  const timings = {
    thinkingMs: thoughtAt - startedAt,
    voiceMs: finishedAt - thoughtAt,
    totalMs: finishedAt - startedAt,
    firstSignalMs: progress.firstSignalAt === null ? null : progress.firstSignalAt - startedAt,
    firstMessageMs: (progress.holdingSentAt ?? finishedAt) - startedAt,
  };
  const presentation = record.presentation;
  const usage = meter.byRole();
  const all = totalUsage(meter.calls);
  input.tracer.capture('reed_engine_turn', {
    thinking_ms: timings.thinkingMs,
    voice_ms: timings.voiceMs,
    total_ms: timings.totalMs,
    first_signal_ms: timings.firstSignalMs,
    first_message_ms: timings.firstMessageMs,
    model_calls: all.calls,
    input_tokens: all.inputTokens,
    cached_input_tokens: all.cachedInputTokens,
    cache_write_tokens: all.cacheWriteTokens,
    output_tokens: all.outputTokens,
    reasoning_tokens: all.reasoningTokens,
    cache_hit_rate: cacheHitRate(all),
    cost_usd: all.costUsd,
    usage_by_role: usage,
    mode,
    reply_mode: replyMode,
    escalated: Boolean(escalation?.escalated),
    voice_model: voiceModels().primary.model,
    surface,
    tool_calls: toolCalls.length,
    tools: toolCalls.join(','),
    timed_out: timedOut,
    probe: record.effects.probe?.kind ?? null,
    commitment_proposed: Boolean(record.effects.commitment),
    widget: presentation.widget?.kind ?? null,
    notes: record.effects.notes.length,
    proposal: record.effects.plan ? 'plan' : record.effects.workoutChange ? 'workout_change' : null,
    exercises_made: record.effects.exercises?.length ?? 0,
    jobs: record.effects.jobs.length,
    activities: record.effects.activities?.length ?? 0,
    routed_skill: opened.find(skill => skill.why === 'routed')?.name ?? null,
    open_skills: describeOpenSkills(opened),
    read_skills: skills.read.join(','),
    skills_left: skills.left.join(','),
    bubbles: bubbles.length,
    holding_line: Boolean(progress.holdingLine),
    added_messages: progress.added.length,
    mounted_skills: mountedNames.join(','),
    kits_start: kits.start.join(','),
    kits_loaded: kits.loadedMidTurn.join(','),
    sticky_kits: (activeContext.kits ?? []).map(kit => kit.name).join(','),
    topic_changed: record.effects.activeContextUpdate?.topicChanged ?? false,
  });
  const thinking = { mode: replyMode, escalatedFor: escalation?.reason ?? null };
  // The primaries this turn meant to use; anything else that answered was a backup.
  const answeredBy = modelsUsed(meter.calls, {
    thinker: [models.thinker.primary.model, ...(escalation?.escalated ? [thinkingModels.thinker.primary.model] : [])],
    voice: [...(mode === 'single' ? [models.voice.primary.model] : []), voiceModels().primary.model],
  });
  return { text, bubbles, holdingLine: progress.holdingLine, added: [...progress.added], presentation, effects: record.effects, brief, toolCalls, timedOut, timings, thinking, models: answeredBy, kits: { start: [...kits.start], loaded: [...kits.loadedMidTurn] }, skills, calls: meter.calls.map(({ role, latencyMs, inputTokens, cachedInputTokens, outputTokens, reasoningTokens }) => ({ role, latencyMs, inputTokens, cachedInputTokens, outputTokens, reasoningTokens })) };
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
    systemPrompt: voicePrompt({ surface: 'background_job', person: renderPerson(context, { questions: false }) }),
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
