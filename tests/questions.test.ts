import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatQuestionsForPrompt,
  MAX_LIVE_EXPLANATIONS,
  MAX_OPEN_QUESTIONS,
  openQuestionOf,
  reviseQuestion,
  stateOfOpenQuestion,
  type QuestionDraft,
  type QuestionState,
} from '../reed-engine/questions';
import { questionDrafts } from '../reed-engine/turns/memory-turns';

const ROOM = { openOthers: 0, today: '2026-11-20' };

function revise(current: QuestionState | null, change: QuestionDraft, room = ROOM) {
  const result = reviseQuestion(current, change, room);
  if (!result.ok) throw new Error(result.problems.join(' '));
  return result.state;
}

const KNEE: QuestionDraft = {
  key: 'left-knee-squat',
  ask: 'Why does the left knee hurt in deep squats?',
  about: 'health',
  explanations: [
    { key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing', test: 'Heel-elevated squats for a week' },
    { key: 'too-much-volume', text: 'Too much squat volume lately', confidence: 'fairly_sure', evidence: 'For: volume up 30% in October' },
  ],
};

test('a question opens with its explanations, and a change keeps what it leaves out', () => {
  const opened = revise(null, KNEE);
  assert.equal(opened.status, 'open');
  assert.equal(opened.openedOn, '2026-11-20');
  assert.deepEqual(opened.explanations.map(item => [item.key, item.status]), [['ankle-mobility', 'live'], ['too-much-volume', 'live']]);

  // Only the confidence: the text and the test stay.
  const firmer = revise(opened, { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'fairly_sure', evidence: 'For: pain only below parallel' }] });
  assert.deepEqual(firmer.explanations[0], { key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'fairly_sure', evidence: 'For: pain only below parallel', test: 'Heel-elevated squats for a week', status: 'live' });
  // The change never touched the state it came from.
  assert.equal(opened.explanations[0].confidence, 'guessing');
});

test('ruled out stays with the reason, and comes back into play when it is changed again', () => {
  const opened = revise(null, KNEE);
  const ruled = revise(opened, { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', ruledOut: 'Two weeks easier: no change' }] });
  assert.deepEqual(openQuestionOf(ruled).ruledOut, [{ key: 'too-much-volume', text: 'Too much squat volume lately', why: 'Two weeks easier: no change' }]);
  assert.deepEqual(openQuestionOf(ruled).explanations.map(item => item.key), ['ankle-mobility']);

  const back = revise(ruled, { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', evidence: 'For: hurt again after a big week' }] });
  assert.equal(back.explanations[1].status, 'live');
  assert.equal(back.explanations[1].why, undefined);
});

test('closing turns the explanation that held into a note in the conclusion\'s words; the rest stay untested', () => {
  const opened = revise(null, KNEE);
  const closed = revise(opened, { key: 'left-knee-squat', close: { conclusion: 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.', held: 'ankle-mobility' } });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.conclusion, 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.');
  assert.deepEqual(closed.explanations.map(item => [item.key, item.status]), [['ankle-mobility', 'settled'], ['too-much-volume', 'live']]);
  assert.equal(closed.explanations[0].text, 'The knee is an ankle-mobility issue: heel-elevated squats are pain-free.');

  // A closed question takes no changes until it is reopened; the one that became a note stays a note.
  assert.equal(reviseQuestion(closed, { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'confident' }] }, ROOM).ok, false);
  const reopened = revise(closed, { key: 'left-knee-squat', ask: 'Why is the left knee hurting again?' }, { ...ROOM, today: '2027-01-05' });
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.openedOn, '2027-01-05');
  assert.equal(reopened.conclusion, undefined);
  const reuse = reviseQuestion(reopened, { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', confidence: 'guessing' }] }, ROOM);
  assert.equal(reuse.ok, false);
  assert.match(!reuse.ok ? reuse.problems.join(' ') : '', /already became a note/);
});

test('every change is all or nothing, with a reason the thinker can act on', () => {
  const opened = revise(null, KNEE);
  const problems = (current: QuestionState | null, change: QuestionDraft, room = ROOM) => {
    const result = reviseQuestion(current, change, room);
    return result.ok ? '' : result.problems.join(' ');
  };
  assert.match(problems(null, { key: 'left-knee-squat' }), /Pass ask to open it/);
  assert.match(problems(null, { ...KNEE, key: 'Left Knee' }), /not a usable key/);
  assert.match(problems(null, KNEE, { ...ROOM, openOthers: MAX_OPEN_QUESTIONS }), /already have 5 open questions/);
  assert.match(problems(opened, { key: 'left-knee-squat', explanations: [{ key: 'iron', text: 'Low iron' }] }), /needs a confidence/);
  assert.match(problems(opened, { key: 'left-knee-squat', explanations: [{ key: 'unknown', ruledOut: 'Tried it, no change' }] }), /Explanation "unknown" needs some words/);
  assert.match(problems(opened, { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'no' }] }), /Say why "ankle-mobility"/);
  assert.match(problems(opened, { key: 'left-knee-squat', close: { conclusion: 'It was the shoes.', held: 'shoes' } }), /not a live explanation/);
  const crowded = [1, 2, 3].map(index => ({ key: `idea-${index}`, text: `Idea number ${index}`, confidence: 'guessing' as const }));
  assert.match(problems(opened, { key: 'left-knee-squat', explanations: crowded }), new RegExp(`At most ${MAX_LIVE_EXPLANATIONS}`));
  // A rejected change mentions every problem and changes nothing.
  assert.equal(opened.explanations.length, 2);
});

test('the prompt shows each open question where it stands, in days, and round-trips to state', () => {
  const state = revise(revise(null, KNEE), { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', ruledOut: 'Two weeks easier: no change' }] });
  const open = openQuestionOf(state);
  const text = formatQuestionsForPrompt([open]);
  assert.equal(text, [
    'Questions you are working out over days or weeks. Start from where each one stands, and don\'t suggest again what was ruled out. Update them with track_question:',
    '- [left-knee-squat] Why does the left knee hurt in deep squats? (open since 2026-11-20)',
    '  - [ankle-mobility] (guessing) Stiff ankles push the knee forward at depth. Test: Heel-elevated squats for a week.',
    '  - Ruled out [too-much-volume] Too much squat volume lately. Why: Two weeks easier: no change.',
  ].join('\n'));
  assert.equal(formatQuestionsForPrompt([]), '');
  assert.doesNotMatch(text, /—/);
  // What the tool starts a turn from is the same question.
  assert.deepEqual(openQuestionOf(stateOfOpenQuestion(open)), open);
});

test('a reflection\'s question changes leave out what it left null, and never bring back a ruled-out explanation', () => {
  const explanation = (key: string, ruledOut: string | null = null) => ({ key, text: 'Some words', confidence: 'guessing' as const, evidence: null, test: null, ruledOut });
  assert.deepEqual(questionDrafts([{ key: 'left-knee', ask: null, about: 'health', explanations: [explanation('ankles'), explanation('shoes', 'Same shoes all year'), explanation('volume')], close: null }], [
    { key: 'left-knee', question: 'Why?', about: 'health', openedOn: '2026-11-01', explanations: [], ruledOut: [{ key: 'ankles', text: 'Stiff ankles', why: 'Heels raised hurt the same' }] },
  ]), [{ key: 'left-knee', about: 'health', explanations: [{ key: 'shoes', text: 'Some words', confidence: 'guessing', ruledOut: 'Same shoes all year' }, { key: 'volume', text: 'Some words', confidence: 'guessing' }] }]);
  assert.deepEqual(questionDrafts([{ key: 'left-knee', ask: null, about: 'health', explanations: [], close: { conclusion: 'It was the ankles.', held: null } }]), [{ key: 'left-knee', about: 'health', close: { conclusion: 'It was the ankles.' } }]);
});
