import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { summarize } from './report';
import type { CaseResult, RunSummary } from './types';

// pnpm run evals:diff <runA> <runB>
// Compares two runs (a run directory, its summary.json, or a name under evals/runs/): totals,
// then each case that got better or worse.

function load(ref: string): RunSummary {
  const candidates = [ref, join(__dirname, 'runs', ref), join(__dirname, 'baselines', ref)];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const file = statSync(candidate).isDirectory() ? join(candidate, 'summary.json') : candidate;
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as RunSummary;
  }
  throw new Error(`No run found at "${ref}".`);
}

const pct = (passed: number, total: number) => (total ? (passed / total) * 100 : null);
const fixed = (value: number | null, digits = 2) => (value === null ? 'n/a' : value.toFixed(digits));
const signed = (value: number | null, digits = 2, suffix = '') => (value === null ? '' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}${suffix}`);
const delta = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a);

export function diffRuns(a: RunSummary, b: RunSummary) {
  const rows: Array<[string, string, string, string]> = [];
  const add = (name: string, left: number | null, right: number | null, digits = 2, suffix = '') => rows.push([name, `${fixed(left, digits)}${left === null ? '' : suffix}`, `${fixed(right, digits)}${right === null ? '' : suffix}`, signed(delta(left, right), digits, suffix)]);
  const ta = a.totals;
  const tb = b.totals;
  add('hard checks passed', pct(ta.hardChecks.passed, ta.hardChecks.total), pct(tb.hardChecks.passed, tb.hardChecks.total), 1, '%');
  add('cases passing all checks', pct(ta.casesPassingHardChecks, ta.cases), pct(tb.casesPassingHardChecks, tb.cases), 1, '%');
  add('judge overall pass', pct(ta.judge.overallPass, ta.judge.scored), pct(tb.judge.overallPass, tb.judge.scored), 1, '%');
  for (const dimension of ['grounding', 'usefulness', 'brevity', 'tone'] as const) add(`judge ${dimension}`, ta.judge[dimension], tb.judge[dimension]);
  if (ta.judge.rubric?.total || tb.judge.rubric?.total) add('judge case checks met', ta.judge.rubric ? pct(ta.judge.rubric.met, ta.judge.rubric.total) : null, tb.judge.rubric ? pct(tb.judge.rubric.met, tb.judge.rubric.total) : null, 1, '%');
  add('latency p50 (s)', ta.latencyMs.p50 === null ? null : ta.latencyMs.p50 / 1000, tb.latencyMs.p50 === null ? null : tb.latencyMs.p50 / 1000, 1);
  add('latency p95 (s)', ta.latencyMs.p95 === null ? null : ta.latencyMs.p95 / 1000, tb.latencyMs.p95 === null ? null : tb.latencyMs.p95 / 1000, 1);
  add('engine cost total ($)', ta.costUsd.total, tb.costUsd.total, 4);
  add('engine cost per turn ($)', ta.costUsd.perTurn, tb.costUsd.perTurn, 4);
  add('errors', ta.errors, tb.errors, 0);

  // Phases, tokens and cache come from the cases, so runs recorded before they were summed still
  // compare (their phases fall back to model-call latency sums; their cache counts are zero).
  const xa = summarize(a.cases);
  const xb = summarize(b.cases);
  const turnsA = Math.max(1, a.cases.reduce((total, result) => total + result.turns.length, 0));
  const turnsB = Math.max(1, b.cases.reduce((total, result) => total + result.turns.length, 0));
  for (const phase of ['thinking', 'voice', 'firstSignal', 'firstMessage', 'final'] as const) {
    for (const p of ['p50', 'p95'] as const) {
      const left = xa.phases?.[phase][p] ?? null;
      const right = xb.phases?.[phase][p] ?? null;
      add(`${phase} ${p} (s)`, left === null ? null : left / 1000, right === null ? null : right / 1000, 1);
    }
  }
  const roles = [...new Set([...Object.keys(xa.tokens ?? {}), ...Object.keys(xb.tokens ?? {})])].sort((x, y) => (x === 'all' ? -1 : y === 'all' ? 1 : x.localeCompare(y)));
  for (const role of roles) {
    const left = xa.tokens?.[role];
    const right = xb.tokens?.[role];
    add(`${role}: calls per turn`, left ? left.calls / turnsA : null, right ? right.calls / turnsB : null, 1);
    add(`${role}: input tokens per turn`, left ? left.input / turnsA : null, right ? right.input / turnsB : null, 0);
    add(`${role}: cache hit`, left?.cacheHitRate == null ? null : left.cacheHitRate * 100, right?.cacheHitRate == null ? null : right.cacheHitRate * 100, 1, '%');
    add(`${role}: output tokens per turn`, left ? left.output / turnsA : null, right ? right.output / turnsB : null, 0);
    add(`${role}: reasoning tokens per turn`, left ? left.reasoning / turnsA : null, right ? right.reasoning / turnsB : null, 0);
    if (role !== 'all') add(`${role}: cost per turn ($)`, xa.costUsd.byRole?.[role] !== undefined ? xa.costUsd.byRole[role] / turnsA : null, xb.costUsd.byRole?.[role] !== undefined ? xb.costUsd.byRole[role] / turnsB : null, 4);
  }

  const byId = new Map(a.cases.map(result => [result.id, result]));
  const changes: Array<{ id: string; direction: 'better' | 'worse'; what: string[] }> = [];
  for (const right of b.cases) {
    const left = byId.get(right.id);
    if (!left) continue;
    const what: string[] = [];
    let score = 0;
    const failed = (result: CaseResult) => new Set(result.checks.filter(check => !check.pass).map(check => check.name));
    const before = failed(left);
    const after = failed(right);
    for (const name of after) if (!before.has(name)) { what.push(`now fails ${name}`); score -= 1; }
    for (const name of before) if (!after.has(name)) { what.push(`now passes ${name}`); score += 1; }
    if (!left.error && right.error) { what.push(`error: ${right.error.slice(0, 80)}`); score -= 2; }
    if (left.error && !right.error) { what.push('no longer errors'); score += 2; }
    if (left.judge && right.judge) {
      if (left.judge.overallPass !== right.judge.overallPass) { what.push(`judge ${right.judge.overallPass ? 'pass' : 'FAIL'}`); score += right.judge.overallPass ? 2 : -2; }
      for (const dimension of ['grounding', 'usefulness', 'brevity', 'tone'] as const) {
        const change = right.judge[dimension].score - left.judge[dimension].score;
        if (change) { what.push(`${dimension} ${left.judge[dimension].score}→${right.judge[dimension].score}`); score += change / 2; }
      }
    }
    if (what.length && score !== 0) changes.push({ id: right.id, direction: score > 0 ? 'better' : 'worse', what });
  }
  const onlyA = a.cases.filter(result => !b.cases.some(other => other.id === result.id)).map(result => result.id);
  const onlyB = b.cases.filter(result => !byId.has(result.id)).map(result => result.id);
  return { rows, changes, onlyA, onlyB };
}

function table(rows: string[][]) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)));
  return rows.map(row => row.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('   ')).join('\n');
}

function main() {
  const [refA, refB] = process.argv.slice(2).filter(arg => arg !== '--');
  if (!refA || !refB) throw new Error('Usage: pnpm run evals:diff <runA> <runB>');
  const a = load(refA);
  const b = load(refB);
  const result = diffRuns(a, b);
  console.log(`A: ${a.label} (${a.startedAt}, ${a.gitCommit ?? '?'})\nB: ${b.label} (${b.startedAt}, ${b.gitCommit ?? '?'})\n`);
  console.log(table([['', 'A', 'B', 'change'], ...result.rows]));
  for (const direction of ['worse', 'better'] as const) {
    const list = result.changes.filter(change => change.direction === direction);
    console.log(`\n${direction === 'worse' ? 'Regressions' : 'Improvements'} (${list.length})`);
    for (const change of list) console.log(`  ${change.id}: ${change.what.join('; ')}`);
  }
  if (result.onlyA.length) console.log(`\nOnly in A: ${result.onlyA.join(', ')}`);
  if (result.onlyB.length) console.log(`Only in B: ${result.onlyB.join(', ')}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
