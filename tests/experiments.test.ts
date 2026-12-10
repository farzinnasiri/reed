import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCommitmentDraft, formatCommitmentsForPrompt } from '../reed-engine/commitments';
import {
  experimentProblem,
  formatQuestionsForPrompt,
  openQuestionOf,
  questionsAfter,
  reviseQuestion,
  stateOfOpenQuestion,
  type OpenQuestion,
} from '../reed-engine/questions';
import { commitmentTool, TurnRecord } from '../reed-engine/tools/presentation';
import { questionTool } from '../reed-engine/tools/questions';
import type { TurnContext } from '../reed-engine/core/types';

// Experiments: a commitment that tests one explanation of an open question. The engine side:
// proposing one, what the question shows while it runs and once it ends, and the person's
// corrections the thinker can't undo.

const TODAY = '2026-12-10';
const KNEE: OpenQuestion = {
  key: 'left-knee-squat',
  question: 'Why does the left knee hurt in deep squats?',
  about: 'health',
  openedOn: '2026-12-01',
  explanations: [{ key: 'ankle-mobility', text: 'Stiff ankles push the knee forward at depth', confidence: 'guessing', test: 'Heel-elevated squats for a week' }],
  ruledOut: [],
};

function context(questions: OpenQuestion[] = [KNEE]): Pick<TurnContext, 'now' | 'person' | 'memory'> {
  return {
    now: Date.parse(`${TODAY}T12:00:00Z`),
    person: { displayName: 'Sam', timeZone: 'UTC', trainingProfile: null },
    memory: { mentalModel: null, mentalModelUpdatedOn: null, mentalModelRevisions: 0, journeys: [], notes: [], pastNoteCount: 0, journal: [], questions },
  };
}

const ANKLES = {
  title: 'Ankle mobility block',
  finishLine: '14 days of ankle mobility, then re-test the squat',
  dose: '5 minutes of ankle rocks',
  startsOn: TODAY,
  endsOn: '2026-12-23',
  targetCount: 14,
  experiment: { question: 'left-knee-squat', explanation: 'ankle-mobility', check: 'Ask whether the deep squat still hurts' },
};

test('propose_commitment carries the experiment when it tests a live explanation', async () => {
  const record = new TurnRecord();
  const answer = await commitmentTool(record, context()).invoke(ANKLES);
  assert.match(String(answer), /commitment card will appear/);
  assert.deepEqual(record.effects.commitment?.experiment, ANKLES.experiment);
  assert.match(record.describe().join(' '), /It is an experiment; at the end: Ask whether the deep squat still hurts\./);
});

test('an experiment needs an open question and a live explanation, which track_question may add earlier the same turn', async () => {
  const record = new TurnRecord();
  const saved = () => record.effects.commitment;
  const tool = commitmentTool(record, context());
  const unknown = await tool.invoke({ ...ANKLES, experiment: { ...ANKLES.experiment, explanation: 'weak-glutes' } });
  assert.match(String(unknown), /^Not proposed: "left-knee-squat" has no live explanation "weak-glutes"/);
  assert.equal(saved(), undefined);

  await questionTool(record, context()).invoke({ key: 'left-knee-squat', explanations: [{ key: 'weak-glutes', text: 'The hips give way at depth', confidence: 'guessing' }] });
  const now = await tool.invoke({ ...ANKLES, experiment: { ...ANKLES.experiment, explanation: 'weak-glutes' } });
  assert.match(String(now), /commitment card will appear/);
  assert.equal(saved()?.experiment?.explanation, 'weak-glutes');

  const closed = await commitmentTool(new TurnRecord(), context([])).invoke(ANKLES);
  assert.match(String(closed), /There is no open question "left-knee-squat"/);
});

test('the draft check keeps an experiment only with keys and something to check', () => {
  const base = { ...ANKLES };
  assert.deepEqual((checkCommitmentDraft(base, TODAY) as { experiment: unknown }).experiment, ANKLES.experiment);
  assert.equal(checkCommitmentDraft({ ...base, experiment: { ...ANKLES.experiment, check: ' ' } }, TODAY), 'An experiment needs what to check at the end.');
  assert.equal(checkCommitmentDraft({ ...base, experiment: { ...ANKLES.experiment, question: 'Left knee!' } }, TODAY), 'An experiment names its question and explanation by their keys.');
  const { experiment: _none, ...plain } = base;
  assert.equal('experiment' in (checkCommitmentDraft(plain, TODAY) as object), false);
});

test('the question shows the experiment while it runs, and its result until the explanation is updated', () => {
  const running = formatQuestionsForPrompt([{ ...KNEE, experiments: [{ explanation: 'ankle-mobility', title: 'Ankle mobility block', status: 'active', startsOn: TODAY, endsOn: '2026-12-23', progress: '6 of 14', check: 'Ask whether the deep squat still hurts' }] }]);
  assert.match(running, /\[ankle-mobility\].*\n {4}Being tested: "Ankle mobility block", 6 of 14, until 2026-12-23\. At the end: Ask whether the deep squat still hurts\./);

  const ended = formatQuestionsForPrompt([{ ...KNEE, experiments: [{ explanation: 'ankle-mobility', title: 'Ankle mobility block', status: 'ended', startsOn: TODAY, endsOn: '2026-12-23', progress: '"Ankle mobility block" closed at 11 of 14. That work counts.', check: 'Ask whether the deep squat still hurts' }] }]);
  assert.match(ended, /Experiment ended: "Ankle mobility block" closed at 11 of 14\. That work counts\. Now: Ask whether the deep squat still hurts\. Bring it up with them, then update this explanation with track_question/);

  const proposed = formatQuestionsForPrompt([{ ...KNEE, experiments: [{ explanation: 'ankle-mobility', title: 'Ankle mobility block', status: 'proposed', startsOn: TODAY, endsOn: '2026-12-23', progress: 'not started', check: 'Re-test' }] }]);
  assert.match(proposed, /Experiment proposed, not started yet: "Ankle mobility block" \(2026-12-10 to 2026-12-23\)/);
});

test('the commitments block says which ones are experiments', () => {
  const block = formatCommitmentsForPrompt([{ ...ANKLES, completedCount: 6, reserveSkips: 2, usedSkips: 0, status: 'active' }], TODAY);
  assert.match(block, /An experiment on \[left-knee-squat\] ankle-mobility\./);
});

test('an explanation the person ruled out stays ruled out: the thinker cannot bring it back', () => {
  const question: OpenQuestion = { ...KNEE, ruledOut: [{ key: 'too-much-volume', text: 'Too much squat volume', why: 'They ruled it out.', byThem: true }] };
  assert.match(formatQuestionsForPrompt([question]), /Ruled out by them \[too-much-volume\]/);
  const state = stateOfOpenQuestion(question);
  const back = reviseQuestion(state, { key: 'left-knee-squat', explanations: [{ key: 'too-much-volume', confidence: 'fairly_sure' }] }, { openOthers: 0, today: TODAY });
  assert.deepEqual(back, { ok: false, problems: ['They ruled out "too-much-volume" themselves. Leave it, or ask them about it.'] });
  // It survives the round trip through the prompt shape.
  assert.deepEqual(openQuestionOf(state).ruledOut, question.ruledOut);
});

test('questionsAfter replays this turn\'s changes and leaves out the ones that do not fit', () => {
  const states = questionsAfter([KNEE], [
    { key: 'left-knee-squat', explanations: [{ key: 'ankle-mobility', ruledOut: 'Heel lift changed nothing' }] },
    { key: 'nope', explanations: [{ key: 'x1', text: 'Missing its question', confidence: 'guessing' }] },
  ], TODAY);
  assert.equal(states.has('nope'), false);
  assert.equal(experimentProblem(states, { question: 'left-knee-squat', explanation: 'ankle-mobility' }), '"left-knee-squat" has no live explanation "ankle-mobility". Add it with track_question first.');
});
