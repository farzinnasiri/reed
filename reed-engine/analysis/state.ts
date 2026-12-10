// State: how much they have done lately against their own usual, what they said about pain,
// sleep, illness, stress, travel or food, and where their bodyweight is heading. Plain sentences
// for the moment, computed from their logs every turn with no model calls, so the thinker starts
// from the actual situation instead of spending tool rounds on basics or answering from a prior.
// Every line is optional: when the data can't say something, the line is left out, never "0".

export type Region = 'legs' | 'pushing' | 'pulling' | 'core';

export type StateInput = {
  /** Today's local day number (days since epoch in their calendar). */
  today: number;
  /** Ended workouts in the window. */
  workouts: Array<{ day: number; minutes: number | null }>;
  /** Working sets (no warm-ups) from workouts and quick logs, with the region the exercise mostly loads. */
  sets: Array<{ day: number; region: Region | null }>;
  /** The first day from which `sets` is complete (a capped read can miss older sets). */
  setsCompleteFrom: number;
  /** Whether anything is logged before the window. Without it, their usual starts at their first log. */
  loggedBefore: boolean;
  /** Activities they told Reed about in chat: load like a workout, with no sets. */
  activities: Array<{ day: number; title: string; minutes: number | null; load: string | null; regions: string[]; summary: string }>;
  /** Their own notes on workouts that the prompt doesn't already show elsewhere. */
  workoutNotes: Array<{ day: number; text: string }>;
  /** Bodyweight weigh-ins in kilograms. */
  weights: Array<{ day: number; kg: number }>;
};

/** How far back the summary reads: 4 recent weeks and the 8 before them as their usual. */
export const STATE_WINDOW_DAYS = 84;
const RECENT_DAYS = 28;
const NOTE_DAYS = 14;
const WEIGHT_DAYS = 56;
const MAX_EXCERPTS = 3;
const EXCERPT_CHARS = 110;

const REGION_LABEL: Record<Region, string> = { legs: 'legs', pushing: 'upper-body pushing', pulling: 'upper-body pulling', core: 'core' };

const REGION_MUSCLES: Record<Region, string[]> = {
  legs: ['quads', 'glute max', 'glutes', 'glute med', 'glute min', 'hamstrings', 'calves', 'adductors', 'hip flexors', 'soleus', 'gastrocnemius', 'tibialis anterior', 'vmo', 'rectus femoris', 'hip external rotators'],
  pushing: ['pecs', 'upper chest', 'lower pecs', 'triceps', 'front delts', 'shoulders', 'side delts', 'lateral delts', 'serratus'],
  pulling: ['lats', 'biceps', 'brachialis', 'brachioradialis', 'upper back', 'mid back', 'rear delts', 'upper traps', 'lower traps', 'teres major', 'teres minor', 'rhomboids', 'infraspinatus', 'rotator cuff', 'external rotators', 'forearms', 'grip', 'wrist flexors', 'wrist extensors', 'thumbs', 'biceps tendons'],
  core: ['abs', 'obliques', 'core', 'rectus abdominis', 'transverse abdominis', 'spinal erectors', 'quadratus lumborum'],
};
const MUSCLE_REGION = new Map(Object.entries(REGION_MUSCLES).flatMap(([region, muscles]) => muscles.map(muscle => [muscle, region as Region])));

/** The region an exercise mostly loads: that of its first main muscle group the map knows. */
export function regionOfMuscles(mainMuscleGroups: readonly string[]): Region | null {
  for (const muscle of mainMuscleGroups) {
    const region = MUSCLE_REGION.get(muscle.trim().toLowerCase());
    if (region) return region;
  }
  return null;
}

// Words in their notes that bear on how they are: pain and injury, sleep and fatigue, illness,
// stress, travel, food. Body parts alone don't count; "knee" says nothing without "sore".
const SIGNAL = /\b(pain\w*|hurt\w*|sore\w*|ache\w*|aching|achy|niggl\w*|tweak\w*|strain\w*|sprain\w*|injur\w*|twinge\w*|cranky|stiff\w*|swollen|swelling|tight|numb\w*|sleep\w*|slept|insomnia|tired|exhausted|fatigue\w*|drained|wiped|sick|ill|illness|flu|fever|cold|covid|nause\w*|stress\w*|anxious|burn(ed|t)? out|travel\w*|flight|jet ?lag\w*|trip|hungry|fasted|fasting|ate|eating|diet\w*|cutting|under-?fuel\w*|dehydrat\w*|hungover|hangover)\b/i;

export function mentionsState(text: string) {
  return SIGNAL.test(text);
}

const isoDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);
const round1 = (value: number) => Math.round(value * 10) / 10;

function formatMinutes(minutes: number) {
  const rounded = Math.round(minutes / 5) * 5;
  if (rounded < 60) return `${Math.max(5, rounded)} min`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** A short excerpt of their words around the first signal word, cut at a word boundary. */
function excerpt(text: string) {
  const clean = text.trim().replace(/\s+/g, ' ').replace(/"/g, '\'');
  if (clean.length <= EXCERPT_CHARS) return clean;
  const at = clean.search(SIGNAL);
  const start = Math.max(0, Math.min(at < 0 ? 0 : at - 30, clean.length - EXCERPT_CHARS));
  let cut = clean.slice(start, start + EXCERPT_CHARS);
  if (start > 0) cut = cut.replace(/^\S*\s/, '');
  cut = cut.replace(/\s\S*$/, '');
  return `${start > 0 ? '...' : ''}${cut}...`;
}

type Totals = { sessions: number; activities: number; sets: number; minutes: number };

function totals(input: StateInput, from: number, to: number): Totals {
  const inRange = (day: number) => day >= from && day <= to;
  const workouts = input.workouts.filter(workout => inRange(workout.day));
  const activities = input.activities.filter(activity => inRange(activity.day));
  return {
    sessions: workouts.length,
    activities: activities.length,
    sets: input.sets.filter(set => inRange(set.day)).length,
    minutes: [...workouts, ...activities].reduce((total, entry) => total + (entry.minutes ?? 0), 0),
  };
}

function describeTotals(value: Totals, setsKnown: boolean) {
  const sessions = value.sessions + value.activities;
  const parts = [
    sessions ? `${sessions} session${sessions === 1 ? '' : 's'}${value.activities ? ` (${value.activities} told in chat)` : ''}` : null,
    setsKnown && value.sets ? `${value.sets} working sets` : null,
    value.minutes ? formatMinutes(value.minutes) : null,
  ].filter(Boolean);
  return parts.join(', ');
}

/** The measure their usual week is best compared by: sets when they lift, else time, else sessions. */
function measure(usual: Totals, setsKnown: boolean): { pick: (value: Totals) => number; unit: string } {
  if (setsKnown && usual.sets >= 8) return { pick: value => value.sets, unit: 'working sets' };
  if (usual.minutes >= 30) return { pick: value => value.minutes, unit: 'minutes' };
  return { pick: value => value.sessions + value.activities, unit: 'sessions' };
}

export function stateLines(input: StateInput): string[] {
  const { today } = input;
  const lines: string[] = [];
  const activeDays = [...input.workouts.map(entry => entry.day), ...input.sets.map(entry => entry.day), ...input.activities.map(entry => entry.day)].filter(day => day <= today);
  const lastActive = activeDays.length ? Math.max(...activeDays) : null;
  const firstActive = activeDays.length ? Math.min(...activeDays) : null;
  const since = lastActive === null ? null : today - lastActive;
  // Resting: a week or more with nothing, and longer than their usual gap (a weekly climber
  // isn't resting on day seven).
  const sortedDays = [...new Set(activeDays)].sort((a, b) => a - b);
  const gaps = sortedDays.slice(1).map((day, index) => day - sortedDays[index]).sort((a, b) => a - b);
  const usualGap = gaps.length >= 3 ? gaps[Math.floor(gaps.length * 0.75)] : 0;
  const resting = since !== null && since >= 7 && since > usualGap;

  // Their usual: the 8 weeks before the last 4, or from their first log when they are newer than that.
  const recentStart = today - RECENT_DAYS + 1;
  const usualStart = input.loggedBefore ? today - STATE_WINDOW_DAYS + 1 : Math.max(today - STATE_WINDOW_DAYS + 1, firstActive ?? today);
  const usualDays = recentStart - usualStart;
  const usualWeeks = usualDays >= 14 ? usualDays / 7 : null;
  const setsKnownRecent = input.setsCompleteFrom <= recentStart;
  const setsKnownUsual = input.setsCompleteFrom <= usualStart;
  const last7 = totals(input, today - 6, today);
  const last28 = totals(input, recentStart, today);
  const usual = usualWeeks ? totals(input, usualStart, recentStart - 1) : null;
  const perWeek = (value: Totals, weeks: number): Totals => ({ sessions: value.sessions / weeks, activities: value.activities / weeks, sets: value.sets / weeks, minutes: value.minutes / weeks });
  const usualWeek = usual && usualWeeks ? perWeek(usual, usualWeeks) : null;
  const yardstick = usualWeek ? measure(usualWeek, setsKnownUsual) : null;
  const usualAmount = usualWeek && yardstick ? yardstick.pick(usualWeek) : 0;

  if (resting) {
    lines.push(`Already resting: nothing logged or mentioned for ${since} days, so rest is not a new intervention for them.`);
  } else if (since !== null && usualWeek && yardstick && usualAmount > 0) {
    const ratio = yardstick.pick(last7) / usualAmount;
    if (ratio === 0) lines.push('Nothing logged or mentioned in the last 7 days, which is within their usual gap.');
    else if (ratio < 0.5) lines.push(`The last 7 days were light, about ${Math.round(ratio * 100)}% of their usual week by ${yardstick.unit}: they are already doing less.`);
    // One session can't make a ramp, however sparse their usual week is.
    else if (ratio >= 1.5 && last7.sessions + last7.activities >= 2) lines.push(`The last 7 days were about ${round1(ratio)} times their usual week by ${yardstick.unit}: a ramp.`);
  }

  if (!resting && (last7.sessions || last7.activities || last7.sets)) lines.push(`Last 7 days: ${describeTotals(last7, setsKnownRecent)}.`);
  if (last28.sessions || last28.activities || last28.sets) {
    let line = `Last 28 days: ${describeTotals(last28, setsKnownRecent)}.`;
    if (usualWeek && yardstick && usualAmount > 0) {
      const recentWeek = yardstick.pick(last28) / 4;
      const ratio = recentWeek / usualAmount;
      const verdict = ratio < 0.7 ? 'lighter than their usual' : ratio > 1.3 ? 'more than their usual' : 'about their usual';
      const format = (value: number) => yardstick.unit === 'minutes' ? formatMinutes(value) : yardstick.unit === 'working sets' ? `${Math.round(value)} working sets` : `${round1(value)} sessions`;
      line += ` That is ${format(recentWeek)} a week, ${verdict} ${format(usualAmount)} a week in the ${Math.round(usualWeeks!)} weeks before.`;
    }
    lines.push(line);
  }

  // Where the load went, only when it moved between regions (not when everything is simply down).
  if (!resting && usualWeeks && setsKnownUsual && setsKnownRecent) {
    const fortnight = input.sets.filter(set => set.day > today - 14 && set.day <= today);
    const before = input.sets.filter(set => set.day >= usualStart && set.day < recentStart);
    const overallUsual = before.length / usualWeeks * 2;
    if (overallUsual >= 10 && fortnight.length >= overallUsual * 0.5) {
      const shifts: string[] = [];
      for (const region of Object.keys(REGION_LABEL) as Region[]) {
        const now = fortnight.filter(set => set.region === region).length;
        const was = before.filter(set => set.region === region).length / usualWeeks * 2;
        if (Math.abs(now - was) >= 10 && ((was >= 6 && (now <= was * 0.5 || now >= was * 1.5)) || was < 2)) shifts.push(`${REGION_LABEL[region]} ${now} (usually about ${Math.round(was)})`);
      }
      if (shifts.length) lines.push(`Working sets by body region in the last 14 days, against their usual fortnight: ${shifts.join('; ')}.`);
    }
  }

  const recentActivities = input.activities.filter(activity => activity.day > today - NOTE_DAYS && activity.day <= today).sort((a, b) => b.day - a.day).slice(0, MAX_EXCERPTS);
  if (recentActivities.length) {
    lines.push(`Told you about lately: ${recentActivities.map(activity => [
      isoDay(activity.day),
      activity.title,
      activity.minutes ? `${activity.minutes} min` : null,
      activity.load ? `${activity.load} load` : null,
      activity.regions.length ? activity.regions.join(' and ').replace(/_/g, ' ') : null,
    ].filter(Boolean).join(', ') + (mentionsState(activity.summary) ? ` ("${excerpt(activity.summary)}")` : '')).join('; ')}.`);
  }

  const notes = input.workoutNotes.filter(note => note.day > today - NOTE_DAYS && note.day <= today && mentionsState(note.text)).sort((a, b) => b.day - a.day).slice(0, MAX_EXCERPTS);
  if (notes.length) lines.push(`Their workout notes lately: ${notes.map(note => `${isoDay(note.day)} "${excerpt(note.text)}"`).join('; ')}.`);

  const weight = bodyweightLine(input.weights.filter(point => point.day > today - WEIGHT_DAYS && point.day <= today), today);
  if (weight) lines.push(weight);
  return lines;
}

/** Bodyweight direction by least squares, when at least three weigh-ins span two weeks or more. */
function bodyweightLine(points: StateInput['weights'], today: number) {
  if (points.length < 3) return null;
  const sorted = [...points].sort((a, b) => a.day - b.day);
  const first = sorted[0];
  const latest = sorted[sorted.length - 1];
  const span = latest.day - first.day;
  if (span < 14) return null;
  const meanDay = sorted.reduce((total, point) => total + point.day, 0) / sorted.length;
  const meanKg = sorted.reduce((total, point) => total + point.kg, 0) / sorted.length;
  const covariance = sorted.reduce((total, point) => total + (point.day - meanDay) * (point.kg - meanKg), 0);
  const variance = sorted.reduce((total, point) => total + (point.day - meanDay) ** 2, 0);
  const perWeek = variance ? covariance / variance * 7 : 0;
  const weeks = Math.round(span / 7);
  const over = `over ${weeks} week${weeks === 1 ? '' : 's'} (${sorted.length} weigh-ins)`;
  const direction = Math.abs(perWeek) < 0.1 ? `steady ${over}` : `${perWeek > 0 ? 'up' : 'down'} about ${round1(Math.abs(perWeek))} kg a week ${over}`;
  const fast = perWeek <= -0.01 * latest.kg ? '; a fast drop, more than 1% of bodyweight a week' : '';
  const stale = today - latest.day > 21 ? `; the last weigh-in was ${today - latest.day} days ago` : '';
  return `Bodyweight ${round1(latest.kg)} kg on ${isoDay(latest.day)}, ${direction}${fast}${stale}.`;
}
