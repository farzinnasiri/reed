import type { CaseResult, RunSummary } from './types';

// Turns results into what a person reads: one transcript per case, a report for the run, and
// the totals in summary.json that `evals:diff` compares.

const DIMENSIONS = ['grounding', 'usefulness', 'brevity', 'tone'] as const;
const TRANSCRIPT_TOOL_OUTPUT = 3_000;

export function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

const mean = (values: number[]) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null);
const usd = (value: number | null) => (value === null ? 'n/a' : `$${value.toFixed(4)}`);
const seconds = (ms: number | null) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)} s`);

export function caseCost(result: CaseResult) {
  return result.turns.reduce((total, turn) => total + turn.costUsd, 0);
}

export function hardChecksPass(result: CaseResult) {
  return !result.error && result.checks.every(check => check.pass);
}

export function summarize(cases: CaseResult[]): RunSummary['totals'] {
  const checks = cases.flatMap(result => result.checks);
  const judged = cases.flatMap(result => (result.judge ? [result.judge] : []));
  const latencies = cases.flatMap(result => result.turns.map(turn => turn.latencyMs));
  const turns = cases.reduce((total, result) => total + result.turns.length, 0);
  const engineCost = cases.reduce((total, result) => total + caseCost(result), 0);
  return {
    cases: cases.length,
    errors: cases.filter(result => result.error).length,
    hardChecks: { passed: checks.filter(check => check.pass).length, total: checks.length },
    casesPassingHardChecks: cases.filter(hardChecksPass).length,
    judge: {
      scored: judged.length,
      overallPass: judged.filter(judge => judge.overallPass).length,
      ...Object.fromEntries(DIMENSIONS.map(dimension => [dimension, mean(judged.map(judge => judge[dimension].score))])) as Record<(typeof DIMENSIONS)[number], number | null>,
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    costUsd: { total: engineCost, perTurn: turns ? engineCost / turns : null, judge: judged.reduce((total, judge) => total + (judge.costUsd ?? 0), 0) },
  };
}

function fence(text: string) {
  return `\`\`\`\n${text.replace(/```/g, "'''")}\n\`\`\``;
}

export function transcript(result: CaseResult) {
  const lines = [`# ${result.id}: ${result.title}`, ''];
  if (result.source) lines.push(`Source: ${result.source}`, '');
  lines.push(`**Good:** ${result.expect.good}`, '');
  if (result.expect.fail) lines.push(`**Fails:** ${result.expect.fail}`, '');
  if (result.error) lines.push(`**Error:** ${result.error}`, '');

  for (const [index, turn] of result.turns.entries()) {
    lines.push(`## Turn ${index + 1}`, '', `**Person** (${new Date(turn.now).toISOString()}): ${turn.message}`, '');
    lines.push(`### Tool calls (${turn.toolCalls.length})`, '');
    for (const call of turn.toolCalls) {
      const output = call.output.length > TRANSCRIPT_TOOL_OUTPUT ? `${call.output.slice(0, TRANSCRIPT_TOOL_OUTPUT)}… [cut]` : call.output;
      lines.push(`- **${call.role}** \`${call.name}\` ${JSON.stringify(call.args)} (${call.latencyMs} ms)${call.error ? ` error: ${call.error}` : ''}`, '', fence(output), '');
    }
    lines.push('### Brief from the thinker', '', fence(turn.brief), '');
    lines.push('### Reply', '', turn.reply, '');
    const effects = [
      turn.effects.notes.length ? `notes: ${turn.effects.notes.map(note => note.key).join(', ')}` : '',
      turn.effects.retire.length ? `retire: ${turn.effects.retire.map(entry => entry.key).join(', ')}` : '',
      turn.effects.plan ? 'a plan proposal' : '',
      turn.effects.jobs.length ? `background job: ${turn.effects.jobs.map(job => job.title).join(', ')}` : '',
      turn.effects.bodyweight ? `bodyweight ${turn.effects.bodyweight.kg} kg` : '',
      turn.widget ? `widget: ${turn.widget}` : '',
    ].filter(Boolean);
    if (effects.length) lines.push(`Effects: ${effects.join('; ')}`, '');
    lines.push('### Model calls', '', '| role | model | ms | in | out | reasoning | cost |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
    for (const call of turn.llmCalls) lines.push(`| ${call.role} | ${call.model} | ${call.latencyMs} | ${call.inputTokens} | ${call.outputTokens} | ${call.reasoningTokens} | ${usd(call.costUsd)}${call.costSource === 'price-table' ? ' (est.)' : ''}${call.error ? ` error: ${call.error}` : ''} |`);
    lines.push('', `Turn: ${seconds(turn.latencyMs)}, ${turn.words} words, ${usd(turn.costUsd)}${turn.timedOut ? ', thinking timed out' : ''}.`, '');
  }

  lines.push('## Hard checks', '');
  for (const check of result.checks) lines.push(`- ${check.pass ? 'pass' : '**FAIL**'} ${check.name}: ${check.detail}`);
  lines.push('', '## Judge', '');
  if (result.judge) {
    for (const dimension of DIMENSIONS) lines.push(`- ${dimension}: ${result.judge[dimension].score}/5. ${result.judge[dimension].reason}`);
    lines.push(`- overall: ${result.judge.overallPass ? 'pass' : '**FAIL**'} (${result.judge.model}, ${seconds(result.judge.latencyMs)}, ${usd(result.judge.costUsd)})`);
  } else lines.push(result.judgeError ? `Judge failed: ${result.judgeError}` : 'Not judged.');
  lines.push('', '## Context Reed was given', '', fence(result.contextSummary), '');
  return lines.join('\n');
}

export function report(summary: RunSummary) {
  const { totals } = summary;
  const lines = [
    `# Eval run: ${summary.label}`,
    '',
    `${summary.startedAt} to ${summary.finishedAt}, commit ${summary.gitCommit ?? 'unknown'}.`,
    `Models: ${Object.entries(summary.models).map(([role, model]) => `${role} ${model}`).join(', ')}. Judge: ${summary.judgeModel ?? 'off'}.`,
    '',
    `- Cases: ${totals.cases} (${totals.errors} errors), ${totals.casesPassingHardChecks} pass every hard check.`,
    `- Hard checks: ${totals.hardChecks.passed} / ${totals.hardChecks.total}.`,
    totals.judge.scored ? `- Judge: ${totals.judge.overallPass} / ${totals.judge.scored} pass; grounding ${totals.judge.grounding}, usefulness ${totals.judge.usefulness}, brevity ${totals.judge.brevity}, tone ${totals.judge.tone}.` : '- Judge: not run.',
    `- Latency per turn: p50 ${seconds(totals.latencyMs.p50)}, p95 ${seconds(totals.latencyMs.p95)}.`,
    `- Cost: ${usd(totals.costUsd.total)} for the engine (${usd(totals.costUsd.perTurn)} a turn), ${usd(totals.costUsd.judge)} for the judge.`,
    '',
    '| case | hard checks | judge | g | u | b | t | s | $ |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const result of summary.cases) {
    const failed = result.checks.filter(check => !check.pass).map(check => check.name);
    const checks = result.error ? `error: ${result.error.slice(0, 60)}` : failed.length ? `fail: ${failed.join(', ')}` : 'pass';
    const judge = result.judge;
    const latency = result.turns.reduce((total, turn) => total + turn.latencyMs, 0);
    lines.push(`| [${result.id}](transcripts/${result.id}.md) | ${checks} | ${judge ? (judge.overallPass ? 'pass' : 'FAIL') : result.judgeError ? 'error' : ''} | ${judge?.grounding.score ?? ''} | ${judge?.usefulness.score ?? ''} | ${judge?.brevity.score ?? ''} | ${judge?.tone.score ?? ''} | ${(latency / 1000).toFixed(0)} | ${caseCost(result).toFixed(3)} |`);
  }
  lines.push('', 'g grounding, u usefulness, b brevity, t tone (1 to 5); s seconds; $ engine cost (estimated where OpenRouter reported none).');
  return lines.join('\n');
}
