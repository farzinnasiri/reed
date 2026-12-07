import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { engineModelRoles, hasApiKeyForModel } from '../reed-engine';
import { loadPersonaBackend } from './backend';
import { allCases, pendingFlaggedFiles } from './cases';
import { judgeModels } from './judge';
import { PERSONAS } from './personas';
import { evalContext, evalPorts } from './ports';
import { report, summarize, transcript } from './report';
import { runCase } from './run-case';
import type { CaseResult, EvalCase, RunSummary } from './types';

// pnpm run evals [-- --case <id,...>] [--persona john|alex] [--label name] [--concurrency 4] [--no-judge] [--dry-run]
//
// Runs the real coach turn against the persona snapshots and writes evals/runs/<time>-<label>/.
// Needs OPENROUTER_API_KEY in the environment (except --dry-run). Nothing is written to any
// Convex deployment, and no traces go to PostHog.

const USAGE = 'Usage: pnpm run evals [-- --case <id,...>] [--persona john|alex] [--label <name>] [--concurrency <n>] [--no-judge] [--dry-run]';

function options() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      case: { type: 'string', multiple: true },
      persona: { type: 'string' },
      label: { type: 'string', default: 'run' },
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
  return {
    caseIds: (values.case ?? []).flatMap(value => value.split(',')).map(value => value.trim()).filter(Boolean),
    persona: values.persona,
    label: values.label,
    concurrency,
    judge: !values['no-judge'],
    dryRun: values['dry-run'],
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

async function dryRun(cases: EvalCase[]) {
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
    console.log(`ok  ${evalCase.id.padEnd(36)} ${evalCase.turns.length} turn${evalCase.turns.length === 1 ? ' ' : 's'}  ${context.momentum[0] ?? ''}  notes ${context.memory.notes.length}, history ${context.recentMessages.length}`);
  }
  console.log(`\nDry run passed: ${cases.length} cases, no model calls.`);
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
  if (opts.dryRun) return await dryRun(cases);

  const roles = engineModelRoles();
  const models = { thinker: roles.thinker, analyst: roles.analyst, researcher: roles.researcher, voice: roles.voice };
  const judge = judgeModels();
  const needed = [...Object.values(models).map(pair => pair.primary.model), ...(opts.judge ? [judge.primary.model] : [])];
  const missing = needed.filter(model => !hasApiKeyForModel(model));
  if (missing.length) throw new Error(`No API key for ${[...new Set(missing)].join(', ')}. Set OPENROUTER_API_KEY in the environment (or use --dry-run).`);

  const startedAt = new Date();
  const dir = join(__dirname, 'runs', `${startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${opts.label}`);
  console.log(`Running ${cases.length} cases, ${opts.concurrency} at a time${opts.judge ? `, judged by ${judge.primary.model}` : ''}.`);
  let done = 0;
  const results: CaseResult[] = await pool(cases, opts.concurrency, async evalCase => {
    const result = await runCase(evalCase, { models, judge: opts.judge, judgeModels: judge });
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
    models: Object.fromEntries(Object.entries(models).map(([role, pair]) => [role, `${pair.primary.model}${pair.primary.reasoningEffort ? ` (${pair.primary.reasoningEffort})` : ''}`])),
    judgeModel: opts.judge ? judge.primary.model : null,
    options: { concurrency: opts.concurrency, judge: opts.judge, filters: [...opts.caseIds, ...(opts.persona ? [`persona:${opts.persona}`] : [])] },
    totals: summarize(results),
    cases: results,
  };
  mkdirSync(join(dir, 'transcripts'), { recursive: true });
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(dir, 'report.md'), report(summary));
  for (const result of results) writeFileSync(join(dir, 'transcripts', `${result.id}.md`), transcript(result));
  console.log(`\n${report(summary).split('\n').slice(4, 10).join('\n')}\n\nWrote ${dir}`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
