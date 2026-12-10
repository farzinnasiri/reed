import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { findBelief, localToday, makeRoom } from './beliefs';
import type { BeliefScope } from './memoryModelValues';
import type { NoteKind } from './reedEngineValues';
import {
  MAX_EXPLANATIONS,
  MAX_OPEN_QUESTIONS,
  openQuestionOf,
  reviseQuestion,
  type ExplanationState,
  type OpenQuestion,
  type QuestionAbout,
  type QuestionDraft,
  type QuestionState,
} from '../reed-engine/questions';

// Questions Reed is working out over days or weeks. The question is a row here; its explanations
// are beliefs with `questionKey` (status hypothesis or ruled_out), keyed "<question>--<explanation>"
// so they never collide with a note. Only a turn writes them, through `applyQuestionDraft`, which
// runs the same `reviseQuestion` the thinker's tool ran. When a question closes, the explanation
// that held becomes an active belief: an ordinary note.

const SCOPE: Record<QuestionAbout, BeliefScope> = { health: 'health', training: 'training', person: 'person' };
const KIND: Record<QuestionAbout, NoteKind> = { health: 'health', training: 'observation', person: 'fact' };

export const explanationBeliefKey = (questionKey: string, explanationKey: string) => `${questionKey}--${explanationKey}`;

function explanationOf(belief: Doc<'beliefs'>, questionKey: string): ExplanationState {
  return {
    key: belief.key.slice(questionKey.length + 2),
    text: belief.statement,
    confidence: belief.confidence,
    ...(belief.evidenceSummary ? { evidence: belief.evidenceSummary } : {}),
    ...(belief.whatWouldChangeIt ? { test: belief.whatWouldChangeIt } : {}),
    status: belief.status === 'hypothesis' ? 'live' : belief.status === 'ruled_out' ? 'ruled_out' : 'settled',
    ...(belief.status === 'ruled_out' ? { why: belief.retiredReason ?? '' } : {}),
  };
}

async function loadQuestion(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, row: Doc<'questions'>) {
  const beliefs = (await ctx.db.query('beliefs').withIndex('by_profile_id_and_question_key', q => q.eq('profileId', profileId).eq('questionKey', row.key)).take(MAX_EXPLANATIONS + 1))
    .filter(belief => belief.key.startsWith(`${row.key}--`))
    .sort((a, b) => a.createdAt - b.createdAt);
  const state: QuestionState = {
    key: row.key,
    question: row.question,
    about: row.about,
    status: row.status,
    openedOn: row.openedOn,
    ...(row.conclusion ? { conclusion: row.conclusion } : {}),
    explanations: beliefs.map(belief => explanationOf(belief, row.key)),
  };
  return { beliefs, state };
}

/** The open questions, oldest first, as the engine's prompt shows them. */
export async function readOpenQuestions(ctx: QueryCtx, profileId: Id<'profiles'>): Promise<OpenQuestion[]> {
  const rows = await ctx.db.query('questions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'open')).take(MAX_OPEN_QUESTIONS);
  const loaded = await Promise.all(rows.sort((a, b) => a.createdAt - b.createdAt).map(row => loadQuestion(ctx, profileId, row)));
  return loaded.map(({ state }) => openQuestionOf(state));
}

/** Recall: questions (open or closed, with their conclusion) and explanations ruled out, by words. */
export async function recallQuestions(ctx: QueryCtx, profileId: Id<'profiles'>, words: string) {
  const [questions, ruledOut] = await Promise.all([
    ctx.db.query('questions').withSearchIndex('search_text', q => q.search('question', words).eq('profileId', profileId)).take(5),
    ctx.db.query('beliefs').withSearchIndex('search_text', q => q.search('statement', words).eq('profileId', profileId).eq('status', 'ruled_out')).take(8),
  ]);
  return {
    questions: questions.map(row => ({ key: row.key, question: row.question, status: row.status, openedOn: row.openedOn, ...(row.conclusion ? { conclusion: row.conclusion } : {}) })),
    ruledOut: ruledOut.map(belief => ({ question: belief.questionKey ?? null, text: belief.statement, why: belief.retiredReason ?? null, asOf: belief.asOf ?? null })),
  };
}

const sameExplanation = (a: ExplanationState | undefined, b: ExplanationState) => Boolean(a)
  && a!.text === b.text && a!.confidence === b.confidence && a!.evidence === b.evidence && a!.test === b.test && a!.status === b.status && a!.why === b.why;

/**
 * Saves one change from a turn, all or nothing. Skipped when it no longer fits where the question
 * stands (another reply moved it, or the open-question cap filled up meanwhile).
 */
export async function applyQuestionDraft(ctx: MutationCtx, profileId: Id<'profiles'>, draft: QuestionDraft): Promise<'saved' | 'skipped'> {
  const row = await ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', draft.key)).first();
  const loaded = row ? await loadQuestion(ctx, profileId, row) : null;
  const open = await ctx.db.query('questions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'open')).take(MAX_OPEN_QUESTIONS + 1);
  const today = await localToday(ctx, profileId);
  const result = reviseQuestion(loaded?.state ?? null, draft, { openOthers: open.filter(question => question.key !== draft.key).length, today });
  if (!result.ok) return 'skipped';
  const next = result.state;
  const before = new Map((loaded?.state.explanations ?? []).map(item => [item.key, item]));
  const aboutChanged = Boolean(loaded) && loaded!.state.about !== next.about;
  const changed = next.explanations.filter(item => !sameExplanation(before.get(item.key), item) || (aboutChanged && item.status !== 'settled'));

  // Check everything before writing anything: a new key must be free, and a note that settles needs room.
  for (const item of changed) {
    if (before.has(item.key)) continue;
    if (await findBelief(ctx, profileId, explanationBeliefKey(next.key, item.key))) return 'skipped';
  }
  if (changed.some(item => item.status === 'settled') && !await makeRoom(ctx, profileId)) return 'skipped';

  const now = Date.now();
  const fields = { question: next.question, about: next.about, status: next.status, openedOn: next.openedOn, conclusion: next.conclusion, updatedAt: now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert('questions', { profileId, key: next.key, createdAt: now, ...fields });

  for (const item of changed) {
    const key = explanationBeliefKey(next.key, item.key);
    const belief = {
      scope: SCOPE[next.about],
      kind: KIND[next.about],
      statement: item.text,
      confidence: item.confidence,
      evidenceSummary: item.evidence,
      // Once it is a note, the test that would settle it is done.
      whatWouldChangeIt: item.status === 'settled' ? undefined : item.test,
      source: 'inferred' as const,
      asOf: today,
      status: item.status === 'live' ? 'hypothesis' as const : item.status === 'ruled_out' ? 'ruled_out' as const : 'active' as const,
      questionKey: next.key,
      retiredReason: item.status === 'ruled_out' ? item.why : undefined,
      retiredBy: undefined,
      updatedAt: now,
    };
    const existing = loaded?.beliefs.find(candidate => candidate.key === key);
    if (existing) await ctx.db.patch(existing._id, belief);
    else await ctx.db.insert('beliefs', { profileId, key, createdAt: now, ...belief });
  }
  return 'saved';
}
