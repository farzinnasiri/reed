// Questions Reed is working out over days or weeks ("why does the left knee hurt in deep
// squats"). A question holds its possible explanations, each with a confidence, the evidence for
// and against, and the cheapest test that would settle it. Explanations that were ruled out stay,
// with the reason, so Reed doesn't suggest them again. When one holds, the question closes and
// that explanation becomes an ordinary note.
//
// Pure and deterministic. The thinker's track_question tool (reed-engine/tools/questions.ts) and
// Convex (convex/questions.ts) both run `reviseQuestion`, so what the tool accepts during a turn
// is exactly what is saved with the reply.

export type QuestionAbout = 'health' | 'training' | 'person';
export type ExplanationConfidence = 'guessing' | 'fairly_sure' | 'confident';

export const MAX_OPEN_QUESTIONS = 5;
/** Explanations still in play on one question. */
export const MAX_LIVE_EXPLANATIONS = 4;
/** Everything a question has held: live, ruled out, and the one that became a note. */
export const MAX_EXPLANATIONS = 10;
/** Question changes one turn may save. */
export const MAX_QUESTION_CHANGES_PER_TURN = 8;
export const QUESTION_KEY_PATTERN = /^[a-z0-9-]{2,30}$/;
export const EXPLANATION_KEY_PATTERN = /^[a-z0-9-]{2,28}$/;
export const QUESTION_TEXT_LIMITS = { question: 200, explanation: 300, evidence: 300, test: 200, why: 200, conclusion: 400 } as const;
/** Skills a question remembers (reed-engine/skill-lifecycle.ts), most recent first. */
export const MAX_QUESTION_SKILLS = 3;

/** An explanation's belief key: "<question>--<explanation>", so it never collides with a note. */
export const explanationBeliefKey = (questionKey: string, explanationKey: string) => `${questionKey}--${explanationKey}`;

/** The conclusion a question gets when the person takes it off the list (convex/questions.ts). */
export const REMOVED_BY_THEM = 'They took this question off the list.';

export type Explanation = {
  key: string;
  text: string;
  confidence: ExplanationConfidence;
  /** For and against so far. */
  evidence?: string;
  /** The cheapest check that would confirm or rule it out. Stored as the belief's `whatWouldChangeIt`. */
  test?: string;
};

/**
 * A commitment that tests one explanation (an experiment), as the question shows it. `ended`: it
 * resolved and Reed has not updated the explanation since, so the result is still to reckon with.
 */
export type ExperimentView = {
  /** The explanation it tests. */
  explanation: string;
  title: string;
  status: 'proposed' | 'active' | 'ended';
  startsOn: string;
  endsOn: string;
  /** "6 of 14", or how it closed once it ended. */
  progress: string;
  /** What to look at when it ends: "re-test the deep squat". */
  check: string;
};

/** An open question as the prompt shows it. */
export type OpenQuestion = {
  key: string;
  question: string;
  about: QuestionAbout;
  /** Local day it was opened (or reopened). */
  openedOn: string;
  explanations: Explanation[];
  /** `byThem`: the person ruled it out in the app; it stays ruled out. */
  ruledOut: Array<{ key: string; text: string; why: string; byThem?: true }>;
  /** Experiments on its live explanations: proposed, running, or ended and waiting for Reed's update. */
  experiments?: ExperimentView[];
  /** Skills it was worked on with; they open again when a message touches it. */
  skills?: string[];
};

/**
 * A new explanation, or a change to one by key. A new one needs its text and confidence; a change
 * keeps whatever it leaves out. `ruledOut` (why) rules it out; any other change to a ruled-out one
 * brings it back into play.
 */
export type ExplanationChange = Partial<Omit<Explanation, 'key'>> & { key: string; ruledOut?: string };

/** One change the thinker makes to a question. Saved with the reply, in order. */
export type QuestionDraft = {
  key: string;
  /** The question. Opens it (or reopens a closed one); on an open question it rewords it. */
  ask?: string;
  about?: QuestionAbout;
  explanations?: ExplanationChange[];
  /** Closes it. `held` names the explanation that held; it becomes a note in the conclusion's words. */
  close?: { conclusion: string; held?: string };
  /** Set by the turn, not the thinker: the skills open while it was worked on. Merged into the question's. */
  skills?: string[];
};

/**
 * `settled`: it became an ordinary note when the question closed (and may since have moved on).
 * `byThem`: the person ruled it out or said it was the one; nothing Reed does changes it.
 */
export type ExplanationState = Explanation & { status: 'live' | 'ruled_out' | 'settled'; why?: string; byThem?: true };

/** Everything about one question, as both the tool and Convex see it. */
export type QuestionState = {
  key: string;
  question: string;
  about: QuestionAbout;
  status: 'open' | 'closed';
  openedOn: string;
  conclusion?: string;
  explanations: ExplanationState[];
};

type Room = {
  /** Open questions other than this one. */
  openOthers: number;
  /** Local day, YYYY-MM-DD. */
  today: string;
};

const clip = (text: string, limit: number) => text.trim().slice(0, limit);

/**
 * Applies one change to a question, all or nothing. Returns the new state, or what is wrong with
 * the change (in words the thinker can act on) and leaves the question as it was.
 */
export function reviseQuestion(current: QuestionState | null, change: QuestionDraft, room: Room): { ok: true; state: QuestionState } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (!QUESTION_KEY_PATTERN.test(change.key)) return { ok: false, problems: [`"${change.key}" is not a usable key: 2 to 30 lowercase letters, digits or hyphens.`] };
  const ask = change.ask?.trim();
  if (!current && !ask) return { ok: false, problems: [`There is no question "${change.key}". Pass ask to open it.`] };

  const opening = Boolean(ask) && current?.status !== 'open';
  if (opening && room.openOthers >= MAX_OPEN_QUESTIONS) {
    return { ok: false, problems: [`You already have ${MAX_OPEN_QUESTIONS} open questions. Close one before opening another.`] };
  }
  if (!opening && current?.status === 'closed') return { ok: false, problems: [`"${change.key}" is closed. Pass ask to reopen it.`] };

  const state: QuestionState = current
    ? { ...current, explanations: current.explanations.map(item => ({ ...item })) }
    : { key: change.key, question: '', about: change.about ?? 'training', status: 'open', openedOn: room.today, explanations: [] };
  if (ask) state.question = clip(ask, QUESTION_TEXT_LIMITS.question);
  if (change.about) state.about = change.about;
  if (opening) {
    state.status = 'open';
    state.openedOn = room.today;
    delete state.conclusion;
  }

  for (const item of change.explanations ?? []) {
    const problem = reviseExplanation(state, item);
    if (problem) problems.push(problem);
  }

  if (change.close) {
    const conclusion = clip(change.close.conclusion, QUESTION_TEXT_LIMITS.conclusion);
    const held = change.close.held ? state.explanations.find(explanation => explanation.key === change.close!.held) : null;
    if (conclusion.length < 3) problems.push('A closed question needs its conclusion.');
    else if (change.close.held && held?.status !== 'live') problems.push(`"${change.close.held}" is not a live explanation, so it can't be the one that held.`);
    else {
      state.status = 'closed';
      state.conclusion = conclusion;
      // The one that held becomes an ordinary note, in the conclusion's words. The others stay as
      // they were: untested, not ruled out, and back in play if the question reopens.
      if (held) Object.assign(held, { status: 'settled', text: conclusion });
    }
  }

  const live = state.explanations.filter(explanation => explanation.status === 'live').length;
  if (live > MAX_LIVE_EXPLANATIONS) problems.push(`At most ${MAX_LIVE_EXPLANATIONS} explanations stay in play on one question. Rule one out first, or keep only the likeliest.`);
  if (state.explanations.length > MAX_EXPLANATIONS) problems.push(`"${change.key}" has held ${MAX_EXPLANATIONS} explanations. Close it and open a sharper question.`);
  if (!state.question) problems.push('The question needs words.');
  return problems.length ? { ok: false, problems } : { ok: true, state };
}

/** Applies one explanation change to the state in place. Returns what is wrong with it, if anything. */
function reviseExplanation(state: QuestionState, item: ExplanationChange): string | null {
  if (!EXPLANATION_KEY_PATTERN.test(item.key)) return `"${item.key}" is not a usable explanation key: 2 to 28 lowercase letters, digits or hyphens.`;
  const index = state.explanations.findIndex(explanation => explanation.key === item.key);
  const existing = index >= 0 ? state.explanations[index] : undefined;
  if (existing?.status === 'settled') return `"${item.key}" already became a note when the question closed. Use another key.`;
  if (existing?.byThem) return `They ruled out "${item.key}" themselves. Leave it, or ask them about it.`;
  const text = item.text === undefined ? existing?.text : clip(item.text, QUESTION_TEXT_LIMITS.explanation);
  const confidence = item.confidence ?? existing?.confidence;
  if (!text || text.length < 3) return `Explanation "${item.key}" needs some words.`;
  if (!confidence) return `Explanation "${item.key}" needs a confidence.`;
  const evidence = item.evidence === undefined ? existing?.evidence : clip(item.evidence, QUESTION_TEXT_LIMITS.evidence);
  const test = item.test === undefined ? existing?.test : clip(item.test, QUESTION_TEXT_LIMITS.test);
  const why = item.ruledOut === undefined ? undefined : clip(item.ruledOut, QUESTION_TEXT_LIMITS.why);
  if (why !== undefined && why.length < 3) return `Say why "${item.key}" is ruled out.`;
  const next: ExplanationState = {
    key: item.key,
    text,
    confidence,
    status: why ? 'ruled_out' : 'live',
    ...(evidence ? { evidence } : {}),
    ...(test ? { test } : {}),
    ...(why ? { why } : {}),
  };
  if (existing) state.explanations[index] = next;
  else state.explanations.push(next);
  return null;
}

/** The open question as the prompt shows it. */
export function openQuestionOf(state: QuestionState): OpenQuestion {
  const strip = ({ status: _status, why: _why, byThem: _byThem, ...explanation }: ExplanationState): Explanation => explanation;
  return {
    key: state.key,
    question: state.question,
    about: state.about,
    openedOn: state.openedOn,
    explanations: state.explanations.filter(item => item.status === 'live').map(strip),
    ruledOut: state.explanations.filter(item => item.status === 'ruled_out').map(item => ({ key: item.key, text: item.text, why: item.why ?? '', ...(item.byThem ? { byThem: true as const } : {}) })),
  };
}

/** An open question from the prompt, back as state the tool can revise. */
export function stateOfOpenQuestion(question: OpenQuestion): QuestionState {
  return {
    key: question.key,
    question: question.question,
    about: question.about,
    status: 'open',
    openedOn: question.openedOn,
    explanations: [
      ...question.explanations.map(item => ({ ...item, status: 'live' as const })),
      ...question.ruledOut.map(item => ({ key: item.key, text: item.text, confidence: 'guessing' as const, status: 'ruled_out' as const, why: item.why, ...(item.byThem ? { byThem: true as const } : {}) })),
    ],
  };
}

/**
 * Where the open questions stand after the changes this turn has made so far, in order. Lets
 * another tool (propose_commitment) see a question or explanation track_question opened earlier
 * in the same turn. Changes that don't fit are left out, as the save would skip them.
 */
export function questionsAfter(open: readonly OpenQuestion[], drafts: readonly QuestionDraft[], today: string) {
  const states = new Map<string, QuestionState>(open.map(question => [question.key, stateOfOpenQuestion(question)]));
  for (const draft of drafts) {
    const openOthers = [...states.values()].filter(state => state.status === 'open' && state.key !== draft.key).length;
    const result = reviseQuestion(states.get(draft.key) ?? null, draft, { openOthers, today });
    if (result.ok) states.set(draft.key, result.state);
  }
  return states;
}

/** Why an experiment can't test `question`/`explanation` right now, or null when it can. */
export function experimentProblem(states: ReadonlyMap<string, QuestionState>, link: { question: string; explanation: string }) {
  const state = states.get(link.question);
  if (!state || state.status !== 'open') return `There is no open question "${link.question}". Open it with track_question first.`;
  if (!state.explanations.some(item => item.key === link.explanation && item.status === 'live')) return `"${link.question}" has no live explanation "${link.explanation}". Add it with track_question first.`;
  return null;
}

const CONFIDENCE_WORDS: Record<ExplanationConfidence, string> = { guessing: 'guessing', fairly_sure: 'fairly sure', confident: 'confident' };
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * The open questions for the thinker's view of the person. Part of the cached system prompt, so
 * it carries days, not times, and changes only when a question does.
 */
export function formatQuestionsForPrompt(questions: readonly OpenQuestion[]) {
  if (!questions.length) return '';
  const lines = ['Questions you are working out over days or weeks. Start from where each one stands, and don\'t suggest again what was ruled out. Update them with track_question:'];
  for (const question of questions) {
    lines.push(`- [${question.key}] ${question.question} (open since ${question.openedOn})`);
    for (const item of question.explanations) {
      const parts = [`(${CONFIDENCE_WORDS[item.confidence]})`, sentence(item.text), item.evidence ? `Evidence: ${sentence(item.evidence)}` : null, item.test ? `Test: ${sentence(item.test)}` : null];
      lines.push(`  - [${item.key}] ${parts.filter(Boolean).join(' ')}`);
      for (const experiment of question.experiments ?? []) if (experiment.explanation === item.key) lines.push(`    ${experimentLine(experiment)}`);
    }
    for (const item of question.ruledOut) lines.push(`  - Ruled out${item.byThem ? ' by them' : ''} [${item.key}] ${sentence(item.text)} Why: ${sentence(item.why)}`);
    if (!question.explanations.length && !question.ruledOut.length) lines.push('  - No explanations yet.');
  }
  return lines.join('\n');
}

function experimentLine(experiment: ExperimentView) {
  const check = `At the end: ${sentence(experiment.check)}`;
  if (experiment.status === 'proposed') return `Experiment proposed, not started yet: "${experiment.title}" (${experiment.startsOn} to ${experiment.endsOn}). ${check}`;
  if (experiment.status === 'active') return `Being tested: "${experiment.title}", ${experiment.progress}, until ${experiment.endsOn}. ${check}`;
  return `Experiment ended: ${sentence(experiment.progress)} Now: ${sentence(experiment.check)} Bring it up with them, then update this explanation with track_question (stronger, weaker or ruled out).`;
}

/** A question's skills after a turn worked on it: the turn's first, then what it had, at most MAX_QUESTION_SKILLS. */
export function mergeQuestionSkills(fromTurn: readonly string[] | undefined, had: readonly string[] | undefined): string[] {
  return [...new Set([...(fromTurn ?? []), ...(had ?? [])])].slice(0, MAX_QUESTION_SKILLS);
}
