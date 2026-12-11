import assert from 'node:assert/strict';
import test from 'node:test';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { runCoachTurn, type CoachMode, type CoachSurface } from '../reed-engine/turns/coach-turn';
import { textOf } from '../reed-engine/agents/thinker';
import { REPEATED_READ } from '../reed-engine/agents/tool-guard';
import { noopTracer } from '../reed-engine/tracing/tracer';
import type { EnginePorts, TurnContext, TurnPort } from '../reed-engine';
import { renderPerson } from '../reed-engine/prompts/context';
import type { CommitmentRecord } from '../reed-engine/commitments';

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
  state: ['Last 7 days: 2 sessions, 34 working sets, 1 h 45 min.'],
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
      checkPlan: async (_plan, exercises) => { checked.push(`plan${exercises.length ? `:${exercises.map(({ name }) => name).join()}` : ''}`); return { ok: true, summary: '"Legs", 3 exercises' }; },
      checkWorkoutChange: async (_change, exercises) => { checked.push(`change:${exercises.map(({ name }) => name).join()}`); return { ok: true, summary: 'Squat swap' }; },
      checkExercise: async exercise => { checked.push(`exercise:${exercise.name}`); return { ok: true, summary: `${exercise.name}, logged as ${exercise.unit ?? exercise.kind}` }; },
      checkJob: async () => { checked.push('job'); return { ok: true, summary: 'room' }; },
    },
  };
}

function turn(surface: CoachSurface, thinker: ScriptedModel, voice: ScriptedModel, deadlineAt = Date.now() + 120_000, mode?: CoachMode) {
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
    mode,
  });
}

const pairOf = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });

const FILESYSTEM_AND_GENERIC = ['ls', 'read_file', 'write_file', 'edit_file', 'glob', 'grep', 'execute', 'write_todos'];

test('a split chat turn (default) uses thinker tools and hands a brief to the voice', async () => {
  const thinker = new ScriptedModel([
    call('remember', { notes: [{ key: 'left-knee', kind: 'health', text: 'Knee hurts a bit.', source: 'user' }] }),
    call('record_bodyweight', { kg: 81.4, unit: 'kg' }),
    call('propose_plan', { title: 'Easy legs', exercises: [{ exerciseId: 'x', sets: 2, restSeconds: 60 }] }),
    new AIMessage('Saved the knee note, logged 81.4 kg, proposed an easy legs plan.'),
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
  // "Plan me something" and "I weigh" load the planning and cards kits on the first call; the background kit waits for load_tools.
  for (const name of ['remember', 'forget', 'read_skill', 'propose_plan', 'record_bodyweight', 'load_tools', 'ask_probe', 'task', 'record_activity']) assert.ok(tools.includes(name), `chat has ${name}`);
  assert.ok(!tools.includes('start_background_job'), 'the background kit is not loaded');
  assert.match(thinker.descriptions.get('load_tools') ?? '', /background: start_background_job/);
  assert.deepEqual(result.kits, { start: ['planning', 'cards'], loaded: [] });
  // Reed chooses from a fixed catalogue; it never writes UI.
  for (const name of [...FILESYSTEM_AND_GENERIC, 'propose_workout_change', 'show_ui']) assert.ok(!tools.includes(name), `chat lacks ${name}`);
  assert.doesNotMatch(system0(thinker), /# Reed UI|OpenUI/);
  const firstPrompt = thinker.seen[0].map(message => textOf(message.content)).join('\n');
  assert.match(firstPrompt, /— Tuesday 13 October —\n\[08:00\] Morning\./);
  assert.match(firstPrompt, /\[08:01\] Morning\. \[you showed: choices: Good \/ Tired\]/);
  assert.match(firstPrompt, /pain-and-niggles/);
  for (const name of ['suggest_coaching_change']) assert.ok(tools.includes(name), `chat has ${name}`);

  const system = textOf(thinker.seen[0][0].content);
  const last = textOf(thinker.seen[0].at(-1)!.content);
  assert.match(system, /Relentless\. They asked to be held to it hard/);
  assert.match(system, /They turned on swearing/);
  assert.match(system, /2026-10-12 \(Monday\): Talked about his knee/);
  assert.doesNotMatch(system, /Right now|Last trained yesterday/);
  assert.ok(system.indexOf('# Skills') < system.indexOf('# The person'), 'skills before the person');
  // "My knee hurts" plainly calls for the pain skill, so it is open before the moment.
  assert.match(last, /^## Skill opened for this message: pain-and-niggles\n/);
  assert.match(last, /\n# Right now\nIt is Tuesday, 13 October 2026 at 18:00 for them, evening\./);
  assert.ok(last.indexOf('# Pain and niggles') < last.indexOf('# Right now'), 'skill before the moment');
  assert.match(last, /Last trained yesterday\./);
  assert.match(last, /# Their message\nMy knee hurts/);
  assert.doesNotMatch(textOf(voice.seen[0][0].content), /Saved the knee note/);
  assert.match(textOf(voice.seen[0].at(-1)!.content), /# The brief from your thinking\nSaved the knee note/);
});

const system0 = (model: ScriptedModel) => textOf(model.seen[0][0].content);

test('when the logs cannot settle it, Reed asks for one probe; it is saved with the reply as a card', async () => {
  const thinker = new ScriptedModel([
    call('ask_probe', { kind: 'quick_test', prompt: 'Hold a hollow body as long as you can.', why: 'Tells core from shoulders.', testSpec: { mode: 'timed_hold', label: 'Hollow hold', unit: 'kg' } }),
    new AIMessage('Asked for a hollow hold.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('I can\'t see your line from sets. Time a hollow hold for me.')]);
  const result = await turn('chat', thinker, voice);
  assert.deepEqual(result.effects.probe, { kind: 'quick_test', prompt: 'Hold a hollow body as long as you can.', why: 'Tells core from shoulders.', testSpec: { mode: 'timed_hold', label: 'Hollow hold' } });
  assert.deepEqual(result.presentation.widget, { kind: 'probe' });
  assert.match(textOf(voice.seen[0].at(-1)!.content), /A card asking them: "Hold a hollow body/);
  // When to probe lives in the soul and the tool's own description, not in the work rules.
  assert.ok(thinker.boundTools[0].includes('ask_probe'));
  assert.match(system0(thinker), /cheapest evidence/);
});

test('a probe without what its kind needs is refused, and a later card replaces it', async () => {
  const thinker = new ScriptedModel([
    call('ask_probe', { kind: 'choices', prompt: 'Where does it fail?', options: ['Wrists'] }),
    call('ask_probe', { kind: 'choices', prompt: 'Where does it fail?', options: ['Wrists', 'Shoulders', 'wrists '] }),
    call('show_widget', { kind: 'map' }),
    new AIMessage('Linked the Map.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Here is your Map.')]);
  const result = await turn('chat', thinker, voice);
  assert.equal(result.effects.probe, undefined, 'one card per reply: the Map link replaced the probe');
  assert.deepEqual(result.presentation.widget, { kind: 'map' });
});

test('a probe is dropped when thinking runs out of time', async () => {
  const thinker = new ScriptedModel([call('ask_probe', { kind: 'camera_markup', prompt: 'Side-on photo of your handstand.' }), 'hang']);
  const voice = new ScriptedModel([new AIMessage('On it.')]);
  const result = await turn('chat', thinker, voice, Date.now() + 40_500);
  assert.equal(result.timedOut, true);
  assert.equal(result.effects.probe, undefined);
  assert.equal(result.presentation.widget, undefined);
});

test('single-agent mode runs the voice model directly with tools when explicitly requested', async () => {
  const unused = new ScriptedModel([new AIMessage('unused')]);
  const voice = new ScriptedModel([
    call('record_bodyweight', { kg: 81.4, unit: 'kg' }),
    new AIMessage('Reed: Logged 81.4 kg.'),
  ]);
  const result = await turn('chat', unused, voice, Date.now() + 120_000, 'single');
  assert.equal(result.text, 'Logged 81.4 kg.');
  assert.deepEqual(result.effects.bodyweight, { kg: 81.4 });
  assert.equal(unused.seen.length, 0);
  assert.equal(voice.seen.length, 2);
});

test('depth changes how long a chat reply may be', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Hi.')]);
  await turn('chat', thinker, voice);
  // 220 * 1.6 = 352 words at depth 2.
  assert.match(textOf(voice.seen[0][0].content), /under about 352 words/);
});

test('a workout turn has workout changes but no plans, subagents or background jobs', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Keep going.')]);
  await turn('workout', thinker, voice);
  const tools = thinker.boundTools[0];
  assert.ok(tools.includes('propose_workout_change'));
  for (const name of ['propose_plan', 'propose_commitment', 'task', 'start_background_job', ...FILESYSTEM_AND_GENERIC]) assert.ok(!tools.includes(name), `workout lacks ${name}`);
});

test('an exercise Reed makes can be used at once, and is saved with the reply', async () => {
  const made = { name: 'Cable park laps', kind: 'count', unit: 'laps', how: 'One full round without falling.' };
  for (const [surface, name, args, check] of [
    ['chat', 'propose_plan', { title: 'Cable park', exercises: [{ exerciseId: 'x', sets: 1, restSeconds: 60, targets: [{ laps: 5 }] }] }, 'plan:Cable park laps'],
    ['workout', 'propose_workout_change', { operation: 'add', exerciseId: 'x', sets: 1, restSeconds: 60, rationale: 'They asked.' }, 'change:Cable park laps'],
  ] as const) {
    const thinker = new ScriptedModel([call('make_exercise', made), call('make_exercise', { ...made, muscle: 'core' }), call(name, args), new AIMessage('Made it.')]);
    const own = ports();
    const result = await runCoachTurn({
      surface, context, message: 'Add 5 laps at the cable park as an exercise', ports: own,
      models: { thinker: pairOf(thinker), analyst: pairOf(thinker), researcher: pairOf(thinker), voice: pairOf(new ScriptedModel([new AIMessage('Done.')])) },
      tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
    });
    assert.ok(thinker.boundTools[0].includes('make_exercise'), `${surface} can make one`);
    assert.deepEqual(own.checked, ['exercise:Cable park laps', 'exercise:Cable park laps', check], surface);
    assert.equal(result.effects.exercises?.length, 1, 'the same name made twice is one exercise');
    assert.match(result.effects.exercises[0].exerciseId, /^own-reed-/);
    assert.deepEqual({ ...result.effects.exercises[0], exerciseId: '' }, { ...made, exerciseId: '', muscle: 'core' });
  }
});

test('the task tool offers only Reed\'s own specialists', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Hi.')]);
  await turn('chat', thinker, voice);
  const task = thinker.descriptions.get('task') ?? '';
  assert.match(task, /analyst/);
  assert.match(task, /researcher/);
  assert.doesNotMatch(task, /general-purpose/);
});

test('when thinking runs out of time, half-made proposals are dropped and the question becomes a background job', async () => {
  const thinker = new ScriptedModel([
    call('remember', { notes: [{ key: 'left-knee', kind: 'health', text: 'Knee hurts a bit.', source: 'user' }] }),
    call('propose_plan', { title: 'Easy legs', exercises: [{ exerciseId: 'x', sets: 2, restSeconds: 60 }] }),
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

test('a skill read in one turn stays mounted in the next turn\'s last message, and the system prompt does not change', async () => {
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const run = (turnContext: TurnContext, thinker: ScriptedModel) => runCoachTurn({
    surface: 'chat', context: turnContext, message: 'Knee again.', ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(new ScriptedModel([new AIMessage('Got it.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });

  const quiet = await run(context, new ScriptedModel([new AIMessage('Say hi.')]));
  assert.equal(quiet.effects.activeContext, undefined, 'nothing to keep on a thread with no context');

  const first = new ScriptedModel([
    call('read_skill', { name: 'pain-and-niggles' }),
    call('update_context', { topic: 'Sore left knee', established: ['Hurts on stairs'], openQuestions: ['Any swelling?'] }),
    new AIMessage('Ask about swelling.'),
  ]);
  const one = await run(context, first);
  assert.ok(first.boundTools[0].includes('update_context'));
  assert.deepEqual(one.effects.activeContext, { topic: 'Sore left knee', mountedSkills: [{ name: 'pain-and-niggles' }], established: ['Hurts on stairs'], openQuestions: ['Any swelling?'], updatedAt: context.now });
  assert.deepEqual(one.skills, { open: [], read: ['pain-and-niggles'], kept: ['pain-and-niggles'], left: [] });

  const second = new ScriptedModel([new AIMessage('No swelling: keep going.')]);
  const two = await run({ ...context, now: context.now + 60_000, activeContext: one.effects.activeContext }, second);
  assert.equal(textOf(second.seen[0][0].content), textOf(first.seen[0][0].content), 'the cached system prompt is the same');
  const last = textOf(second.seen[0].at(-1)!.content);
  assert.match(last, /^# Active conversation context\n/);
  assert.match(last, /## Skill still open: pain-and-niggles/);
  assert.ok(last.indexOf('# Active conversation context') < last.indexOf('## Skill still open') && last.indexOf('## Skill still open') < last.indexOf('# Right now'));
  assert.deepEqual(two.effects.activeContext?.mountedSkills, [{ name: 'pain-and-niggles' }], 'still hot: it stays');
  assert.deepEqual(two.skills?.open, [{ name: 'pain-and-niggles', why: 'hot' }]);

  // An hour and more later the conversation has cooled: the skill has left, the scratchpad is still there.
  const third = new ScriptedModel([new AIMessage('Ask how it is.')]);
  const three = await run({ ...context, now: context.now + 2 * 60 * 60_000, activeContext: two.effects.activeContext }, third);
  assert.doesNotMatch(textOf(third.seen[0].at(-1)!.content), /## Skill/);
  assert.deepEqual(three.effects.activeContext?.mountedSkills, []);
  assert.equal(three.effects.activeContext?.topic, 'Sore left knee');

  const timedOut = await runCoachTurn({
    surface: 'chat', context: { ...context, activeContext: one.effects.activeContext }, message: 'Different thing.', ports: ports(),
    models: { thinker: pair(new ScriptedModel([call('update_context', { topicChanged: true, topic: 'Ski trip' }), 'hang'])), analyst: pair(new ScriptedModel(['hang'])), researcher: pair(new ScriptedModel(['hang'])), voice: pair(new ScriptedModel([new AIMessage('On it.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 40_500,
  });
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.effects.activeContextUpdate, undefined, 'an abandoned turn does not rewrite the scratchpad');
  assert.equal(timedOut.effects.activeContext?.topic, 'Sore left knee');
});

const KNEE_QUESTION = {
  key: 'left-knee-squat',
  question: 'Why does the left knee hurt in deep squats?',
  about: 'health' as const,
  openedOn: '2026-10-01',
  explanations: [{ key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing' as const, test: 'Heel-elevated squats for a week' }],
  ruledOut: [{ key: 'too-much-volume', text: 'Too much squat volume', why: 'Two weeks easier: no change' }],
};

test('track_question records each change in order with the reply; the thinker sees where questions stand, the voice does not', async () => {
  const thinker = new ScriptedModel([
    call('track_question', { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'fairly_sure', evidence: 'For: pain only below parallel' }] }),
    // Rejected as a whole: there is no such explanation to rule out.
    call('track_question', { key: 'left-knee-squat', explanations: [{ key: 'shoes', ruledOut: 'Same shoes all year' }] }),
    call('track_question', { key: 'tired-legs', ask: 'Why do the legs feel flat on long runs?', about: 'training', explanations: [{ key: 'under-fuelled', text: 'Not eating enough before long runs', confidence: 'guessing', test: 'A proper breakfast before the next two' }] }),
    new AIMessage('Keep testing the ankle.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Try the heel-raised squats this week.')]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const result = await runCoachTurn({
    surface: 'chat', context: { ...context, memory: { ...context.memory, questions: [KNEE_QUESTION] } }, message: 'Knee is still grumpy.', ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });
  assert.ok(thinker.boundTools[0].includes('track_question'));
  assert.deepEqual(result.effects.questions?.map(draft => draft.key), ['left-knee-squat', 'tired-legs']);
  assert.deepEqual(result.effects.questions?.[0].explanations, [{ key: 'ankle-mobility', confidence: 'fairly_sure', evidence: 'For: pain only below parallel' }]);
  assert.match(textOf(thinker.seen[2].at(-1)!.content), /Nothing saved\. Explanation "shoes" needs some words/);

  assert.match(system0(thinker), /- \[left-knee-squat\] Why does the left knee hurt in deep squats\? \(open since 2026-10-01\)/);
  assert.match(system0(thinker), /Ruled out \[too-much-volume\] Too much squat volume\. Why: Two weeks easier: no change\./);
  assert.doesNotMatch(system0(voice), /left-knee-squat|Ruled out/);
});

test('question changes are memory: they survive a turn that runs out of time', async () => {
  const thinker = new ScriptedModel([
    call('track_question', { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heel-elevated squats hurt the same' }] }),
    'hang',
  ]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const result = await runCoachTurn({
    surface: 'chat', context: { ...context, memory: { ...context.memory, questions: [KNEE_QUESTION] } }, message: 'Heel-raised squats hurt too.', ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(new ScriptedModel(['hang'])), researcher: pair(new ScriptedModel(['hang'])), voice: pair(new ScriptedModel([new AIMessage('On it.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 40_500,
  });
  assert.equal(result.timedOut, true);
  assert.deepEqual(result.effects.questions, [{ key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heel-elevated squats hurt the same' }], skills: ['pain-and-niggles', 'mobility-and-movement-chain'] }]);
});

test('a message that touches an open question opens its skills with no model round, and the question remembers the skills of the turn', async () => {
  const thinker = new ScriptedModel([
    call('read_skill', { name: 'load-and-recovery' }),
    call('track_question', { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'fairly_sure' }] }),
    new AIMessage('Ankles it is.'),
  ]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const result = await runCoachTurn({
    surface: 'chat', context: { ...context, memory: { ...context.memory, questions: [{ ...KNEE_QUESTION, skills: ['pain-and-niggles'] }] } }, message: 'Deep squats went better with the heels raised.', ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(new ScriptedModel([new AIMessage('Nice.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });
  const last = textOf(thinker.seen[0].at(-1)!.content);
  assert.match(last, /^## Skill open for your question \[left-knee-squat\]: pain-and-niggles\n/);
  assert.deepEqual(result.skills?.open, [{ name: 'pain-and-niggles', why: 'question', about: 'left-knee-squat' }]);
  assert.deepEqual(result.effects.questions?.[0].skills, ['load-and-recovery', 'pain-and-niggles']);
  assert.deepEqual(result.effects.activeContext?.mountedSkills.map(skill => skill.name), ['load-and-recovery', 'pain-and-niggles'], 'both stay while the conversation is hot');

  const greeting = new ScriptedModel([new AIMessage('Say hi.')]);
  const quiet = await runCoachTurn({
    surface: 'chat', context: { ...context, memory: { ...context.memory, questions: [{ ...KNEE_QUESTION, skills: ['pain-and-niggles'] }] } }, message: 'Morning! Thanks for yesterday.', ports: ports(),
    models: { thinker: pair(greeting), analyst: pair(greeting), researcher: pair(greeting), voice: pair(new ScriptedModel([new AIMessage('Morning.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });
  assert.doesNotMatch(textOf(greeting.seen[0].at(-1)!.content), /## Skill/, 'a greeting opens nothing');
  assert.deepEqual(quiet.skills?.open, []);
});

test('no open questions leaves the cached person section as it was', () => {
  assert.equal(renderPerson({ ...context, memory: { ...context.memory, questions: [] } }), renderPerson(context));
  assert.equal(renderPerson({ ...context, memory: { ...context.memory, questions: [KNEE_QUESTION] } }, { questions: false }), renderPerson(context));
});

const HANDSTAND = {
  title: '  Handstand   block ',
  finishLine: '8 handstand sessions before the trip',
  dose: '10 minutes of wall holds',
  startsOn: '2026-10-13',
  endsOn: '2026-10-26',
  targetCount: 8,
  woopWish: 'Free handstand',
  woopObstacle: '  ',
  woopIfThen: 'If I get home after 8, then I do 5 minutes before dinner.',
  leverUsed: 'deadline',
};

test('propose_commitment records a cleaned draft as the reply\'s one card, replacing a probe', async () => {
  const thinker = new ScriptedModel([
    call('ask_probe', { kind: 'camera_markup', prompt: 'Side-on photo of your handstand.' }),
    call('propose_commitment', HANDSTAND),
    new AIMessage('Proposed a two-week handstand block.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Two weeks, eight short sessions. Tap Start if it fits.')]);
  const result = await turn('chat', thinker, voice);
  // Nothing in the message calls for a commitment, so its kit isn't loaded; called anyway, it runs and its kit loads.
  assert.ok(!thinker.boundTools[0].includes('propose_commitment'));
  assert.ok(thinker.boundTools[2].includes('propose_commitment'));
  assert.deepEqual(result.kits?.loaded, ['commitment']);
  assert.equal(result.effects.probe, undefined, 'one card per reply');
  assert.deepEqual(result.presentation.widget, { kind: 'commitment' });
  assert.deepEqual(result.effects.commitment, {
    title: 'Handstand block',
    finishLine: '8 handstand sessions before the trip',
    dose: '10 minutes of wall holds',
    targetCount: 8,
    startsOn: '2026-10-13',
    endsOn: '2026-10-26',
    reserveSkips: 2,
    woop: { wish: 'Free handstand', ifThen: 'If I get home after 8, then I do 5 minutes before dinner.' },
    leverUsed: 'deadline',
  });
  assert.match(textOf(voice.seen[0].at(-1)!.content), /A commitment card: "Handstand block"/);

  // A later card takes its place, and so does a plan proposal.
  const replaced = await turn('chat', new ScriptedModel([call('propose_commitment', HANDSTAND), call('show_widget', { kind: 'map' }), new AIMessage('Map.')]), new ScriptedModel([new AIMessage('Here.')]));
  assert.equal(replaced.effects.commitment, undefined);
  assert.deepEqual(replaced.presentation.widget, { kind: 'map' });
});

test('propose_commitment refuses a draft outside the bounds, or a third running commitment', async () => {
  const thinker = new ScriptedModel([
    call('propose_commitment', { ...HANDSTAND, startsOn: '2026-10-01', endsOn: '2026-10-12' }),
    call('propose_commitment', { ...HANDSTAND, endsOn: '2027-03-01' }),
    new AIMessage('Could not propose it.'),
  ]);
  const result = await turn('chat', thinker, new ScriptedModel([new AIMessage('Hm.')]));
  assert.equal(result.effects.commitment, undefined);
  assert.equal(result.presentation.widget, undefined);
  const answers = thinker.seen.slice(1).map(messages => textOf(messages.at(-1)!.content));
  assert.match(answers[0], /already passed/);
  assert.match(answers[1], /90 days or fewer/);

  const running = [active({ title: 'One' }), active({ title: 'Two' })];
  const full = new ScriptedModel([call('propose_commitment', HANDSTAND), new AIMessage('Two running.')]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const blocked = await runCoachTurn({
    surface: 'chat', context: { ...context, memory: { ...context.memory, commitments: running } }, message: 'Another one?', ports: ports(),
    models: { thinker: pair(full), analyst: pair(full), researcher: pair(full), voice: pair(new ScriptedModel([new AIMessage('Finish one first.')])) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });
  assert.equal(blocked.effects.commitment, undefined);
  assert.match(textOf(full.seen[1].at(-1)!.content), /2 commitments are already running/);
});

test('a proposed commitment is dropped when thinking runs out of time', async () => {
  const thinker = new ScriptedModel([call('propose_commitment', HANDSTAND), 'hang']);
  const result = await turn('chat', thinker, new ScriptedModel([new AIMessage('On it.')]), Date.now() + 40_500);
  assert.equal(result.timedOut, true);
  assert.equal(result.effects.commitment, undefined);
  assert.equal(result.presentation.widget, undefined);
});

function active(overrides: Partial<CommitmentRecord> = {}): CommitmentRecord {
  return { title: 'Handstand block', finishLine: '8 handstand sessions before the trip', dose: '10 minutes of wall holds', targetCount: 8, completedCount: 3, startsOn: '2026-10-05', endsOn: '2026-10-18', reserveSkips: 2, usedSkips: 1, status: 'active', woop: { ifThen: 'If I get home after 8, then 5 minutes before dinner.' }, ...overrides };
}

test('the person section carries their commitments, and an empty list leaves the cached prompt as it was', () => {
  const withCommitment = renderPerson({ ...context, memory: { ...context.memory, commitments: [active()] } });
  assert.match(withCommitment, /Commitments \(bounded; at most two active/);
  assert.match(withCommitment, /- Active: Handstand block\. Finish line: 8 handstand sessions before the trip\. Dose: 10 minutes of wall holds\. Progress 3 of 8; 1 reserve skip left; ends 2026-10-18 \(5 days left\)\./);
  assert.match(withCommitment, /If-then: If I get home after 8/);
  assert.equal(renderPerson({ ...context, memory: { ...context.memory, commitments: [] } }), renderPerson(context));
  // Counted by their local day, so later the same day the prompt is unchanged.
  assert.equal(renderPerson({ ...context, now: context.now + 3_600_000, memory: { ...context.memory, commitments: [active()] } }), withCommitment);
});

test('an exact repeat of a read in one turn gets a pointer, not the same output again', async () => {
  const thinker = new ScriptedModel([
    call('exercise_history', { exercise: 'Back Squat', from: '2026-08-01', to: '2026-10-13' }),
    call('exercise_history', { to: '2026-10-13', from: '2026-08-01', exercise: 'Back Squat' }),
    call('exercise_history', { exercise: 'Bench Press', from: '2026-08-01', to: '2026-10-13' }),
    new AIMessage('Brief.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Done.')]);
  const reads: string[] = [];
  const base = ports();
  const counting: EnginePorts = { ...base, data: { ...base.data, exerciseHistory: async (args: { exercise: string }) => { reads.push(args.exercise); return { sets: [] }; } } as never };
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  await runCoachTurn({ surface: 'chat', context, message: 'How is my squat?', ports: counting, models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) }, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });
  assert.deepEqual(reads, ['Back Squat', 'Bench Press']);
  const toolReplies = thinker.seen.at(-1)!.filter(message => message.getType() === 'tool').map(message => textOf(message.content));
  assert.equal(toolReplies.length, 3);
  assert.equal(toolReplies[1], REPEATED_READ);
});

test('a skill already open is not sent again by read_skill, and a message with no clear topic opens none', async () => {
  const thinker = new ScriptedModel([call('read_skill', { name: 'pain-and-niggles' }), new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Ok.')]);
  const result = await turn('chat', thinker, voice);
  const reply = thinker.seen.at(-1)!.filter(message => message.getType() === 'tool').map(message => textOf(message.content));
  assert.match(reply[0], /already open/);
  // Reading it still counts as using it, so it stays mounted for the next turns.
  assert.deepEqual(result.effects.activeContext?.mountedSkills.map(skill => skill.name), ['pain-and-niggles']);
  assert.equal(result.skills?.open[0]?.why, 'routed');

  const plain = new ScriptedModel([new AIMessage('Brief.')]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  await runCoachTurn({ surface: 'chat', context, message: 'Morning! Slept well.', ports: ports(), models: { thinker: pair(plain), analyst: pair(plain), researcher: pair(plain), voice: pair(new ScriptedModel([new AIMessage('Morning.')])) }, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });
  assert.doesNotMatch(textOf(plain.seen[0].at(-1)!.content), /Skill opened for this message/);
});

function scriptedPort(script: { added?: string[][]; atFinish?: string[] }) {
  const calls: string[] = [];
  const added = [...(script.added ?? [])];
  let finishOnce = script.atFinish;
  const port: TurnPort = {
    setActivity: async label => { calls.push(`activity:${label}`); },
    takeAdded: async () => { calls.push('take'); return (added.shift() ?? []).map(content => ({ content, at: context.now })); },
    startWriting: async allowMore => {
      calls.push(`write:${allowMore}`);
      const more = allowMore && finishOnce ? finishOnce : [];
      finishOnce = undefined;
      return more.map(content => ({ content, at: context.now }));
    },
    sendHoldingLine: async () => true,
    escalate: async () => { calls.push('escalate'); },
  };
  return { port, calls };
}

test('double texting: what they add mid-turn reaches the thinker and the voice; the reply is labelled honestly and arrives as bubbles', async () => {
  const thinker = new ScriptedModel([
    call('exercise_history', { exercise: 'Back Squat', from: '2026-08-01', to: '2026-10-13' }),
    new AIMessage('First brief.'),
    new AIMessage('Brief with the knee.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Squat is moving.\n---\nAnd go easy on that knee.')]);
  const { port, calls } = scriptedPort({ added: [['Compared to last month']], atFinish: ['Also my knee is sore'] });
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const result = await runCoachTurn({ surface: 'chat', context, message: 'How is my squat?', ports: ports(), turn: port, models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) }, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });

  assert.deepEqual(result.bubbles, ['Squat is moving.', 'And go easy on that knee.']);
  assert.equal(result.text, 'Squat is moving.\n\nAnd go easy on that knee.');
  assert.deepEqual(result.added?.map(message => message.content), ['Compared to last month', 'Also my knee is sore']);
  assert.equal(result.brief, 'Brief with the knee.');
  // Folded in before the second round, and again when the loop had finished.
  const second = thinker.seen[1].map(message => textOf(message.content)).join('\n');
  assert.match(second, /# They added, while you were thinking\n\[18:00\] Compared to last month/);
  assert.match(thinker.seen[2].map(message => textOf(message.content)).join('\n'), /Also my knee is sore/);
  const task = textOf(voice.seen[0].at(-1)!.content);
  assert.match(task, /# Their message\nHow is my squat\?\n\nThen, while you were looking into it, they added\n\[18:00\] Compared to last month\n\[18:00\] Also my knee is sore/);
  assert.ok(calls.includes('activity:Looking at your back squat'));
  // Took in the late message, checked again after picking up, then moved to writing for good.
  assert.deepEqual(calls.filter(entry => entry.startsWith('write:')), ['write:true', 'write:true', 'write:false']);
  assert.ok(result.timings && result.timings.firstSignalMs !== null);
});

test('outside the chat a reply stays one message, even if the voice splits it', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  const voice = new ScriptedModel([new AIMessage('Do two more sets.\n---\nThen stop.')]);
  const result = await turn('workout', thinker, voice);
  assert.deepEqual(result.bubbles, ['Do two more sets.\n\nThen stop.']);
});

// Fast and Thinking. Each role gets its own scripted model, so a test can see which one answered.
function modeModels() {
  const brief = () => new ScriptedModel([new AIMessage('Brief.')]);
  const fast = { thinker: brief(), analyst: brief(), researcher: brief(), voice: new ScriptedModel([new AIMessage('Fast voice.')]) };
  const thinking = { thinker: brief(), analyst: brief(), researcher: brief(), voice: new ScriptedModel([new AIMessage('Thinking voice.')]) };
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const pairs = (set: typeof fast) => ({ thinker: pair(set.thinker), analyst: pair(set.analyst), researcher: pair(set.researcher), voice: pair(set.voice) });
  return { fast, thinking, models: { ...pairs(fast), thinking: pairs(thinking) } };
}

const manyLookups = (count: number) => Array.from({ length: count }, (_, index) => call('training_summary', { from: '2026-09-01', to: `2026-10-${String(index + 1).padStart(2, '0')}` }));

test('a Fast turn (the default) thinks on the Fast models, offers think_harder, and writes with the Fast voice', async () => {
  const { fast, thinking, models } = modeModels();
  const result = await runCoachTurn({ surface: 'chat', context, message: 'How was my week?', ports: ports(), models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });
  assert.equal(result.text, 'Fast voice.');
  assert.deepEqual(result.thinking, { mode: 'fast', escalatedFor: null });
  assert.equal(fast.thinker.seen.length, 1);
  assert.equal(thinking.thinker.seen.length, 0);
  assert.ok(fast.thinker.boundTools[0].includes('think_harder'));
  assert.match(fast.thinker.descriptions.get('think_harder') ?? '', /Look first.*Never for lookups/);
  assert.match(textOf(fast.thinker.seen[0][0].content), /call think_harder/);
});

test('a Thinking turn uses the Thinking thinker and voice, more rounds, and never offers think_harder', async () => {
  const { fast, thinking, models } = modeModels();
  // 16 lookups and a brief: past the Fast chat budget of 14 model calls, inside Thinking's 22.
  thinking.thinker = new ScriptedModel([...manyLookups(16), new AIMessage('Deep brief.')]);
  models.thinking.thinker = { primary: { model: 'scripted', instance: thinking.thinker } };
  const result = await runCoachTurn({ surface: 'chat', context, message: 'Build me a 6-week plan around my knee.', ports: ports(), models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000, replyMode: 'thinking' });
  assert.equal(result.text, 'Thinking voice.');
  assert.equal(result.brief, 'Deep brief.');
  assert.deepEqual(result.thinking, { mode: 'thinking', escalatedFor: null });
  assert.equal(fast.thinker.seen.length, 0);
  assert.equal(fast.voice.seen.length, 0);
  assert.equal(thinking.thinker.seen.length, 17);
  assert.ok(!thinking.thinker.boundTools[0].includes('think_harder'));
  assert.doesNotMatch(textOf(thinking.thinker.seen[0][0].content), /think_harder/);
});

test('the same 16 lookups stop at the Fast round budget', async () => {
  const { fast, models } = modeModels();
  fast.thinker = new ScriptedModel([...manyLookups(16), new AIMessage('Deep brief.')]);
  models.thinker = { primary: { model: 'scripted', instance: fast.thinker } };
  await runCoachTurn({ surface: 'chat', context, message: 'How was my week?', ports: ports(), models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });
  assert.equal(fast.thinker.seen.length, 14);
});

test('think_harder switches the rest of a Fast turn to Thinking: thinker, round budget, voice, and an honest label', async () => {
  const { fast, thinking, models } = modeModels();
  fast.thinker = new ScriptedModel([call('think_harder', { reason: 'knee pain and a plan' }), new AIMessage('never reached')]);
  thinking.thinker = new ScriptedModel([...manyLookups(15), new AIMessage('Escalated brief.')]);
  models.thinker = { primary: { model: 'scripted', instance: fast.thinker } };
  models.thinking.thinker = { primary: { model: 'scripted', instance: thinking.thinker } };
  const { port, calls } = scriptedPort({});
  const result = await runCoachTurn({ surface: 'chat', context, message: 'My knee hurts when I squat. Plan my next month?', ports: ports(), turn: port, models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000, thinkingDeadlineAt: Date.now() + 200_000 });
  assert.equal(fast.thinker.seen.length, 1, 'only the round that escalated ran on the Fast thinker');
  // 1 + 16 model calls: over the Fast budget of 14, so the Thinking budget applied after escalating.
  assert.equal(thinking.thinker.seen.length, 16);
  assert.equal(result.brief, 'Escalated brief.');
  assert.equal(result.text, 'Thinking voice.');
  assert.equal(fast.voice.seen.length, 0);
  assert.deepEqual(result.thinking, { mode: 'fast', escalatedFor: 'knee pain and a plan' });
  assert.ok(calls.includes('activity:Thinking it through'));
  assert.ok(calls.includes('escalate'));
});

test('think_harder is offered once: calling it again changes nothing', async () => {
  const { fast, thinking, models } = modeModels();
  fast.thinker = new ScriptedModel([call('think_harder', { reason: 'hard' })]);
  thinking.thinker = new ScriptedModel([call('think_harder', { reason: 'again' }), new AIMessage('Brief.')]);
  models.thinker = { primary: { model: 'scripted', instance: fast.thinker } };
  models.thinking.thinker = { primary: { model: 'scripted', instance: thinking.thinker } };
  const { port, calls } = scriptedPort({});
  const result = await runCoachTurn({ surface: 'chat', context, message: 'Why has my bench stalled for two months?', ports: ports(), turn: port, models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000 });
  assert.equal(result.thinking?.escalatedFor, 'hard');
  assert.equal(calls.filter(entry => entry === 'escalate').length, 1);
  const answer = thinking.thinker.seen[1].map(message => textOf(message.content)).join('\n');
  assert.match(answer, /Already thinking this through/);
});

test('a long turn with someone watching ends at its round budget, not at LangGraph\'s recursion limit', async () => {
  const { thinking, models } = modeModels();
  thinking.thinker = new ScriptedModel([...manyLookups(30), new AIMessage('Brief.')]);
  models.thinking.thinker = { primary: { model: 'scripted', instance: thinking.thinker } };
  const { port } = scriptedPort({});
  // Each round is about six graph steps with the steering middleware; 22 rounds used to overflow.
  const result = await runCoachTurn({ surface: 'chat', context, message: 'Plan my next six weeks.', ports: ports(), turn: port, models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000, replyMode: 'thinking' });
  assert.equal(thinking.thinker.seen.length, 22);
  assert.equal(result.text, 'Thinking voice.');
});

// Tool kits (reed-engine/agents/tool-kits.ts): the first call carries the core and the kits the
// situation calls for; the rest load mid-turn, and a used kit stays for the next turns.

const chatTurn = (thinker: ScriptedModel, message: string, turnContext: TurnContext = context, voice = new ScriptedModel([new AIMessage('Done.')])) => {
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  return runCoachTurn({
    surface: 'chat', context: turnContext, message, ports: ports(),
    models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) },
    tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000,
  });
};

const KIT_TOOLS = ['planning_options', 'propose_plan', 'make_exercise', 'propose_commitment', 'show_widget', 'record_bodyweight', 'suggest_coaching_change', 'start_background_job'];

test('a plain chat turn carries the core only; load_tools adds a kit after the core for the rest of the turn, and it stays for the next turns', async () => {
  const thinker = new ScriptedModel([
    call('training_summary', { from: '2026-10-05', to: '2026-10-11' }),
    new AIMessage({ content: '', tool_calls: [
      { id: 'a', name: 'load_tools', args: { names: ['planning'] }, type: 'tool_call' },
      { id: 'b', name: 'list_sessions', args: { from: '2026-09-01', to: '2026-10-11' }, type: 'tool_call' },
    ] }),
    call('planning_options', {}),
    call('propose_plan', { title: 'Easy week', exercises: [{ exerciseId: 'x', sets: 2, restSeconds: 60 }] }),
    new AIMessage('Their week was light; proposed an easy plan.'),
  ]);
  const result = await chatTurn(thinker, 'How did my week go?');
  const [first, second, third] = thinker.boundTools;
  for (const name of KIT_TOOLS) assert.ok(!first.includes(name), `the first call lacks ${name}`);
  assert.ok(first.includes('load_tools') && first.includes('training_summary') && first.includes('task'));
  assert.deepEqual(second, first, 'the list does not change between rounds without load_tools');
  assert.deepEqual(third.slice(0, first.length), first, 'the core keeps its place, so the cached prefix holds');
  assert.deepEqual(third.slice(first.length), ['planning_options', 'propose_plan', 'make_exercise']);
  assert.ok(result.effects.plan, 'the loaded tool runs as usual');
  assert.deepEqual(result.kits, { start: [], loaded: ['planning'] });
  assert.deepEqual(result.effects.activeContext?.kits, [{ name: 'planning', turnsLeft: 3 }]);

  // Next turn: planning is loaded from the first call, with no cue in the message.
  const next = new ScriptedModel([new AIMessage('Fine.')]);
  const two = await chatTurn(next, 'Thanks!', { ...context, now: context.now + 60_000, activeContext: result.effects.activeContext });
  assert.ok(next.boundTools[0].includes('propose_plan'));
  assert.deepEqual(two.kits, { start: ['planning'], loaded: [] });
  assert.deepEqual(two.effects.activeContext?.kits, [{ name: 'planning', turnsLeft: 2 }]);
});

test('a kit tool called before it is loaded runs if its arguments parse, and a bad call is an error the turn survives', async () => {
  const thinker = new ScriptedModel([
    call('record_bodyweight', { kg: 'eighty' }),
    call('record_bodyweight', { kg: 80, unit: 'kg' }),
    call('load_tools', { names: ['no_such_kit', 'show_widget'] }),
    new AIMessage('Logged 80 kg.'),
  ]);
  const result = await chatTurn(thinker, 'Morning!');
  assert.ok(!thinker.boundTools[0].includes('record_bodyweight'));
  assert.ok(thinker.boundTools[1].includes('record_bodyweight'), 'the bad call loaded its kit, so the schema is there to fix it');
  assert.deepEqual(result.effects.bodyweight, { kg: 80 });
  const answers = thinker.seen[3].map(message => textOf(message.content)).join('\n');
  assert.match(answers, /cards already loaded/);
  assert.match(answers, /Not available here: no_such_kit/);
  assert.deepEqual(result.kits, { start: [], loaded: ['cards'] });
});

test('a skill read loads the kit its procedure ends in', async () => {
  const thinker = new ScriptedModel([call('read_skill', { name: 'planning-a-block' }), new AIMessage('Plan it.')]);
  const result = await chatTurn(thinker, 'Morning!');
  assert.ok(!thinker.boundTools[0].includes('propose_plan'));
  assert.ok(thinker.boundTools[1].includes('propose_plan'));
  // Kept by the skill (mounted for three turns), not as a used kit.
  assert.equal(result.effects.activeContext?.kits, undefined);
  assert.deepEqual(result.effects.activeContext?.mountedSkills, [{ name: 'planning-a-block' }]);
});

test('a kit loaded before think_harder stays loaded for the Thinking thinker', async () => {
  const { fast, thinking, models } = modeModels();
  fast.thinker = new ScriptedModel([new AIMessage({ content: '', tool_calls: [
    { id: 'a', name: 'think_harder', args: { reason: 'a block' }, type: 'tool_call' },
    { id: 'b', name: 'load_tools', args: { names: ['propose_commitment'] }, type: 'tool_call' },
  ] })]);
  thinking.thinker = new ScriptedModel([new AIMessage('Brief.')]);
  models.thinker = { primary: { model: 'scripted', instance: fast.thinker } };
  models.thinking.thinker = { primary: { model: 'scripted', instance: thinking.thinker } };
  const result = await runCoachTurn({ surface: 'chat', context, message: 'Morning!', ports: ports(), models, tracer: noopTracer(), reactionAllowed: true, deadlineAt: Date.now() + 120_000, thinkingDeadlineAt: Date.now() + 200_000 });
  assert.equal(result.thinking?.escalatedFor, 'a block');
  assert.ok(!fast.thinker.boundTools[0].includes('propose_commitment'));
  assert.ok(thinking.thinker.boundTools[0].includes('propose_commitment'));
  assert.ok(thinking.thinker.boundTools[0].includes('think_harder'), 'the list keeps its shape after escalating');
});

test('a workout turn always carries its swap kit and offers the cards kit to load', async () => {
  const thinker = new ScriptedModel([new AIMessage('Brief.')]);
  await turn('workout', thinker, new ScriptedModel([new AIMessage('Keep going.')]));
  const tools = thinker.boundTools[0];
  assert.ok(tools.includes('workout_options') && tools.includes('propose_workout_change'));
  const index = thinker.descriptions.get('load_tools') ?? '';
  assert.match(index, /cards: show_widget/);
  assert.doesNotMatch(index, /workout:|planning|background/);
});
