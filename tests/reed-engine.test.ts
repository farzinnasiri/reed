import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculate } from '../reed-engine/tools/calculate';
import { consistency, intensityBySetOrder, sessionTimes, weeklyLoad, type AnalysisSet } from '../reed-engine/analysis/training';
import { parseReedUi } from '../reed-engine/ui/catalog';
import { sanitizeReedUi } from '../reed-engine/ui/types';
import { backoffDelay, DEFAULT_RETRY, isRetryable } from '../reed-engine/models/resilience';
import { sanitizeReplies } from '../reed-engine/tools/presentation';
import { buildAssetsSource } from '../scripts/build-reed-engine-assets.mjs';

test('calculate handles arithmetic, list functions and rejects anything else', () => {
  assert.equal(calculate('2 + 3 * 4'), 14);
  assert.equal(calculate('(2 + 3) * 4'), 20);
  assert.equal(calculate('2 ^ 3 ^ 2'), 512);
  assert.equal(calculate('avg(10, 20, 30)'), 20);
  assert.equal(calculate('round(e1rm(100, 5), 1)'), 116.7);
  assert.equal(calculate('pct(3, 4)'), 75);
  assert.equal(calculate('median(5, 1, 3, 2)'), 2.5);
  assert.throws(() => calculate('process.exit()'), /Unexpected|Unknown/);
  assert.throws(() => calculate('1 / 0'), /finite/);
  assert.throws(() => calculate('evil(1)'), /Unknown function/);
});

const DAY = 86_400_000;
// UTC as the local calendar keeps the fixtures readable. 2026-10-05 is a Monday.
const monday = Date.UTC(2026, 9, 5);
const local = (timestamp: number) => {
  const day = Math.floor(timestamp / DAY);
  return { day, weekday: (new Date(day * DAY).getUTCDay() + 6) % 7, hour: new Date(timestamp).getUTCHours() };
};
const set = (at: number, sessionId: string, loadKg: number, rpe: number | null = null): AnalysisSet => ({ at, sessionId, exercise: 'Squat', warmup: false, loadKg, reps: 5, rpe });

test('weekly load groups by local Monday weeks and counts hard sets', () => {
  const sessions = [
    { id: 'a', startedAt: monday + 18 * 3_600_000, endedAt: null, minutes: 60 },
    { id: 'b', startedAt: monday + 7 * DAY + 18 * 3_600_000, endedAt: null, minutes: 45 },
  ];
  const sets = [set(sessions[0].startedAt, 'a', 100, 8), set(sessions[0].startedAt + 1, 'a', 100, 7), set(sessions[1].startedAt, 'b', 100, 9)];
  const result = weeklyLoad(sessions, sets, local);
  assert.deepEqual(result.weeks.map(week => [week.weekOf, week.sessions, week.sets, week.hardSets, week.minutes]), [['2026-10-05', 1, 2, 1, 60], ['2026-10-12', 1, 1, 1, 45]]);
  assert.equal(sessionTimes(sessions, local).typicalStartHour, 18);
});

test('intensity by set order compares each exercise with itself, so a light lift after a heavy one is not fading', () => {
  const start = monday + 18 * 3_600_000;
  const squat = [120, 110, 90, 80, 70, 60].map((load, index) => set(start + index, 'a', load, 9 - index * 0.5));
  // Curls after the squats, steady at 20 kg: not a fade.
  const curls = [20, 20, 20].map((load, index) => ({ ...set(start + 10 + index, 'a', load, 7), exercise: 'Curl' }));
  const result = intensityBySetOrder([...squat, ...curls]);
  assert.equal(result.exercisesCounted, 2);
  const bySquat = result.byExercise.find(row => row.exercise === 'Squat');
  const byCurl = result.byExercise.find(row => row.exercise === 'Curl');
  assert.equal(bySquat?.sessionsWhereTheHeaviestSetCameFirst, '100%');
  assert.ok((bySquat?.firstThird.averageEffort ?? 0) > (bySquat?.lastThird.averageEffort ?? 0));
  assert.equal(byCurl?.lastThird.averageLoadVsBestSetOfThatExercise, '100%');
});

test('consistency reports gaps and days since the last session', () => {
  const sessions = [0, 1, 5].map(offset => ({ id: `s${offset}`, startedAt: monday + offset * DAY, endedAt: null, minutes: null }));
  const result = consistency(sessions, [], local, { startDay: monday / DAY, endDay: monday / DAY + 13 }, monday / DAY + 9);
  assert.equal(result.activeDays, 3);
  assert.equal(result.longestGapDays, 3);
  assert.equal(result.daysSinceLastActivity, 4);
});

test('generated UI parses from OpenUI Lang and invalid programs return fixable errors', () => {
  const parsed = parseReedUi('root = Stack([q])\nq = Choices("How does the knee feel?", ["Sharp pain", "Dull ache", "Feels fine"])');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.ok && parsed.ui.root, { type: 'Stack', children: [{ type: 'Choices', prompt: 'How does the knee feel?', options: ['Sharp pain', 'Dull ache', 'Feels fine'] }] });
  const unknown = parseReedUi('root = Stack([x])\nx = Iframe("https://example.com")');
  assert.equal(unknown.ok, false);
  assert.match(unknown.ok ? '' : unknown.errors.join(' '), /Iframe/);
});

test('the UI sanitizer drops unsafe or empty nodes and bounds sizes', () => {
  assert.equal(sanitizeReedUi({ version: 2, root: { type: 'Stack', children: [] } }), null);
  assert.equal(sanitizeReedUi({ version: 1, root: { type: 'Choices', options: ['Only one'] } }), null);
  assert.equal(sanitizeReedUi({ version: 1, root: { type: 'Scale', label: 'Sleep', min: 10, max: 5, step: 1 } }), null);
  const tree = sanitizeReedUi({ version: 1, root: { type: 'Stack', children: [{ type: 'Script', code: 'x' }, { type: 'Callout', tone: 'loud', text: 'Rest today.' }] } });
  assert.deepEqual(tree, { version: 1, root: { type: 'Stack', children: [{ type: 'Callout', tone: 'info', text: 'Rest today.' }] } });
});

test('retries back off exponentially with jitter, and auth failures are not retried', () => {
  for (const attempt of [1, 2, 3]) {
    const base = Math.min(DEFAULT_RETRY.maxDelayMs, DEFAULT_RETRY.initialDelayMs * DEFAULT_RETRY.factor ** (attempt - 1));
    const delay = backoffDelay(attempt, DEFAULT_RETRY);
    assert.ok(delay >= base / 2 && delay <= base, `attempt ${attempt}: ${delay}`);
  }
  assert.equal(isRetryable(new Error('Request timed out')), true);
  assert.equal(isRetryable(new Error('429 Too Many Requests')), true);
  assert.equal(isRetryable(new Error('401 invalid api key')), false);
});

test('suggested replies are short, unique and emoji-free', () => {
  assert.deepEqual(sanitizeReplies(['Yes.', 'yes', 'This reply is far too long to fit', '🔥 Go', 'Not today', 'Later', 'Extra']), ['Yes', 'Not today', 'Later']);
});

test('the generated engine assets match SOUL.md and the skills', () => {
  assert.equal(readFileSync('reed-engine/assets.generated.ts', 'utf8'), buildAssetsSource(), 'Run `npm run engine:assets`.');
});

test('momentum says when they last trained, how this week compares, and spots streaks, gaps and comebacks', async () => {
  const { momentumLines } = await import('../reed-engine/analysis/momentum');
  const today = Math.floor(Date.UTC(2026, 9, 14) / 86_400_000); // a Wednesday
  // Three days a week for eight weeks (Mon, Wed, Fri), then three days in a row up to today.
  const regular = Array.from({ length: 8 }, (_, week) => [0, 2, 4].map(day => today - 2 - (week + 1) * 7 + day)).flat();
  const lines = momentumLines([...regular, today - 2, today - 1, today], today);
  assert.equal(lines[0], 'Trained today.');
  assert.match(lines[1], /This week so far: 3 active days; the last 8 weeks averaged 3\.0 a week\./);
  assert.ok(lines.some(line => line === '3 days in a row with training.'));
  const gap = momentumLines(regular.filter(day => day < today - 20), today);
  assert.match(gap.join(' '), /longer than their usual gap/);
  assert.match(momentumLines([today - 40, today], today).join(' '), /came back today after 39 days off/);
  assert.deepEqual(momentumLines([], today), ['No training logged in the last twelve weeks.']);
});

test('the coaching agreement turns each setting into written instructions, not numbers', async () => {
  const { agreementSection, DEFAULT_AGREEMENT } = await import('../reed-engine/prompts/agreement');
  const text = agreementSection({ push: 3, language: 'swearing', depth: 0, warmth: 2, checkIns: 2, ownWords: 'No check-ins on Sundays.', setByPerson: true });
  assert.match(text, /Relentless\. They asked to be held to it hard/);
  assert.match(text, /They turned on swearing/);
  assert.match(text, /Just tell me\. Lead with what to do/);
  assert.match(text, /In their own words: "No check-ins on Sundays\."/);
  assert.doesNotMatch(text, /push: 3|depth: 0/);
  assert.match(agreementSection(DEFAULT_AGREEMENT), /haven't set these yet/);
});
