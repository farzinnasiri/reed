import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { findBelief, localToday, makeRoom } from './beliefs';
import { withCount } from './commitments';
import type { BeliefScope } from './memoryModelValues';
import { requireViewerProfile } from './profiles';
import { loadProfileTimeZone } from './profileTimeZone';
import type { NoteKind } from './reedEngineValues';
import { isResolved, progressText } from '../reed-engine/commitments';
import {
  explanationBeliefKey,
  MAX_EXPLANATIONS,
  MAX_OPEN_QUESTIONS,
  mergeQuestionSkills,
  openQuestionOf,
  REMOVED_BY_THEM,
  reviseQuestion,
  type ExperimentView,
  type ExplanationState,
  type OpenQuestion,
  type QuestionAbout,
  type QuestionDraft,
  type QuestionState,
} from '../reed-engine/questions';

// Questions Reed is working out over days or weeks. The question is a row here; its explanations
// are beliefs with `questionKey` (status hypothesis or ruled_out), keyed "<question>--<explanation>"
// so they never collide with a note. A turn writes them through `applyQuestionDraft`, which runs
// the same `reviseQuestion` the thinker's tool ran; the person corrects them on the Map through the
// same function, and their correction sticks (`editedByPerson`). When a question closes, the
// explanation that held becomes an active belief: an ordinary note.
//
// An experiment is a commitment that tests one explanation (`commitments.experiment`). The question
// shows it while it is proposed or running, and its result once it ends, until the explanation is
// updated after that.

const SCOPE: Record<QuestionAbout, BeliefScope> = { health: 'health', training: 'training', person: 'person' };
const KIND: Record<QuestionAbout, NoteKind> = { health: 'health', training: 'observation', person: 'fact' };
/** Experiments looked at per question, newest first. */
const EXPERIMENTS_READ = 10;
const SETTLED_SHOWN = 2;
const SETTLED_READ = 20;
const SETTLED_SHOWN_DAYS = 30;

export { explanationBeliefKey };

function explanationOf(belief: Doc<'beliefs'>, questionKey: string): ExplanationState {
  return {
    key: belief.key.slice(questionKey.length + 2),
    text: belief.statement,
    confidence: belief.confidence,
    ...(belief.evidenceSummary ? { evidence: belief.evidenceSummary } : {}),
    ...(belief.whatWouldChangeIt ? { test: belief.whatWouldChangeIt } : {}),
    status: belief.status === 'hypothesis' ? 'live' : belief.status === 'ruled_out' ? 'ruled_out' : 'settled',
    ...(belief.status === 'ruled_out' ? { why: belief.retiredReason ?? '' } : {}),
    ...(belief.editedByPerson && belief.status !== 'hypothesis' ? { byThem: true as const } : {}),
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

/**
 * The experiments on a question's live explanations: proposed or running, and ended ones whose
 * explanation has not changed since (the result Reed still has to reckon with). Oldest first.
 */
async function readExperiments(ctx: QueryCtx, profileId: Id<'profiles'>, questionKey: string, beliefs: Array<Doc<'beliefs'>>, now: number, zone: string): Promise<ExperimentView[]> {
  const live = new Map(beliefs.filter(belief => belief.status === 'hypothesis').map(belief => [belief.key.slice(questionKey.length + 2), belief]));
  if (!live.size) return [];
  const rows = await ctx.db.query('commitments').withIndex('by_profile_id_and_experiment_question', q => q.eq('profileId', profileId).eq('experiment.question', questionKey)).order('desc').take(EXPERIMENTS_READ);
  const shown: ExperimentView[] = [];
  for (const row of rows.reverse()) {
    const explanation = row.experiment ? live.get(row.experiment.explanation) : undefined;
    if (!row.experiment || !explanation) continue;
    const base = { explanation: row.experiment.explanation, title: row.title, startsOn: row.startsOn, endsOn: row.endsOn, check: row.experiment.check };
    if (row.status === 'proposed') shown.push({ ...base, status: 'proposed', progress: 'not started' });
    else if (row.status === 'active') {
      const counted = await withCount(ctx, row, now, zone);
      shown.push({ ...base, status: 'active', progress: counted.progressLabel ?? progressText(counted) });
    } else if (isResolved(row.status) && (row.resolvedAt ?? 0) >= explanation.updatedAt) {
      shown.push({ ...base, status: 'ended', progress: row.resolutionSummary ?? `"${row.title}" ended at ${progressText(row)}` });
    }
  }
  return shown;
}

/** The open questions, oldest first, with their experiments, as the engine's prompt (and the Map) show them. */
export async function readOpenQuestions(ctx: QueryCtx, profileId: Id<'profiles'>, now: number, zone: string): Promise<OpenQuestion[]> {
  const rows = await ctx.db.query('questions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'open')).take(MAX_OPEN_QUESTIONS);
  const sorted = rows.sort((a, b) => a.createdAt - b.createdAt);
  const loaded = await Promise.all(sorted.map(row => loadQuestion(ctx, profileId, row)));
  return await Promise.all(loaded.map(async ({ beliefs, state }, index) => {
    const experiments = await readExperiments(ctx, profileId, state.key, beliefs, now, zone);
    const skills = sorted[index].skills;
    return { ...openQuestionOf(state), ...(experiments.length ? { experiments } : {}), ...(skills?.length ? { skills } : {}) };
  }));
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
 * Saves one change, all or nothing. Skipped when it no longer fits where the question stands
 * (another reply moved it, or the open-question cap filled up meanwhile). `turn`: Reed, saved with a
 * reply; he can't reopen a question the person closed or change an explanation they ruled out.
 * `person`: their correction on the Map, which then sticks.
 */
export async function applyQuestionDraft(ctx: MutationCtx, profileId: Id<'profiles'>, draft: QuestionDraft, writer: 'turn' | 'person' = 'turn'): Promise<'saved' | 'skipped'> {
  const byPerson = writer === 'person';
  const row = await ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', draft.key)).first();
  if (!byPerson && row?.editedByPerson && row.status === 'closed') return 'skipped';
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
  const skills = mergeQuestionSkills(draft.skills, row?.skills);
  const fields = { question: next.question, about: next.about, status: next.status, openedOn: next.openedOn, conclusion: next.conclusion, skills: skills.length ? skills : undefined, ...(byPerson ? { editedByPerson: true } : {}), updatedAt: now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert('questions', { profileId, key: next.key, createdAt: now, ...fields });

  for (const item of changed) {
    const key = explanationBeliefKey(next.key, item.key);
    const belief = {
      scope: SCOPE[next.about],
      kind: KIND[next.about],
      statement: item.text,
      // The person saying "this was it" makes it certain, and theirs.
      confidence: byPerson && item.status === 'settled' ? 'confident' as const : item.confidence,
      evidenceSummary: item.evidence,
      // Once it is a note, the test that would settle it is done.
      whatWouldChangeIt: item.status === 'settled' ? undefined : item.test,
      source: byPerson && item.status === 'settled' ? 'user' as const : 'inferred' as const,
      asOf: today,
      status: item.status === 'live' ? 'hypothesis' as const : item.status === 'ruled_out' ? 'ruled_out' as const : 'active' as const,
      questionKey: next.key,
      retiredReason: item.status === 'ruled_out' ? item.why : undefined,
      retiredBy: byPerson && item.status === 'ruled_out' ? 'person' as const : undefined,
      editedByPerson: byPerson ? true : undefined,
      updatedAt: now,
    };
    const existing = loaded?.beliefs.find(candidate => candidate.key === key);
    if (existing) await ctx.db.patch(existing._id, belief);
    else await ctx.db.insert('beliefs', { profileId, key, createdAt: now, ...belief });
  }
  return 'saved';
}

// What the person sees on the Map, and their corrections. Each correction runs through
// `applyQuestionDraft` as the person, so it follows the same rules as Reed's changes and sticks.

/** What Reed is working out: the open questions with their experiments, and the latest settled ones. */
export const listMine = query({
  // `now`: the client's clock rounded to five minutes (AGENTS.md invariant 10); it counts running experiments.
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const profile = await requireViewerProfile(ctx);
    const zone = await loadProfileTimeZone(ctx, profile._id);
    const [open, closed] = await Promise.all([
      readOpenQuestions(ctx, profile._id, now, zone),
      ctx.db.query('questions').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'closed')).order('desc').take(SETTLED_READ),
    ]);
    const settled = closed
      .filter(row => row.conclusion && row.conclusion !== REMOVED_BY_THEM && now - row.updatedAt <= SETTLED_SHOWN_DAYS * 86_400_000)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, SETTLED_SHOWN)
      .map(row => ({ key: row.key, question: row.question, conclusion: row.conclusion! }));
    return { open, settled };
  },
});

async function correct(ctx: MutationCtx, draft: QuestionDraft) {
  const profile = await requireViewerProfile(ctx);
  const row = await ctx.db.query('questions').withIndex('by_profile_id_and_key', q => q.eq('profileId', profile._id).eq('key', draft.key)).first();
  if (row?.status !== 'open') throw new ConvexError('That question is already settled.');
  if (await applyQuestionDraft(ctx, profile._id, draft, 'person') === 'skipped') throw new ConvexError('That didn\'t save. Try again.');
}

/** "Not this": the explanation is ruled out, and Reed won't bring it back. */
export const ruleOutExplanation = mutation({
  args: { question: v.string(), explanation: v.string() },
  returns: v.null(),
  handler: async (ctx, { question, explanation }) => {
    await correct(ctx, { key: question, explanations: [{ key: explanation, ruledOut: 'They ruled it out.' }] });
    return null;
  },
});

/** "This was it": the question closes and the explanation becomes a note in its own words, theirs now. */
export const confirmExplanation = mutation({
  args: { question: v.string(), explanation: v.string() },
  returns: v.null(),
  handler: async (ctx, { question, explanation }) => {
    const profile = await requireViewerProfile(ctx);
    const belief = await findBelief(ctx, profile._id, explanationBeliefKey(question, explanation));
    if (belief?.status !== 'hypothesis' || belief.questionKey !== question) throw new ConvexError('That explanation has moved on.');
    await correct(ctx, { key: question, close: { conclusion: belief.statement, held: explanation } });
    return null;
  },
});

/** The question isn't one: it closes, and Reed doesn't open it again. */
export const removeQuestion = mutation({
  args: { question: v.string() },
  returns: v.null(),
  handler: async (ctx, { question }) => {
    await correct(ctx, { key: question, close: { conclusion: REMOVED_BY_THEM } });
    return null;
  },
});
