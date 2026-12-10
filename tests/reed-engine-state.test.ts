import assert from 'node:assert/strict';
import test from 'node:test';
import { mentionsState, regionOfMuscles, stateLines, type Region, type StateInput } from '../reed-engine/analysis/state';

const today = Math.floor(Date.UTC(2026, 10, 11) / 86_400_000); // Wednesday 2026-11-11
const iso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** Three 50-minute workouts a week, each 15 working sets split as the regions say, on the days given back from today. */
function regular(daysBack: number[], regions: Region[] = ['legs', 'legs', 'legs', 'legs', 'legs', 'pushing', 'pushing', 'pushing', 'pushing', 'pushing', 'pulling', 'pulling', 'pulling', 'pulling', 'pulling']) {
  const workouts = daysBack.map(back => ({ day: today - back, minutes: 50 }));
  const sets = daysBack.flatMap(back => regions.map(region => ({ day: today - back, region })));
  return { workouts, sets };
}
const everyOtherDay = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 2) + 1 }, (_, index) => to - index * 2).filter(back => back >= from);

const empty: StateInput = { today, workouts: [], sets: [], setsCompleteFrom: today - 83, loggedBefore: false, activities: [], workoutNotes: [], weights: [] };

test('with nothing logged at all, the state says nothing rather than zeros', () => {
  assert.deepEqual(stateLines(empty), []);
});

test('a long gap reads as already resting, and no "last 7 days" of zeros', () => {
  const lines = stateLines({ ...empty, ...regular(everyOtherDay(19, 83)) });
  assert.equal(lines[0], 'Already resting: nothing logged or mentioned for 19 days, so rest is not a new intervention for them.');
  assert.ok(!lines.some(line => line.startsWith('Last 7 days')));
  assert.match(lines.join(' '), /Last 28 days: .*lighter than their usual/);
});

test('someone who trains once a week is not resting on day seven', () => {
  const weekly = Array.from({ length: 11 }, (_, index) => 7 + index * 7);
  assert.ok(!stateLines({ ...empty, ...regular(weekly) }).some(line => /resting/.test(line)));
  assert.match(stateLines({ ...empty, ...regular(weekly.map(back => back + 5)) })[0], /^Already resting: nothing logged or mentioned for 12 days/);
});

test('load lately is compared with their own usual, by working sets when they lift', () => {
  const lines = stateLines({ ...empty, ...regular(everyOtherDay(0, 83)) });
  assert.ok(!lines.some(line => /resting|light,|ramp/.test(line)), lines.join('\n'));
  assert.match(lines.find(line => line.startsWith('Last 7 days'))!, /^Last 7 days: 3 sessions, 45 working sets, 2 h 30 min\.$/);
  assert.match(lines.find(line => line.startsWith('Last 28 days'))!, /about their usual \d+ working sets a week in the 8 weeks before\./);
});

test('a light week and a ramp are named against their usual week', () => {
  const light = stateLines({ ...empty, ...regular([5, ...everyOtherDay(8, 83)]) });
  assert.match(light[0], /^The last 7 days were light, about \d+% of their usual week by working sets: they are already doing less\.$/);
  const usual = regular(everyOtherDay(8, 83));
  const ramp = regular([0, 1, 2, 3, 4, 5, 6]);
  const lines = stateLines({ ...empty, workouts: [...usual.workouts, ...ramp.workouts], sets: [...usual.sets, ...ramp.sets] });
  assert.match(lines[0], /^The last 7 days were about [\d.]+ times their usual week by working sets: a ramp\.$/);
  // One big session is not a ramp.
  const big = { workouts: [{ day: today - 1, minutes: 120 }], sets: Array.from({ length: 60 }, () => ({ day: today - 1, region: 'legs' as const })) };
  assert.ok(!stateLines({ ...empty, workouts: [...usual.workouts, ...big.workouts], sets: [...usual.sets, ...big.sets] }).some(line => /ramp/.test(line)));
  // An empty week inside their usual rhythm is named plainly, without a percentage.
  const sparse = regular(Array.from({ length: 10 }, (_, index) => 8 + index * 8));
  assert.equal(stateLines({ ...empty, ...sparse })[0], 'Nothing logged or mentioned in the last 7 days, which is within their usual gap.');
});

test('a new person is not compared with weeks before they started logging; a break at the window start is still their usual', () => {
  const lines = stateLines({ ...empty, ...regular(everyOtherDay(0, 30)) });
  assert.ok(lines.some(line => line.startsWith('Last 28 days')));
  assert.ok(!lines.some(line => /usual/.test(line)), lines.join('\n'));
  const returning = stateLines({ ...empty, ...regular(everyOtherDay(0, 55)), loggedBefore: true });
  assert.match(returning.find(line => line.startsWith('Last 28 days'))!, /more than their usual \d+ working sets a week in the 8 weeks before/);
  const newer = stateLines({ ...empty, ...regular(everyOtherDay(0, 55)) });
  assert.match(newer.find(line => line.startsWith('Last 28 days'))!, /about their usual \d+ working sets a week in the 4 weeks before/);
});

test('activities told in chat count as sessions and time, and are listed with their load', () => {
  const lines = stateLines({
    ...empty,
    ...regular(everyOtherDay(2, 83)),
    activities: [
      { day: today - 1, title: 'Wakeboarding', minutes: 90, load: 'hard', regions: ['shoulders', 'forearms'], summary: 'Wakeboarding at the lake, felt great.' },
      { day: today - 20, title: 'Salsa night', minutes: 120, load: 'moderate', regions: ['calves'], summary: 'Danced till late.' },
    ],
  });
  assert.match(lines.find(line => line.startsWith('Last 7 days'))!, /3 sessions \(1 told in chat\)/);
  assert.equal(lines.find(line => line.startsWith('Told you about'))!, `Told you about lately: ${iso(today - 1)}, Wakeboarding, 90 min, hard load, shoulders and forearms.`);
});

test('when the capped read misses older sets, the usual is compared by time instead', () => {
  const lines = stateLines({ ...empty, ...regular(everyOtherDay(0, 83)), setsCompleteFrom: today - 40 });
  assert.match(lines.find(line => line.startsWith('Last 28 days'))!, /a week, about their usual \d h( \d+ min)? a week/);
  assert.ok(!lines.some(line => line.startsWith('Working sets by body region')));
});

test('load moving between body regions is named; a uniform drop is not', () => {
  const usual = regular(everyOtherDay(14, 83));
  const pushOnly = regular(everyOtherDay(0, 13), Array.from({ length: 15 }, () => 'pushing' as const));
  const lines = stateLines({ ...empty, workouts: [...usual.workouts, ...pushOnly.workouts], sets: [...usual.sets, ...pushOnly.sets] });
  assert.match(lines.find(line => line.startsWith('Working sets by body region'))!, /legs 0 \(usually about 35\); upper-body pushing 105 \(usually about 35\); upper-body pulling 0 \(usually about 35\)/);
  const fewer = regular(everyOtherDay(14, 83));
  const lighter = regular(everyOtherDay(0, 13), ['legs', 'pushing', 'pulling']);
  assert.ok(!stateLines({ ...empty, workouts: [...fewer.workouts, ...lighter.workouts], sets: [...fewer.sets, ...lighter.sets] }).some(line => line.startsWith('Working sets by body region')));
});

test('recent notes about pain, sleep, illness or travel come through as short dated excerpts', () => {
  const long = `Warm-up went fine and the first two sets of squats moved well, then on the third set my left knee started to ache at the bottom and I stopped there, which was annoying because everything else felt strong today.`;
  const lines = stateLines({
    ...empty,
    ...regular(everyOtherDay(0, 83)),
    workoutNotes: [
      { day: today - 2, text: 'Slept four hours, felt flat.' },
      { day: today - 4, text: 'New belt, love it.' },
      { day: today - 6, text: long },
      { day: today - 9, text: 'Back from the trip, jet lag still.' },
      { day: today - 11, text: 'Shoulder a bit sore.' },
      { day: today - 20, text: 'Sick with flu.' },
    ],
  });
  const notes = lines.find(line => line.startsWith('Their workout notes lately'))!;
  assert.ok(notes.startsWith(`Their workout notes lately: ${iso(today - 2)} "Slept four hours, felt flat."; ${iso(today - 6)} "...`), notes);
  assert.match(notes, /knee started to ache/);
  assert.match(notes, /jet lag/);
  assert.doesNotMatch(notes, /belt|Shoulder|flu/);
  assert.ok(notes.length < 330, `${notes.length} chars`);
});

test('mentionsState looks for how they are, not for body parts alone', () => {
  assert.ok(mentionsState('Knee a bit cranky'));
  assert.ok(mentionsState('slept badly'));
  assert.ok(!mentionsState('Knee sleeves on, felt strong'));
  assert.ok(!mentionsState("I'll add a set next time"));
});

test('bodyweight direction needs three weigh-ins over two weeks, and flags a fast drop', () => {
  const weights = (perWeek: number, count = 6) => Array.from({ length: count }, (_, index) => ({ day: today - 35 + index * 7, kg: 80 + perWeek * index }));
  assert.equal(stateLines({ ...empty, weights: weights(0.2) }).at(-1), `Bodyweight 81 kg on ${iso(today)}, up about 0.2 kg a week over 5 weeks (6 weigh-ins).`);
  assert.match(stateLines({ ...empty, weights: weights(0.05) }).at(-1)!, /steady over 5 weeks/);
  assert.match(stateLines({ ...empty, weights: weights(-1) }).at(-1)!, /down about 1 kg a week over 5 weeks \(6 weigh-ins\); a fast drop, more than 1% of bodyweight a week\.$/);
  assert.deepEqual(stateLines({ ...empty, weights: weights(-1, 2) }), []);
  const stale = [{ day: today - 50, kg: 80 }, { day: today - 40, kg: 80 }, { day: today - 30, kg: 80.1 }];
  assert.match(stateLines({ ...empty, weights: stale }).at(-1)!, /the last weigh-in was 30 days ago\.$/);
});

test('an exercise belongs to the region of its first main muscle the map knows', () => {
  assert.equal(regionOfMuscles(['quads', 'glute max', 'adductors']), 'legs');
  assert.equal(regionOfMuscles(['pecs', 'triceps']), 'pushing');
  assert.equal(regionOfMuscles(['lats', 'biceps']), 'pulling');
  assert.equal(regionOfMuscles(['core']), 'core');
  assert.equal(regionOfMuscles(['cardiorespiratory system', 'calves']), 'legs');
  assert.equal(regionOfMuscles(['other']), null);
});
