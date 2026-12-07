// Momentum: where someone is in their rhythm right now, computed from the days they were active.
// Plain sentences for the prompt, so Reed refers to real streaks and gaps instead of guessing.

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * `activeDays`: local day numbers (days since epoch in their calendar) with any training logged.
 * `today`: today's local day number. Monday-based weeks.
 */
export function momentumLines(activeDays: number[], today: number): string[] {
  const days = [...new Set(activeDays.filter(day => day <= today))].sort((a, b) => a - b);
  if (!days.length) return ['No training logged in the last twelve weeks.'];
  const weekday = (day: number) => (new Date(day * 86_400_000).getUTCDay() + 6) % 7;
  const weekStart = (day: number) => day - weekday(day);
  const lines: string[] = [];

  const last = days[days.length - 1];
  const since = today - last;
  lines.push(since === 0 ? 'Trained today.' : since === 1 ? 'Last trained yesterday.' : `Last trained ${since} days ago, on ${WEEKDAYS[weekday(last)]}.`);

  const thisWeek = weekStart(today);
  const perWeek = new Map<number, number>();
  for (const day of days) perWeek.set(weekStart(day), (perWeek.get(weekStart(day)) ?? 0) + 1);
  const previous = Array.from({ length: 8 }, (_, index) => perWeek.get(thisWeek - (index + 1) * 7) ?? 0);
  const average = previous.reduce((total, count) => total + count, 0) / previous.length;
  const now = perWeek.get(thisWeek) ?? 0;
  const best = Math.max(...previous);
  let line = `This week so far: ${now} active day${now === 1 ? '' : 's'}; the last 8 weeks averaged ${average.toFixed(1)} a week.`;
  if (now > 0 && now > best) line += ' Already their most active week in two months.';
  lines.push(line);

  // Gaps between active days, to judge whether the current gap is unusual for them.
  const gaps = days.slice(1).map((day, index) => day - days[index] - 1).filter(gap => gap >= 0).sort((a, b) => a - b);
  const usual = gaps.length ? gaps[Math.floor(gaps.length * 0.75)] : null;
  if (usual !== null && since >= 4 && since > usual * 1.5) lines.push(`That is longer than their usual gap (about ${usual} days or less, most of the time).`);

  const before = days.length >= 2 ? days[days.length - 2] : null;
  if (before !== null && since <= 3 && last - before - 1 >= 10) lines.push(`They came back ${since === 0 ? 'today' : 'recently'} after ${last - before - 1} days off.`);

  let streak = 1;
  for (let index = days.length - 1; index > 0 && days[index] - days[index - 1] === 1; index -= 1) streak += 1;
  if (streak >= 3 && since <= 1) lines.push(`${streak} days in a row with training.`);

  const recentWeeks = previous.slice(0, 2);
  if (recentWeeks.every(count => count === 0) && now === 0 && average > 0) lines.push('Nothing logged in the last two weeks.');
  return lines;
}
