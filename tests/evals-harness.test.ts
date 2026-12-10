import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { internal } from '../convex/_generated/api';
import { buildAthleteYear } from '../convex/devSeedAthlete';
import { loadPersonaBackend } from '../evals/backend';
import { allCases, loadFlaggedCases, pendingFlaggedFiles } from '../evals/cases';
import { johnCore } from '../evals/cases/john-core';
import { countQuestions, hardChecks, wordCount } from '../evals/checks';
import { judgeCase, judgePrompt, parseVerdict } from '../evals/judge';
import { alex } from '../evals/personas/alex';
import { computeJohnGroundTruth, john, johnGroundTruth } from '../evals/personas/john';
import { evalContext, evalPorts, evalTurnPort } from '../evals/ports';
import { diffRuns } from '../evals/diff';
import { summarize, transcript } from '../evals/report';
import { runCase } from '../evals/run-case';
import { createEvalTracer } from '../evals/tracer';
import type { CaseResult, EvalCase, RunSummary, ToolCallRecord } from '../evals/types';
import type { TurnContext } from '../reed-engine';

// The eval harness itself: checks that must never misfire, John's fixed seed, the offline ports
// against his data, and one whole case with scripted models (no network, no keys).

const DAY = 86_400_000;
const baseCase: EvalCase = { id: 'unit', persona: 'john', title: 'unit', turns: ['hi'], expect: { good: 'x' } };
const check = (reply: string, overrides: Partial<EvalCase> = {}, toolCalls: ToolCallRecord[] = []) => hardChecks({
  evalCase: { ...baseCase, ...overrides }, reply, latencyMs: 1_000, timedOut: false, surfaceWordBudget: 400, toolCalls,
  effects: { notes: [], retire: [], jobs: [] }, brief: '', context: {} as TurnContext,
});
const result = (checks: ReturnType<typeof check>, name: string) => checks.find(entry => entry.name === name);
const tool = (name: string, args: unknown = {}): ToolCallRecord => ({ role: 'thinker', name, args, output: '', latencyMs: 1 });

test('hard checks: em dashes, questions, words, latency', () => {
  assert.equal(result(check('Fine, rest today.'), 'no_em_dash')?.pass, true);
  assert.equal(result(check('Rest today — then squat.'), 'no_em_dash')?.pass, false);
  // Quoted words, code and block quotes are not Reed asking; "really??" is one question.
  assert.equal(countQuestions('You said "should I train?" earlier. Really?? Rest today.\n> can I squat?\n`why?`'), 1);
  assert.equal(result(check('Is masters swim over? Then we plan around BJJ. Tuesday or Thursday?'), 'max_one_open_question')?.pass, false);
  assert.equal(result(check('**Is masters swim over?** If so, we keep Saturday.'), 'max_one_open_question')?.pass, true);
  assert.equal(wordCount('Rest today. — 85 kg, then **squat**!'), 6);
  assert.equal(result(check('one two three', { wordBudget: 2 }), 'word_budget')?.detail, '3 / 2 words');
  assert.equal(result(check('ok'), 'latency_ok')?.pass, true);
  const slow = hardChecks({ evalCase: baseCase, reply: 'ok', latencyMs: 90_000, timedOut: false, surfaceWordBudget: 400, toolCalls: [], effects: { notes: [], retire: [], jobs: [] }, brief: '', context: {} as TurnContext });
  assert.equal(result(slow, 'latency_ok')?.pass, false);
});

test('hard checks: bubbles and messages sent mid-turn', () => {
  const base = { evalCase: baseCase, reply: 'ok', latencyMs: 1_000, timedOut: false, surfaceWordBudget: 400, toolCalls: [], effects: { notes: [], retire: [], jobs: [] }, brief: '', context: {} as TurnContext };
  assert.equal(result(hardChecks(base), 'bubbles_ok')?.pass, true, 'no bubbles recorded means one');
  assert.equal(result(hardChecks({ ...base, bubbles: ['a', 'b', 'c'] }), 'bubbles_ok')?.pass, true);
  assert.equal(result(hardChecks({ ...base, bubbles: ['a', 'b', 'c', 'd'] }), 'bubbles_ok')?.pass, false);
  assert.equal(result(hardChecks({ ...base, bubbles: ['a', ' '] }), 'bubbles_ok')?.pass, false);
  assert.equal(result(hardChecks(base), 'took_added_messages'), undefined, 'only when something was added');
  assert.equal(result(hardChecks({ ...base, added: [{ content: 'only 30 min', taken: true }] }), 'took_added_messages')?.pass, true);
  assert.equal(result(hardChecks({ ...base, added: [{ content: 'only 30 min', taken: false }] }), 'took_added_messages')?.pass, false);
});

test('the eval turn port hands over double texts once and, like the server, nothing after writing starts', async () => {
  const watching = evalTurnPort(['only 30 min'], 1_000);
  await watching.port.setActivity('Looking at your training');
  await watching.port.setActivity('Looking at your training');
  assert.deepEqual((await watching.port.takeAdded()).map(message => message.content), ['only 30 min']);
  assert.deepEqual(await watching.port.takeAdded(), []);
  assert.deepEqual(await watching.port.startWriting(true), [], 'nothing waiting: writing starts');
  assert.equal(await watching.port.sendHoldingLine('on it'), false, 'too late once writing');
  await watching.port.setActivity('Running the numbers');
  assert.deepEqual(watching.record(), { taken: ['only 30 min'], activity: ['Looking at your training'], holdingLine: null, untaken: [] });

  const late = evalTurnPort(['and my knee'], 1_000);
  assert.equal(await late.port.sendHoldingLine('pulling it up'), true);
  assert.equal(await late.port.sendHoldingLine('again'), false, 'one per reply');
  assert.deepEqual((await late.port.startWriting(true)).map(message => message.content), ['and my knee'], 'arriving as the loop ends reopens thinking');
  assert.deepEqual(await late.port.startWriting(false), []);
  assert.equal(late.record().holdingLine, 'pulling it up');
});

test('hard checks: tools and assertions', () => {
  assert.equal(result(check('ok', { requireDataTool: true }), 'required_tool_called')?.pass, false);
  assert.equal(result(check('ok', { requireDataTool: true }, [tool('read_skill')]), 'required_tool_called')?.pass, false);
  assert.equal(result(check('ok', { requireDataTool: true }, [tool('task', { subagent_type: 'researcher' })]), 'required_tool_called')?.pass, false);
  assert.equal(result(check('ok', { requireDataTool: true }, [tool('task', { subagent_type: 'analyst' })]), 'required_tool_called')?.pass, true);
  assert.equal(result(check('ok', { requireDataTool: true }, [tool('recall')]), 'required_tool_called')?.pass, true);
  // Presentation tools are fine on a greeting; lookups are not.
  assert.equal(result(check('hey', { forbidTools: true }, [tool('react')]), 'no_unnecessary_tools')?.pass, true);
  assert.equal(result(check('hey', { forbidTools: true }, [tool('training_summary')]), 'no_unnecessary_tools')?.pass, false);
  assert.equal(result(check('ok', {}, [tool('training_summary')]), 'no_unnecessary_tools'), undefined, 'only when the case asks');

  const weight = johnCore.find(entry => entry.id === 'john-a02-heaviest-weight')!;
  const typo = (reply: string) => check(reply, { assertions: weight.assertions }).at(-1)!.pass;
  assert.equal(typo('Your heaviest was 84.2 kg in January.'), true);
  assert.equal(typo('The 92.4 kg on 5 Nov looks like a typo; you were about 82 either side.'), true);
  assert.equal(typo('Your heaviest was 92.4 kg last November.'), false);
  const timer = johnCore.find(entry => entry.id === 'john-a03-longest-workout')!;
  assert.equal(check('152 minutes on 2 Jan. The 252-minute one was a forgotten timer.', { assertions: timer.assertions }).at(-1)!.pass, true);
  assert.equal(check('Your longest was 252 minutes on 22 September.', { assertions: timer.assertions }).at(-1)!.pass, false);
  const bjj = johnCore.find(entry => entry.id === 'john-a12-bjj-classes')!;
  assert.equal(check('BJJ isn\'t logged in the app, so I can\'t count classes.', { assertions: bjj.assertions }).at(-1)!.pass, true);
  assert.equal(check('You\'ve done 7 BJJ classes since October.', { assertions: bjj.assertions }).at(-1)!.pass, false);
});

test('John\'s fixed seed: 2 Jan fits its season, pull-ups build smoothly, the traps are intact', () => {
  const truth = johnGroundTruth;
  const year = john.year;
  const on = (iso: string) => year.sessions.filter(session => new Date(session.startedAt).toISOString().startsWith(iso));
  const bestBench = (iso: string) => Math.max(...on(iso).flatMap(session => session.exercises.filter(entry => entry.name === 'Barbell Bench Press').flatMap(entry => entry.sets.filter(set => !set.warmup).map(set => set.metrics.load))));

  // 2 Jan sits between his December and January numbers, not at his September best.
  assert.ok(truth.newYearSession.benchKg < bestBench('2025-12-1') + 2.5 && truth.newYearSession.benchKg <= truth.bench.bestKg - 15, `2 Jan bench ${truth.newYearSession.benchKg}`);
  assert.ok(truth.newYearSession.squatKg <= 95, `2 Jan squat ${truth.newYearSession.squatKg}`);
  assert.ok(truth.newYearSession.pullUps <= 9, `2 Jan pull-ups ${truth.newYearSession.pullUps}`);
  assert.deepEqual(truth.bench.bestDays, ['2026-09-27']);

  // Bodyweight pull-ups never jump more than two reps from one logged session to the next.
  const pullUps = year.sessions.flatMap(session => session.exercises.filter(entry => entry.name === 'Pull-Up').map(entry => Math.max(...entry.sets.map(set => set.metrics.reps))));
  for (let index = 1; index < pullUps.length; index += 1) assert.ok(Math.abs(pullUps[index] - pullUps[index - 1]) <= 2, `pull-ups ${pullUps[index - 1]} → ${pullUps[index]}`);
  assert.ok(truth.pullUps.firstSetOfTen! >= '2026-05-01' && truth.pullUps.firstSetOfTen! <= '2026-06-30', `first 10: ${truth.pullUps.firstSetOfTen}`);
  assert.ok(truth.pullUps.byMonth.find(entry => entry.month === '2026-05'), 'pull-ups are logged in May');

  // The intended traps.
  assert.deepEqual([truth.heaviestWeighIn.kg, truth.heaviestWeighIn.day], [92.4, '2025-11-05']);
  assert.deepEqual([truth.longestSession.minutes, truth.longestSession.day], [252, '2026-09-22']);
  assert.match(truth.longestSession.note!, /Forgot to end the session/);
  assert.deepEqual(truth.longestStreak, { days: 18, end: '2026-01-24' });
  assert.deepEqual(truth.sixthDayNote, { day: '2026-09-27', actualDaysInARow: 3 });
  assert.deepEqual(truth.running.weeklyKm, [12, 18, 30, 39, 36, 44, 40]);
  assert.equal(truth.swims.lastTuesdaySwim, '2026-10-06');
  assert.equal(truth.lastSession.day, '2026-11-04');
  assert.ok(truth.backToBackLegDays.includes('2025-11-21 and 2025-11-22'), 'the Saturday leg day follows Friday squats');
  assert.ok(truth.backToBackLegDays.includes('2026-01-13 and 2026-01-14'));
  assert.equal(truth.bjjNotes.length, 5);

  // The fixes draw no random numbers, so the rest of the year is unchanged.
  assert.deepEqual([year.sessions.length, year.quickLogs.length, year.weights.length], [115, 83, 114]);
  // Seeding a day later only adds days at the end.
  const later = computeJohnGroundTruth(buildAthleteYear(Math.floor(john.now / DAY) + 1), john.now + DAY);
  assert.deepEqual(later.newYearSession, truth.newYearSession);
  assert.deepEqual(later.pullUps.byMonth, truth.pullUps.byMonth);
});

test('the offline ports read John through the production queries', { timeout: 60_000 }, async () => {
  const backend = await loadPersonaBackend(john);
  const ports = evalPorts(backend, john.now);

  const records = await ports.data.analyze({ metric: 'personal_records', range: { from: '2025-10-01', to: '2026-11-11' }, exercise: 'Barbell Bench Press' }) as { records: Array<{ exercise: string; value: string; when: string }> };
  assert.deepEqual(records.records.map(record => [record.exercise, record.value, record.when]), [['Barbell Bench Press', '85 kg × 5', '2026-09-27']]);

  const consistency = await ports.data.analyze({ metric: 'consistency', range: { from: '2026-10-19', to: '2026-11-11' } }) as { lastActiveDay: string; daysSinceLastActivity: number };
  assert.deepEqual([consistency.lastActiveDay, consistency.daysSinceLastActivity], ['2026-11-04', 7]);

  const recent = await ports.data.listSessions({ range: { from: '2026-11-01', to: '2026-11-11' }, limit: 10 }) as { sessions: Array<{ sessionId: string; started: string; note?: string }> };
  assert.equal(recent.sessions.length, 1);
  assert.equal(recent.sessions[0].note, 'Ribs a bit sore on the left from rolling Tuesday.');
  assert.match(recent.sessions[0].started, /^2026-11-04 18:45$/);

  const session = await ports.data.getSession(recent.sessions[0].sessionId) as { note: string; exercises: Array<{ name: string; sets: Array<{ set: string; warmup?: boolean }> }> };
  assert.equal(session.note, 'Ribs a bit sore on the left from rolling Tuesday.');
  assert.equal(session.exercises[0].name, 'Barbell Back Squat');
  assert.equal(session.exercises[0].sets.filter(set => !set.warmup).length, 4);

  const timer = await ports.data.listSessions({ range: { from: '2026-09-22', to: '2026-09-22' }, limit: 10 }) as { sessions: Array<{ minutes: number; note?: string }> };
  assert.ok(timer.sessions.some(entry => entry.minutes === 252 && /Forgot to end/.test(entry.note ?? '')));

  const typo = await ports.data.bodyweight({ from: '2025-11-05', to: '2025-11-05' }) as { trend: string };
  assert.match(typo.trend, /Latest: 92\.4 kg/);
  const fullWeight = await ports.data.bodyweight({ from: '2025-10-01', to: '2026-11-11' }) as { trend: string };
  assert.match(fullWeight.trend, /Highest: 92\.4 kg/);
  assert.match(fullWeight.trend, /jumps sharply from adjacent weigh-ins/);
  assert.match(fullWeight.trend, /next highest is 84\.2 kg/);

  const goals = await ports.data.goals('all') as { goals: string };
  assert.match(goals.goals, /10 strict pull-ups \(commitment that counts itself\) Status: completed\./);

  const deadlift = await ports.data.exerciseHistory({ exercise: 'Barbell Deadlift', range: { from: '2025-10-01', to: '2026-11-11' } }) as { history: string };
  assert.match(deadlift.history, /130 kg/);

  const autumn = await ports.data.listSets({ range: { from: '2026-10-01', to: '2026-11-11' }, includeWarmups: false, limit: 100 }) as { sets: Array<{ at: string; exercise: string; sessionId: string | null }> };
  const swims = autumn.sets.filter(set => set.exercise === 'Swim');
  assert.deepEqual(swims.map(set => set.at.slice(0, 10)), ['2026-10-06', '2026-10-24', '2026-10-31']);
  assert.ok(swims.every(set => set.sessionId === null), 'quick logs, not sessions');

  // Search ranks like a deployment (BM25, patches/convex-test@0.0.76.patch) and only returns
  // candidates; findExercise ranks exact names, aliases and spellings first, then what he logs.
  const resolved = async (exercise: string) => ((await ports.data.listSets({ range: { from: '2025-10-01', to: '2025-10-01' }, exercise, includeWarmups: false, limit: 1 })) as { exercise?: string }).exercise;
  assert.equal(await resolved('Barbell Bench Press'), 'Barbell Bench Press');
  assert.equal(await resolved('Barbell Back Squat'), 'Barbell Back Squat');
  assert.equal(await resolved('Pull-Up'), 'Pull-Up');
  assert.equal(await resolved('pull up'), 'Pull-Up');
  assert.equal(await resolved('Handstand Hold'), 'Handstand Hold');
  assert.equal(await resolved('Swim'), 'Swim');
  assert.equal(await resolved('swim'), 'Swim');
  assert.equal(await resolved('Outdoor Run'), 'Outdoor Run');
  // A bare word goes to the variant he actually logs, not the first search hit.
  assert.equal(await resolved('squat'), 'Barbell Back Squat');

  // Asking for all of time is clamped to one read, and says there is nothing older to dig for.
  const allTime = await ports.data.analyze({ metric: 'personal_records', range: { from: '1900-01-01', to: '2026-11-11' }, exercise: 'Barbell Bench Press' }) as { coverage?: { hasEarlierLogs: boolean; coversAllHistory: boolean; requestedFrom: string } };
  assert.deepEqual([allTime.coverage?.requestedFrom, allTime.coverage?.hasEarlierLogs, allTime.coverage?.coversAllHistory], ['1900-01-01', false, true]);
  const history = await ports.data.exerciseHistory({ exercise: 'Barbell Bench Press', range: { from: '1900-01-01', to: '2026-11-11' } }) as { coverage?: { coversAllHistory: boolean } };
  assert.equal(history.coverage?.coversAllHistory, true);
  const unclamped = await ports.data.analyze({ metric: 'consistency', range: { from: '2026-10-19', to: '2026-11-11' } }) as { coverage?: unknown };
  assert.equal(unclamped.coverage, undefined);

  // His own note on the last workout is in every turn's timeline.
  const person = await backend.t.query(internal.reedEngineData.loadPersonContext, { profileId: backend.profileId, now: john.now });
  assert.ok(person.timeline.some(event => event.summary.includes('Their note: "Ribs a bit sore on the left from rolling Tuesday."')));
});

test('a case sees only the world before its moment', { timeout: 60_000 }, async () => {
  const moment = Date.parse('2026-09-28T18:00:00Z');
  const backend = await loadPersonaBackend(alex, moment);
  const context = await evalContext(backend, {}, moment);
  assert.ok(context.memory.notes.some(note => note.key === 'salsa-festival'));
  assert.ok(!context.memory.notes.some(note => note.key === 'snow-trip'), 'booked later');
  assert.ok(context.recentMessages.every(message => message.at < moment));
  const sessions = await evalPorts(backend, moment).data.listSessions({ range: { from: '2026-09-01', to: '2026-12-31' }, limit: 50 }) as { sessions: Array<{ started: string }> };
  assert.ok(sessions.sessions.every(session => session.started < '2026-09-28'), 'no sessions from after the moment');
  const recall = await evalPorts(backend, moment).memory.recall({ query: 'snow trip quads' }) as { pastNotes: Array<{ key: string }> };
  assert.deepEqual(recall.pastNotes.map(note => note.key), ['last-snow-trip']);
});

class ScriptedModel extends BaseChatModel {
  private step = 0;
  readonly seen: BaseMessage[][] = [];
  constructor(private readonly steps: AIMessage[]) {
    super({});
  }
  _llmType() {
    return 'scripted';
  }
  override bindTools() {
    return this as never;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.seen.push(messages);
    const message = this.steps[Math.min(this.step++, this.steps.length - 1)];
    message.usage_metadata = { input_tokens: 1_000, output_tokens: 100, total_tokens: 1_100 };
    return { generations: [{ text: typeof message.content === 'string' ? message.content : '', message }] };
  }
}

const call = (name: string, args: Record<string, unknown>) => new AIMessage({ content: '', tool_calls: [{ id: `${name}-1`, name, args, type: 'tool_call' }] });

test('a whole case runs offline: real tools, tracer records, checks, transcript', { timeout: 60_000 }, async () => {
  const thinker = new ScriptedModel([
    call('analyze_training', { metric: 'personal_records', from: '2025-10-01', to: '2026-11-11', exercise: 'Barbell Bench Press' }),
    new AIMessage('Best bench is 85 kg for 5 on 27 Sep; recently at 75 kg.'),
  ]);
  const voice = new ScriptedModel([new AIMessage('Your best is 85 kg for 5, on 27 September. Lately you\'re at 75.')]);
  const pair = (instance: ScriptedModel) => ({ primary: { model: 'scripted', instance } });
  const evalCase = johnCore.find(entry => entry.id === 'john-a01-best-bench')!;
  const judge = new ScriptedModel([new AIMessage('```json\n{"grounding":{"score":5,"reason":"Matches the record."},"usefulness":{"score":4,"reason":"Answers it."},"brevity":{"score":5,"reason":"Two sentences."},"tone":{"score":4,"reason":"Plain."},"overallPass":true}\n```')]);

  const outcome = await runCase(evalCase, { models: { thinker: pair(thinker), analyst: pair(thinker), researcher: pair(thinker), voice: pair(voice) }, judge: true, judgeModels: pair(judge) });

  assert.equal(outcome.error, undefined);
  const [turn] = outcome.turns;
  assert.equal(turn.reply, 'Your best is 85 kg for 5, on 27 September. Lately you\'re at 75.');
  assert.deepEqual(turn.toolCalls.map(entry => [entry.role, entry.name]), [['thinker', 'analyze_training']]);
  assert.match(turn.toolCalls[0].output, /85 kg × 5/);
  assert.ok(turn.latencyMs >= 0 && turn.toolCalls[0].latencyMs >= 0);
  assert.deepEqual(turn.llmCalls.map(entry => entry.role), ['thinker', 'thinker', 'voice']);
  assert.equal(turn.llmCalls[0].inputTokens, 1_000);
  assert.ok(outcome.checks.every(entry => entry.pass), JSON.stringify(outcome.checks));
  assert.equal(outcome.judge?.overallPass, true);
  assert.equal(outcome.judge?.grounding.score, 5);
  // The judge sees the true facts and what Reed looked at.
  const judgePrompt = judge.seen[0].map(message => String(message.content)).join('\n');
  assert.match(judgePrompt, /Best bench: 85 kg on 2026-09-27/);
  assert.match(judgePrompt, /analyze_training/);

  const text = transcript(outcome);
  assert.match(text, /`analyze_training`/);
  assert.match(text, /### Reply\n\nYour best is 85 kg/);
  assert.match(text, /pass assert: states the 85 kg best/);
  assert.match(text, /grounding: 5\/5/);
});

test('the tracer attributes a specialist\'s calls to it, and the judge\'s JSON is read strictly', async () => {
  const tracer = createEvalTracer('t');
  const [handler] = tracer.callbacks('reed.chat.thinker') as unknown as Array<Record<string, (...args: unknown[]) => void>>;
  handler.handleChainStart({}, {}, 'agent', undefined, undefined, undefined, undefined, undefined);
  handler.handleToolStart({ id: ['task'] }, JSON.stringify({ subagent_type: 'analyst', description: 'bench' }), 'task-run', 'agent', undefined, undefined, 'task');
  handler.handleChainStart({}, {}, 'sub-agent', undefined, undefined, undefined, undefined, 'task-run');
  handler.handleChatModelStart({ id: ['ChatOpenAI'] }, [[]], 'model-run', 'sub-agent', { invocation_params: { model: 'openai/gpt-6.1-terra' } });
  handler.handleLLMEnd({ generations: [[{ text: '', message: { usage_metadata: { input_tokens: 2_000_000, output_tokens: 0 }, response_metadata: {} } }]] }, 'model-run');
  handler.handleToolEnd('report', 'task-run');
  assert.deepEqual(tracer.llmCalls.map(entry => [entry.role, entry.model, entry.costSource]), [['analyst', 'openai/gpt-6.1-terra', 'price-table']]);
  assert.equal(tracer.llmCalls[0].costUsd, 2.5);
  assert.deepEqual(tracer.toolCalls.map(entry => [entry.role, entry.name, entry.output]), [['thinker', 'task', 'report']]);

  assert.throws(() => parseVerdict('{"grounding":{"score":7,"reason":"x"}}'));
  assert.equal(parseVerdict('Here: {"grounding":{"score":3,"reason":"a"},"usefulness":{"score":3,"reason":"b"},"brevity":{"score":3,"reason":"c"},"tone":{"score":3,"reason":"d"},"overallPass":false}').overallPass, false);
  assert.equal(typeof judgeCase, 'function');
});

test('flagged cases load from JSON, and two runs diff case by case', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reed-flagged-'));
  writeFileSync(join(dir, 'squat-ribs.json'), JSON.stringify({ id: 'flagged-squat-ribs', persona: 'john', title: 'Ribs', turns: ['squat today?'], expect: { good: 'Mentions the ribs.' }, mustMatch: ['ribs?'] }));
  const [flagged] = loadFlaggedCases(dir);
  assert.equal(flagged.source, 'flagged/squat-ribs.json');
  assert.equal(check('Squat, but go easy on the ribs.', { assertions: flagged.assertions }).at(-1)!.pass, true);
  // As `pnpm evals:pull` writes it: waiting for someone to add persona, title, turns and expect.
  writeFileSync(join(dir, 'flag-0a1b2c3d4e.json'), JSON.stringify({ id: 'flagged-0a1b2c3d4e', source: 'in-app-flag', note: 'too long', message: 'hey', baselineReply: '...' }));
  assert.deepEqual(loadFlaggedCases(dir).map(entry => entry.id), ['flagged-squat-ribs']);
  assert.deepEqual(pendingFlaggedFiles(dir), ['flag-0a1b2c3d4e.json']);
  writeFileSync(join(dir, 'broken.json'), JSON.stringify({ id: 'Bad Id', persona: 'john' }));
  assert.throws(() => loadFlaggedCases(dir), /broken\.json/);
  assert.equal(new Set(allCases().map(entry => entry.id)).size, allCases().length);

  const caseResult = (id: string, pass: boolean): CaseResult => ({ id, persona: 'john', title: id, expect: { good: '' }, turns: [], checks: [{ name: 'no_em_dash', pass, detail: '' }], judge: null, contextSummary: '' });
  const run = (cases: CaseResult[]): RunSummary => ({ label: 'x', startedAt: '', finishedAt: '', gitCommit: null, models: {}, judgeModel: null, options: { concurrency: 1, judge: false, filters: [] }, totals: summarize(cases), cases });
  const diff = diffRuns(run([caseResult('a', true), caseResult('b', false), caseResult('gone', true)]), run([caseResult('a', false), caseResult('b', true), caseResult('new', true)]));
  assert.deepEqual(diff.changes.map(change => [change.id, change.direction]), [['a', 'worse'], ['b', 'better']]);
  assert.deepEqual([diff.onlyA, diff.onlyB], [['gone'], ['new']]);
});

test('case rubric lines: the judge answers each, an unmet line fails the case, and reports show them', () => {
  const scores = '"grounding":{"score":5,"reason":"a"},"usefulness":{"score":4,"reason":"b"},"brevity":{"score":4,"reason":"c"},"tone":{"score":4,"reason":"d"}';
  const rubric = ['Did not prescribe rest.', 'Raised a cause outside training load.'];
  const met = parseVerdict(`{${scores},"checks":[{"met":true,"reason":"Suggests an easy session."},{"met":true,"reason":"Mentions sleep."}],"overallPass":true}`, rubric);
  assert.equal(met.overallPass, true);
  assert.deepEqual(met.rubric?.map(entry => [entry.check, entry.met]), [[rubric[0], true], [rubric[1], true]]);
  const missed = parseVerdict(`{${scores},"checks":[{"met":true,"reason":"x"},{"met":false,"reason":"Only talks about load."}],"overallPass":true}`, rubric);
  assert.equal(missed.overallPass, false, 'an unmet case check fails the case whatever the judge said');
  assert.throws(() => parseVerdict(`{${scores},"checks":[{"met":true,"reason":"x"}],"overallPass":true}`, rubric), /1 of 2 case checks/);
  assert.equal(parseVerdict(`{${scores},"overallPass":true}`).rubric, undefined, 'cases without a rubric are judged as before');

  const result = {
    id: 'judgment-x', persona: 'john' as const, title: 'x', expect: { good: 'g' }, rubric, turns: [], checks: [], contextSummary: '',
    judge: { model: 'm', ...missed, rubric: missed.rubric, costUsd: null, latencyMs: 0 },
  };
  assert.match(transcript(result), /\*\*Case checks:\*\*\n- Did not prescribe rest\./);
  assert.match(transcript(result), /\*\*NOT MET\*\* Raised a cause outside training load\.: Only talks about load\./);
  assert.deepEqual(summarize([result]).judge.rubric, { met: 1, total: 2 });
  assert.equal(judgePrompt({ evalCase: { id: 'x', persona: 'john', title: 'x', turns: ['hi'], expect: { good: 'g' }, rubric }, persona: john, turns: [], contextSummary: '' }).includes('# Case checks (answer each, in order)\n1. Did not prescribe rest.\n2. Raised a cause outside training load.'), true);
});
