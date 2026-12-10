import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { engineModelRoles, hasApiKeyForModel, thinkingModelRoles, type ReplyMode } from '../reed-engine';
import { THINKING_VOICE_MODEL } from '../reed-engine/models/roles';
import { loadPersonaBackend } from './backend';
import { allCases, pendingFlaggedFiles } from './cases';
import { judgeModels } from './judge';
import { PERSONAS } from './personas';
import { evalContext, evalPorts } from './ports';
import { report, summarize, transcript } from './report';
import { runCase } from './run-case';
import { SCRIPTED_THINKING_VOICE_REPLY, SCRIPTED_VOICE_REPLY, scriptedModels } from './scripted-model';
import { turnAdded, turnMessage, type CaseResult, type EvalCase, type RunSummary } from './types';

// pnpm run evals [-- --case <id,...>] [--persona john|alex] [--label name] [--mode fast|thinking] [--concurrency 4] [--no-judge] [--dry-run]
//
// Runs the real coach turn against the persona snapshots and writes evals/runs/<time>-<label>/.
// Needs OPENROUTER_API_KEY in the environment (except --dry-run). Nothing is written to any
// Convex deployment, and no traces go to PostHog.

const USAGE = 'Usage: pnpm run evals [-- --case <id,...>] [--persona john|alex] [--label <name>] [--mode fast|thinking] [--concurrency <n>] [--no-judge] [--dry-run]';

function options() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      case: { type: 'string', multiple: true },
      persona: { type: 'string' },
      label: { type: 'string', default: 'run' },
      mode: { type: 'string', default: 'fast' },
      concurrency: { type: 'string', default: '4' },
      'no-judge': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const concurrency = Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(`--concurrency must be a positive whole number. ${USAGE}`);
  if (values.persona && !(values.persona in PERSONAS)) throw new Error(`Unknown persona "${values.persona}". ${USAGE}`);
  if (!/^[\w-]+$/.test(values.label)) throw new Error('--label may only use letters, numbers, - and _.');
  if (values.mode !== 'fast' && values.mode !== 'thinking') throw new Error(`--mode is fast or thinking. ${USAGE}`);
  return {
    caseIds: (values.case ?? []).flatMap(value => value.split(',')).map(value => value.trim()).filter(Boolean),
    persona: values.persona,
    label: values.label,
    concurrency,
    judge: !values['no-judge'],
    dryRun: values['dry-run'],
    replyMode: values.mode as ReplyMode,
  };
}

function selectCases(caseIds: string[], persona?: string): EvalCase[] {
  const cases = allCases();
  const unknown = caseIds.filter(id => !cases.some(evalCase => evalCase.id === id || evalCase.id.startsWith(`${id}-`)));
  if (unknown.length) throw new Error(`No case matches ${unknown.join(', ')}.`);
  return cases.filter(evalCase => (!persona || evalCase.persona === persona) && (!caseIds.length || caseIds.some(id => evalCase.id === id || evalCase.id.startsWith(`${id}-`))));
}

/** Each persona moment once, before any case runs (see backend.ts). */
async function loadBackends(cases: EvalCase[]) {
  const started = Date.now();
  const moments = new Map(cases.map(evalCase => {
    const persona = PERSONAS[evalCase.persona];
    const now = evalCase.now ?? persona.now;
    return [`${persona.key}@${now}`, { persona, now }] as const;
  }));
  for (const { persona, now } of moments.values()) await loadPersonaBackend(persona, now);
  console.log(`Loaded ${moments.size} persona snapshot${moments.size === 1 ? '' : 's'} in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
}

async function dryRun(cases: EvalCase[], replyMode: ReplyMode) {
  const expectedVoice = replyMode === 'thinking' ? SCRIPTED_THINKING_VOICE_REPLY : SCRIPTED_VOICE_REPLY;
  for (const evalCase of cases) {
    const persona = PERSONAS[evalCase.persona];
    const now = evalCase.now ?? persona.now;
    const backend = await loadPersonaBackend(persona, now);
    const context = await evalContext(backend, evalCase, now);
    const ports = evalPorts(backend, now);
    const today = new Date(now).toISOString().slice(0, 10);
    const summary = await ports.data.summarize({ from: '2025-01-01', to: today }) as { summary?: string };
    if (!summary.summary) throw new Error(`${evalCase.id}: the training summary came back empty.`);
    if (!persona.facts.length) throw new Error(`${persona.key} has no facts for the judge.`);
    // The real coach turn and the whole harness, on scripted models: steering, bubbles, checks.
    const result = await runCase(evalCase, { models: scriptedModels(), judge: false, replyMode });
    if (result.error) throw new Error(`${evalCase.id}: the scripted turn failed: ${result.error}`);
    for (const [index, turn] of result.turns.entries()) {
      if (turn.reply !== expectedVoice.replace('\n---\n', '\n\n')) throw new Error(`${evalCase.id} turn ${index + 1}: a ${replyMode} turn was not written by the ${replyMode} voice.`);
      if (turn.thinking?.mode !== replyMode || turn.thinking.escalatedFor) throw new Error(`${evalCase.id} turn ${index + 1}: expected a ${replyMode} turn that did not escalate, got ${JSON.stringify(turn.thinking)}.`);
      if (turn.bubbles?.length !== 2) throw new Error(`${evalCase.id} turn ${index + 1}: expected the scripted reply as 2 bubbles, got ${turn.bubbles?.length ?? 'none'}.`);
      const added = turnAdded(evalCase.turns[index]);
      if (added.length && !turn.added?.every(item => item.taken)) throw new Error(`${evalCase.id} turn ${index + 1}: a message sent mid-turn was not taken into the reply.`);
    }
    const harness = result.checks.filter(check => /bubbles_ok|took_added_messages/.test(check.name));
    if (harness.some(check => !check.pass)) throw new Error(`${evalCase.id}: ${harness.filter(check => !check.pass).map(check => `${check.name} (${check.detail})`).join(', ')}`);
    const doubleTexts = evalCase.turns.reduce((total, turn) => total + turnAdded(turn).length, 0);
    console.log(`ok  ${evalCase.id.padEnd(36)} ${evalCase.turns.length} turn${evalCase.turns.length === 1 ? ' ' : 's'}${doubleTexts ? `, ${doubleTexts} mid-turn` : ''}  ${context.momentum[0] ?? ''}  notes ${context.memory.notes.length}, history ${context.recentMessages.length}`);
  }
  if (replyMode === 'fast') await dryRunEscalation(cases[0]);
  await dryRunKits(cases, replyMode);
  console.log(`\nDry run passed: ${cases.length} ${replyMode} cases through the real turn on scripted models, no network.`);
}

/** A Fast turn whose thinker calls think_harder: the rest runs as Thinking, written by the Thinking voice (Neon). */
async function dryRunEscalation(evalCase: EvalCase) {
  const result = await runCase({ ...evalCase, id: `${evalCase.id}-escalated`, turns: [turnMessage(evalCase.turns[0])] }, { models: scriptedModels({ escalate: true }), judge: false, replyMode: 'fast' });
  if (result.error) throw new Error(`escalation: the scripted turn failed: ${result.error}`);
  const [turn] = result.turns;
  if (turn.thinking?.mode !== 'fast' || turn.thinking.escalatedFor !== 'a hard question') throw new Error(`escalation: expected a Fast turn that escalated, got ${JSON.stringify(turn.thinking)}.`);
  const voices = turn.llmCalls.filter(call => call.role === 'voice').map(call => call.model);
  if (!voices.length || voices.some(model => model !== THINKING_VOICE_MODEL)) throw new Error(`escalation: the reply should be written by ${THINKING_VOICE_MODEL}, got ${voices.join(', ') || 'no voice call'}.`);
  if (!turn.toolCalls.some(call => call.name === 'think_harder')) throw new Error('escalation: think_harder was not recorded.');
  console.log(`ok  ${`${evalCase.id} (escalated)`.padEnd(36)} think_harder → Thinking thinker and ${THINKING_VOICE_MODEL}`);
}

/**
 * Tool kits through the real turn: a message whose words call for planning starts with that kit,
 * and a plain one starts with the core and loads it with load_tools, whose tool then runs.
 */
async function dryRunKits(cases: EvalCase[], replyMode: ReplyMode) {
  const base = cases.find(evalCase => evalCase.persona === 'john') ?? cases[0];
  const planned = await runCase({ ...base, id: `${base.id}-kit-routed`, turns: ['Help me plan my week with BJJ.'] }, { models: scriptedModels(), judge: false, replyMode });
  if (planned.error) throw new Error(`kits: the routed turn failed: ${planned.error}`);
  if (!planned.turns[0].kits?.start.includes('planning')) throw new Error(`kits: "plan my week" should start with the planning kit, got ${JSON.stringify(planned.turns[0].kits)}.`);
  console.log(`ok  ${`${base.id} (kit routed)`.padEnd(36)} "plan my week" → first call with ${planned.turns[0].kits.start.join(', ')}`);

  const loaded = await runCase({ ...base, id: `${base.id}-kit-loaded`, turns: ['hey'] }, { models: scriptedModels({ loadKit: { kit: 'planning', tool: 'planning_options' } }), judge: false, replyMode });
  if (loaded.error) throw new Error(`kits: the load_tools turn failed: ${loaded.error}`);
  const [turn] = loaded.turns;
  if (turn.kits?.start.length || turn.kits?.loaded.join() !== 'planning') throw new Error(`kits: expected the core first and planning loaded mid-turn, got ${JSON.stringify(turn.kits)}.`);
  const options = turn.toolCalls.find(call => call.name === 'planning_options');
  if (!options || options.error || /^Error/.test(options.output)) throw new Error(`kits: planning_options should run once loaded, got ${JSON.stringify(options ?? null)}.`);
  if (turn.effects.activeContext?.kits?.[0]?.name !== 'planning') throw new Error('kits: a loaded kit should stay for the next turns.');
  console.log(`ok  ${`${base.id} (kit loaded)`.padEnd(36)} "hey" → core only, load_tools planning → planning_options ran`);
}

async function pool<T, R>(items: T[], concurrency: number, run: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }));
  return results;
}

function gitCommit() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
  } catch {
    return null;
  }
}

async function main() {
  const opts = options();
  // Evals never send traces anywhere.
  delete process.env.POSTHOG_PROJECT_TOKEN;
  const cases = selectCases(opts.caseIds, opts.persona);
  if (!cases.length) throw new Error('No cases selected.');
  const pending = pendingFlaggedFiles();
  if (pending.length) console.log(`${pending.length} flagged repl${pending.length === 1 ? 'y' : 'ies'} in evals/cases/flagged/ still need persona, title, turns and expect before they run.`);
  await loadBackends(cases);
  if (opts.dryRun) return await dryRun(cases, opts.replyMode);

  const roles = engineModelRoles();
  const thinking = thinkingModelRoles();
  // The holding role too, so a slow turn sends its holding line as it would in the app. Fast
  // turns carry the Thinking set as well, for escalation.
  const models = { thinker: roles.thinker, analyst: roles.analyst, researcher: roles.researcher, voice: roles.voice, holding: roles.holding, thinking };
  const judge = judgeModels();
  const { thinking: _thinking, ...fastModels } = models;
  const needed = [...[...Object.values(fastModels), ...Object.values(thinking)].map(pair => pair.primary.model), ...(opts.judge ? [judge.primary.model] : [])];
  const missing = needed.filter(model => !hasApiKeyForModel(model));
  if (missing.length) throw new Error(`No API key for ${[...new Set(missing)].join(', ')}. Set OPENROUTER_API_KEY in the environment (or use --dry-run).`);

  const startedAt = new Date();
  const dir = join(__dirname, 'runs', `${startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${opts.label}`);
  console.log(`Running ${cases.length} ${opts.replyMode} cases, ${opts.concurrency} at a time${opts.judge ? `, judged by ${judge.primary.model}` : ''}.`);
  let done = 0;
  const results: CaseResult[] = await pool(cases, opts.concurrency, async evalCase => {
    const result = await runCase(evalCase, { models, judge: opts.judge, judgeModels: judge, replyMode: opts.replyMode });
    done += 1;
    const failed = result.checks.filter(check => !check.pass).length;
    const seconds = result.turns.reduce((total, turn) => total + turn.latencyMs, 0) / 1000;
    console.log(`[${done}/${cases.length}] ${evalCase.id}: ${result.error ? `error: ${result.error}` : `${failed ? `${failed} check${failed === 1 ? '' : 's'} failed` : 'checks pass'}, ${seconds.toFixed(1)} s${result.judge ? `, judge ${result.judge.overallPass ? 'pass' : 'FAIL'}` : ''}`}`);
    return result;
  });

  const summary: RunSummary = {
    label: opts.label,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    gitCommit: gitCommit(),
    models: Object.fromEntries([...Object.entries(fastModels), ...Object.entries(thinking).map(([role, pair]) => [`thinking ${role}`, pair] as const)].map(([role, pair]) => [role, `${pair.primary.model}${pair.primary.reasoningEffort ? ` (${pair.primary.reasoningEffort})` : ''}`])),
    judgeModel: opts.judge ? judge.primary.model : null,
    options: { concurrency: opts.concurrency, judge: opts.judge, filters: [...opts.caseIds, ...(opts.persona ? [`persona:${opts.persona}`] : [])], replyMode: opts.replyMode },
    totals: summarize(results),
    cases: results,
  };
  mkdirSync(join(dir, 'transcripts'), { recursive: true });
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(dir, 'report.md'), report(summary));
  for (const result of results) writeFileSync(join(dir, 'transcripts', `${result.id}.md`), transcript(result));
  console.log(`\n${report(summary).split('\n').slice(4, 12).join('\n')}\n\nWrote ${dir}`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
