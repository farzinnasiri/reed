import assert from 'node:assert/strict';
import test from 'node:test';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { runCoachTurn, type CoachSurface } from '../reed-engine/turns/coach-turn';
import { textOf } from '../reed-engine/agents/thinker';
import { noopTracer } from '../reed-engine/tracing/tracer';
import type { EnginePorts, TurnContext } from '../reed-engine';

// Whole turns with scripted models: no network, no keys. They check the shape of the machine
// (which tools each surface has, what a turn records, what a timeout leaves behind), not prose.

type Step = AIMessage | 'hang';

class ScriptedModel extends BaseChatModel {
  readonly boundTools: string[][] = [];
  readonly descriptions = new Map<string, string>();
  readonly seen: BaseMessage[][] = [];
  private step = 0;
  constructor(private readonly steps: Step[]) {
    super({});
  }
  _llmType() {
    return 'scripted';
  }
  override bindTools(tools: StructuredToolInterface[]) {
    this.boundTools.push(tools.map(tool => tool.name));
    for (const tool of tools) this.descriptions.set(tool.name, tool.description);
    return this as never;
  }
  async _generate(messages: BaseMessage[], options: this['ParsedCallOptions']): Promise<ChatResult> {
    this.seen.push(messages);
    const next = this.steps[Math.min(this.step++, this.steps.length - 1)];
    if (next === 'hang') {
      await new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error('never answered')), 5_000);
        options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); });
      });
    }
    const message = next as AIMessage;
    return { generations: [{ text: typeof message.content === 'string' ? message.content : '', message }] };
  }
}

const call = (name: string, args: Record<string, unknown>) => new AIMessage({ content: '', tool_calls: [{ id: `${name}-${Math.random()}`, name, args, type: 'tool_call' }] });

const context: TurnContext = {
  now: Date.UTC(2026, 9, 13, 18),
  person: { displayName: 'Sam', timeZone: 'UTC', trainingProfile: null },
  memory: { mentalModel: null, mentalModelUpdatedOn: null, mentalModelRevisions: 0, journeys: [], notes: [], pastNoteCount: 0, journal: [{ day: '2026-10-12', weekday: 'Monday', text: 'Talked about his knee and the half marathon.' }] },
  momentum: ['Last trained yesterday.', 'This week so far: 2 active days; the last 8 weeks averaged 3.1 a week.'],
  agreement: { push: 3, language: 'swearing', depth: 2, warmth: 0, checkIns: 2, ownWords: 'No check-ins on Sundays.', setByPerson: true },
  appState: 'Chat open.',
  timeline: [],
  reentry: 'hot',
  lastMessageAt: Date.UTC(2026, 9, 13, 17, 58),
  recentMessages: [{ role: 'user', content: 'Morning.', at: Date.UTC(2026, 9, 13, 8) }, { role: 'assistant', content: 'Morning.', at: Date.UTC(2026, 9, 13, 8, 1), attached: 'you showed: choices: Good / Tired' }],
  olderReactions: [],
  workoutContext: null,
  images: [],
  widgetChoices: { sessions: [], presets: [] },
};

function ports(): EnginePorts & { checked: string[] } {
  const checked: string[] = [];
  const empty = async () => ({});
  return {
    checked,
    memory: { recall: async () => ({ pastNotes: [], journal: [] }) },
    data: { summarize: empty, listSessions: empty, getSession: empty, listSets: empty, analyze: empty, exerciseHistory: empty, bodyweight: empty, goals: empty, searchExercises: empty, planningOptions: empty, workoutOptions: empty },
    actions: {
      checkPlan: async () => { checked.push('plan'); return { ok: true, summary: '"Legs", 3 exercises' }; },
      checkWorkoutSwap: async () => { checked.push('swap'); return { ok: true, summary: 'Squat swap' }; },
      checkJob: async () => { checked.push('job'); return { ok: true, summary: 'room' }; },
    },
  };
}

function turn(surface: CoachSurface, thinker: ScriptedModel, voice: ScriptedModel, deadlineAt = Date.now() + 120_000) {
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  return runCoachTurn({
    surface,
    context,
    message: 'My knee hurts a bit. I weigh 81.4 kg today. Plan me something easy.',
    ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) },
    tracer: noopTracer(),
    reactionAllowed: true,
    deadlineAt,
  });
}

const FILESYSTEM_AND_GENERIC = ['ls', 'read_file', 'write_file', 'edit_file', 'glob', 'grep', 'execute', 'write_todos'];

test('a chat turn records notes, bodyweight and a plan without saving anything, and the voice writes the reply', async () => {
  const thinker = new ScriptedModel([
    call('remember', { notes: [{ key: 'left-knee', kind: 'health', text: 'Knee hurts a bit.', source: 'user' }] }),
    call('record_bodyweight', { kg: 81.4, unit: 'kg' }),
    call('propose_plan', { title: 'Easy legs', exercises: [{ exerciseCatalogId: 'x', setCount: 2, restSeconds: 60 }] }),
    new AIMessage('Brief: knee is sore, kept the plan light.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Reed: Kept it light for the knee.')]);
  const result = await turn('chat', thinker, voice);

  assert.equal(result.text, 'Kept it light for the knee.');
  assert.equal(result.timedOut, false);
  assert.deepEqual(result.effects.notes.map(note => [note.key, note.source]), [['left-knee', 'user']]);
  assert.deepEqual(result.effects.bodyweight, { kg: 81.4 });
  assert.ok(result.effects.plan, 'the plan is recorded for saving with the reply');
  // One card per message: the plan card replaces the weigh-in card, and is made when the plan is saved.
  assert.equal(result.presentation.widget, undefined);

  const tools = thinker.boundTools[0];
  for (const name of ['remember', 'forget', 'read_skill', 'propose_plan', 'start_background_job', 'show_ui', 'task']) assert.ok(tools.includes(name), `chat has ${name}`);
  for (const name of [...FILESYSTEM_AND_GENERIC, 'propose_workout_swap']) assert.ok(!tools.includes(name), `chat lacks ${name}`);
  // History reaches the model under day headings, with times on both sides and what was shown.
  const firstPrompt = thinker.seen[0].map(message => textOf(message.content)).join('\n');
  assert.match(firstPrompt, /— Tuesday 13 October —\n\[08:00\] Morning\./);
  assert.match(firstPrompt, /\[08:01\] Morning\. \[you showed: choices: Good \/ Tired\]/);
  assert.match(firstPrompt, /pain-and-niggles/);
  for (const name of ['suggest_coaching_change']) assert.ok(tools.includes(name), `chat has ${name}`);
});

test('the prompt is ordered for caching: stable soul and person first, the moment last', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Hi.')]);
  await turn('chat', thinker, voice);
  const system = textOf(thinker.seen[0][0].content);
  const last = textOf(thinker.seen[0].at(-1)!.content);
  // The person block (agreement, journal) is in the system prompt; the time and momentum are not.
  assert.match(system, /Relentless\. They asked to be held to it hard/);
  assert.match(system, /They turned on swearing/);
  assert.match(system, /2026-10-12 \(Monday\): Talked about his knee/);
  assert.doesNotMatch(system, /Right now|Last trained yesterday/);
  assert.ok(system.indexOf('# Skills') < system.indexOf('# The person'), 'skills before the person');
  assert.match(last, /^# Right now\nIt is Tuesday, 13 October 2026 at 18:00 for them, evening\./);
  assert.match(last, /Last trained yesterday\./);
  assert.match(last, /# Their message\nMy knee hurts/);
  // The voice gets the brief in its last message, not in its system prompt.
  assert.doesNotMatch(textOf(voice.seen[0][0].content), /Brief\./);
  assert.match(textOf(voice.seen[0].at(-1)!.content), /# The brief from your thinking\nBrief\./);
});

test('depth changes how long a chat reply may be', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Hi.')]);
  await turn('chat', thinker, voice);
  assert.match(textOf(voice.seen[0][0].content), /under about 640 words/);
});

test('a workout turn has swaps but no plans, subagents or background jobs', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief: keep going.')]);
  await turn('workout', thinker, new ScriptedModel([new AIMessage('Keep going.')]));
  const tools = thinker.boundTools[0];
  assert.ok(tools.includes('propose_workout_swap'));
  for (const name of ['propose_plan', 'task', 'start_background_job', ...FILESYSTEM_AND_GENERIC]) assert.ok(!tools.includes(name), `workout lacks ${name}`);
});

test('the task tool offers only Reed\'s own specialists', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  await turn('chat', thinker, new ScriptedModel([new AIMessage('Hi.')]));
  const task = thinker.descriptions.get('task') ?? '';
  assert.match(task, /analyst/);
  assert.match(task, /researcher/);
  assert.doesNotMatch(task, /general-purpose/);
});

test('when thinking runs out of time, half-made proposals are dropped and the question becomes a background job', async () => {
  const thinker = new ScriptedModel([
    call('remember', { notes: [{ key: 'left-knee', kind: 'health', text: 'Knee hurts a bit.', source: 'user' }] }),
    call('propose_plan', { title: 'Easy legs', exercises: [{ exerciseCatalogId: 'x', setCount: 2, restSeconds: 60 }] }),
    'hang',
  ]);
  const voice = new ScriptedModel([new AIMessage('On it, I\'ll post what I find here.')]);
  // 40 s are kept for the voice, so this leaves the thinking about half a second.
  const result = await turn('chat', thinker, voice, Date.now() + 40_500);

  assert.equal(result.timedOut, true);
  assert.equal(result.effects.plan, undefined);
  assert.equal(result.presentation.widget, undefined);
  assert.equal(result.effects.notes.length, 1, 'notes from the person survive');
  assert.equal(result.effects.jobs.length, 1);
  assert.match(result.effects.jobs[0].brief, /knee hurts/i);
  const voiceTask = textOf(voice.seen[0].at(-1)!.content);
  assert.match(voiceTask, /background/);
});
