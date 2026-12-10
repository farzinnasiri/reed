import type { CaseResult, LlmCallRecord, PhaseName, RunSummary, TokenTotals, TurnRecordOut } from './types';
import type { TurnSkills } from '../reed-engine';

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
const percent = (rate: number | null) => (rate === null ? 'n/a' : `${Math.round(rate * 100)}%`);

export function caseCost(result: CaseResult) {
  return result.turns.reduce((total, turn) => total + turn.costUsd, 0);
}

export function hardChecksPass(result: CaseResult) {
  return !result.error && result.checks.every(check => check.pass);
}

const PHASES: PhaseName[] = ['thinking', 'voice', 'firstSignal', 'firstMessage', 'final'];

/**
 * One turn's phases in ms. Runs recorded before timings existed fall back to model-call latency
 * sums (thinking = every non-voice call, voice = voice calls), which overstate parallel work.
 */
export function turnPhases(turn: TurnRecordOut): Record<PhaseName, number | null> {
  if (turn.timings) {
    return { thinking: turn.timings.thinkingMs, voice: turn.timings.voiceMs, firstSignal: turn.timings.firstSignalMs, firstMessage: turn.timings.firstMessageMs, final: turn.latencyMs };
  }
  const sum = (calls: LlmCallRecord[]) => calls.reduce((total, call) => total + call.latencyMs, 0);
  const voice = turn.llmCalls.filter(call => call.role === 'voice');
  return { thinking: sum(turn.llmCalls.filter(call => call.role !== 'voice')), voice: sum(voice), firstSignal: null, firstMessage: turn.latencyMs, final: turn.latencyMs };
}

export function tokenTotals(calls: LlmCallRecord[]): TokenTotals {
  const input = calls.reduce((total, call) => total + call.inputTokens, 0);
  const cached = calls.reduce((total, call) => total + (call.cachedInputTokens ?? 0), 0);
  return {
    calls: calls.length,
    input,
    cached,
    output: calls.reduce((total, call) => total + call.outputTokens, 0),
    reasoning: calls.reduce((total, call) => total + call.reasoningTokens, 0),
    // Runs recorded before cache counts existed have no field at all: unknown, not 0%.
    cacheHitRate: input && calls.some(call => call.cachedInputTokens !== undefined) ? cached / input : null,
    latencyMs: calls.reduce((total, call) => total + call.latencyMs, 0),
  };
}

/** Totals per role, plus `all`. */
export function tokensByRole(calls: LlmCallRecord[]): Record<string, TokenTotals> {
  const roles = [...new Set(calls.map(call => call.role))].sort();
  return { all: tokenTotals(calls), ...Object.fromEntries(roles.map(role => [role, tokenTotals(calls.filter(call => call.role === role))])) };
}

export function summarize(cases: CaseResult[]): RunSummary['totals'] {
  const checks = cases.flatMap(result => result.checks);
  const judged = cases.flatMap(result => (result.judge ? [result.judge] : []));
  const latencies = cases.flatMap(result => result.turns.map(turn => turn.latencyMs));
  const turns = cases.reduce((total, result) => total + result.turns.length, 0);
  const engineCost = cases.reduce((total, result) => total + caseCost(result), 0);
  const allTurns = cases.flatMap(result => result.turns);
  const calls = allTurns.flatMap(turn => turn.llmCalls);
  return {
    cases: cases.length,
    errors: cases.filter(result => result.error).length,
    hardChecks: { passed: checks.filter(check => check.pass).length, total: checks.length },
    casesPassingHardChecks: cases.filter(hardChecksPass).length,
    judge: {
      scored: judged.length,
      overallPass: judged.filter(judge => judge.overallPass).length,
      ...Object.fromEntries(DIMENSIONS.map(dimension => [dimension, mean(judged.map(judge => judge[dimension].score))])) as Record<(typeof DIMENSIONS)[number], number | null>,
      rubric: rubricTotals(judged),
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    phases: Object.fromEntries(PHASES.map(phase => {
      const values = allTurns.map(turn => turnPhases(turn)[phase]).filter((value): value is number => value !== null);
      return [phase, { p50: percentile(values, 50), p95: percentile(values, 95) }];
    })) as Record<PhaseName, { p50: number | null; p95: number | null }>,
    tokens: tokensByRole(calls),
    costUsd: {
      total: engineCost,
      perTurn: turns ? engineCost / turns : null,
      judge: judged.reduce((total, judge) => total + (judge.costUsd ?? 0), 0),
      byRole: Object.fromEntries([...new Set(calls.map(call => call.role))].sort().map(role => [role, calls.filter(call => call.role === role).reduce((total, call) => total + (call.costUsd ?? 0), 0)])),
    },
  };
}

/** Case rubric lines met across judged cases. */
export function rubricTotals(judged: Array<Pick<NonNullable<CaseResult['judge']>, 'rubric'>>) {
  const lines = judged.flatMap(judge => judge.rubric ?? []);
  return { met: lines.filter(line => line.met).length, total: lines.length };
}

function fence(text: string) {
  return `\`\`\`\n${text.replace(/```/g, "'''")}\n\`\`\``;
}

export function transcript(result: CaseResult) {
  const lines = [`# ${result.id}: ${result.title}`, ''];
  if (result.source) lines.push(`Source: ${result.source}`, '');
  lines.push(`**Good:** ${result.expect.good}`, '');
  if (result.expect.fail) lines.push(`**Fails:** ${result.expect.fail}`, '');
  if (result.rubric?.length) lines.push('**Case checks:**', ...result.rubric.map(line => `- ${line}`), '');
  if (result.error) lines.push(`**Error:** ${result.error}`, '');

  for (const [index, turn] of result.turns.entries()) {
    lines.push(`## Turn ${index + 1}`, '', `**Person** (${new Date(turn.now).toISOString()}): ${turn.message}`, '');
    for (const item of turn.added ?? []) lines.push(`**Person, while Reed was thinking**: ${item.content} (${item.taken ? 'taken into this reply' : 'NOT taken in'})`, '');
    if (turn.activity?.length) lines.push(`**What the person saw**: ${turn.activity.join(' → ')}`, '');
    if (turn.holdingLine) lines.push(`**Holding line**: ${turn.holdingLine}`, '');
    if (turn.thinking) lines.push(`**Mode**: ${modeLabel(turn)}`, '');
    if (turn.kits) lines.push(`**Tool kits**: ${turn.kits.start.join(', ') || 'core only'} on the first call${turn.kits.loaded.length ? `; loaded ${turn.kits.loaded.join(', ')} mid-turn` : ''}`, '');
    if (turn.skills) lines.push(`**Skills**: ${skillsLabel(turn.skills)}`, '');
    lines.push(`### Tool calls (${turn.toolCalls.length})`, '');
    for (const call of turn.toolCalls) {
      const output = call.output.length > TRANSCRIPT_TOOL_OUTPUT ? `${call.output.slice(0, TRANSCRIPT_TOOL_OUTPUT)}… [cut]` : call.output;
      lines.push(`- **${call.role}** \`${call.name}\` ${JSON.stringify(call.args)} (${call.latencyMs} ms)${call.error ? ` error: ${call.error}` : ''}`, '', fence(output), '');
    }
    lines.push('### Brief from the thinker', '', fence(turn.brief), '');
    lines.push(turn.bubbles && turn.bubbles.length > 1 ? `### Reply (${turn.bubbles.length} bubbles)` : '### Reply', '', (turn.bubbles ?? [turn.reply]).join('\n\n---\n\n'), '');
    const effects = [
      turn.effects.notes.length ? `notes: ${turn.effects.notes.map(note => note.key).join(', ')}` : '',
      turn.effects.retire.length ? `retire: ${turn.effects.retire.map(entry => entry.key).join(', ')}` : '',
      turn.effects.plan ? 'a plan proposal' : '',
      turn.effects.jobs.length ? `background job: ${turn.effects.jobs.map(job => job.title).join(', ')}` : '',
      turn.effects.bodyweight ? `bodyweight ${turn.effects.bodyweight.kg} kg` : '',
      turn.widget ? `widget: ${turn.widget}` : '',
    ].filter(Boolean);
    if (effects.length) lines.push(`Effects: ${effects.join('; ')}`, '');
    lines.push('### Model calls', '', '| role | model | ms | in | cached | out | reasoning | cost |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const call of turn.llmCalls) lines.push(`| ${call.role} | ${call.model} | ${call.latencyMs} | ${call.inputTokens} | ${call.cachedInputTokens ?? 0} | ${call.outputTokens} | ${call.reasoningTokens} | ${usd(call.costUsd)}${call.costSource === 'price-table' ? ' (est.)' : ''}${call.error ? ` error: ${call.error}` : ''} |`);
    const phases = turnPhases(turn);
    lines.push('', `Turn: ${seconds(turn.latencyMs)}, ${turn.words} words, ${usd(turn.costUsd)}${turn.timedOut ? ', thinking timed out' : ''}. Thinking ${seconds(phases.thinking)}, voice ${seconds(phases.voice)}, first signal ${seconds(phases.firstSignal)}, first message ${seconds(phases.firstMessage)}.`, '');
  }

  lines.push('## Hard checks', '');
  for (const check of result.checks) lines.push(`- ${check.pass ? 'pass' : '**FAIL**'} ${check.name}: ${check.detail}`);
  lines.push('', '## Judge', '');
  if (result.judge) {
    for (const dimension of DIMENSIONS) lines.push(`- ${dimension}: ${result.judge[dimension].score}/5. ${result.judge[dimension].reason}`);
    for (const entry of result.judge.rubric ?? []) lines.push(`- ${entry.met ? 'met' : '**NOT MET**'} ${entry.check}: ${entry.reason}`);
    lines.push(`- overall: ${result.judge.overallPass ? 'pass' : '**FAIL**'} (${result.judge.model}, ${seconds(result.judge.latencyMs)}, ${usd(result.judge.costUsd)})`);
  } else lines.push(result.judgeError ? `Judge failed: ${result.judgeError}` : 'Not judged.');
  lines.push('', '## Context Reed was given', '', fence(result.contextSummary), '');
  return lines.join('\n');
}

/** "open pain-and-niggles (hot), load-and-recovery (routed); read none; kept pain-and-niggles; left load-and-recovery". */
function skillsLabel(skills: TurnSkills) {
  const list = (names: string[]) => (names.length ? names.join(', ') : 'none');
  const open = skills.open.map(skill => `${skill.name} (${skill.why}${skill.about ? `: ${skill.about}` : ''})`);
  return `open ${list(open)}; read ${list(skills.read)}; kept ${list(skills.kept)}; left ${list(skills.left)}`;
}

/** fast, thinking, or "fast, escalated to thinking (why)". */
export function modeLabel(turn: TurnRecordOut) {
  if (!turn.thinking) return 'fast';
  return turn.thinking.escalatedFor ? `${turn.thinking.mode}, escalated to thinking (${turn.thinking.escalatedFor})` : turn.thinking.mode;
}

export function report(summary: RunSummary) {
  const { totals } = summary;
  const turns = summary.cases.flatMap(result => result.turns);
  const escalated = turns.filter(turn => turn.thinking?.escalatedFor).length;
  const loadedMidTurn = turns.filter(turn => turn.kits?.loaded.length).length;
  const lines = [
    `# Eval run: ${summary.label}`,
    '',
    `${summary.startedAt} to ${summary.finishedAt}, commit ${summary.gitCommit ?? 'unknown'}.`,
    `Models: ${Object.entries(summary.models).map(([role, model]) => `${role} ${model}`).join(', ')}. Judge: ${summary.judgeModel ?? 'off'}.`,
    '',
    `- Cases: ${totals.cases} (${totals.errors} errors), ${totals.casesPassingHardChecks} pass every hard check.`,
    `- Hard checks: ${totals.hardChecks.passed} / ${totals.hardChecks.total}.`,
    `- Mode: ${summary.options.replyMode ?? 'fast'}; ${escalated} of ${turns.length} turns escalated to thinking.`,
    `- Tool kits: ${turns.filter(turn => turn.kits?.start.length).length} of ${turns.length} turns started with a kit; ${loadedMidTurn} loaded one mid-turn (a model round load_tools can add).`,
    totals.judge.scored ? `- Judge: ${totals.judge.overallPass} / ${totals.judge.scored} pass; grounding ${totals.judge.grounding}, usefulness ${totals.judge.usefulness}, brevity ${totals.judge.brevity}, tone ${totals.judge.tone}${totals.judge.rubric?.total ? `; case checks met ${totals.judge.rubric.met} / ${totals.judge.rubric.total}` : ''}.` : '- Judge: not run.',
    `- Latency per turn: p50 ${seconds(totals.latencyMs.p50)}, p95 ${seconds(totals.latencyMs.p95)}.`,
    `- Cost: ${usd(totals.costUsd.total)} for the engine (${usd(totals.costUsd.perTurn)} a turn), ${usd(totals.costUsd.judge)} for the judge.`,
    totals.phases ? `- Phases (p50 / p95): ${(['thinking', 'voice', 'firstSignal', 'firstMessage', 'final'] as const).map(phase => `${phase} ${seconds(totals.phases![phase].p50)} / ${seconds(totals.phases![phase].p95)}`).join(', ')}.` : '',
    totals.tokens ? `- Tokens: ${Object.entries(totals.tokens).map(([role, t]) => `${role} ${t.input} in (${percent(t.cacheHitRate)} cached), ${t.output} out (${t.reasoning} reasoning)`).join('; ')}.` : '',
    '',
    '| case | mode | hard checks | judge | g | u | b | t | c | s | $ |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const result of summary.cases) {
    const failed = result.checks.filter(check => !check.pass).map(check => check.name);
    const checks = result.error ? `error: ${result.error.slice(0, 60)}` : failed.length ? `fail: ${failed.join(', ')}` : 'pass';
    const judge = result.judge;
    const latency = result.turns.reduce((total, turn) => total + turn.latencyMs, 0);
    const mode = result.turns.some(turn => turn.thinking?.escalatedFor) ? 'fast → thinking' : result.turns[0]?.thinking?.mode ?? 'fast';
    lines.push(`| [${result.id}](transcripts/${result.id}.md) | ${mode} | ${checks} | ${judge ? (judge.overallPass ? 'pass' : 'FAIL') : result.judgeError ? 'error' : ''} | ${judge?.grounding.score ?? ''} | ${judge?.usefulness.score ?? ''} | ${judge?.brevity.score ?? ''} | ${judge?.tone.score ?? ''} | ${judge?.rubric?.length ? `${judge.rubric.filter(entry => entry.met).length}/${judge.rubric.length}` : ''} | ${(latency / 1000).toFixed(0)} | ${caseCost(result).toFixed(3)} |`);
  }
  lines.push('', 'g grounding, u usefulness, b brevity, t tone (1 to 5); c case checks met; s seconds; $ engine cost (estimated where OpenRouter reported none).');
  return lines.join('\n');
}
