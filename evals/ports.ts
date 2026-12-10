import { internal } from '../convex/_generated/api';
import { classifyReentry } from '../convex/reed';
import type { DataRequest } from '../convex/reedEngineData';
import type { ConversationMessage, EnginePorts, OpenQuestion, QuestionDraft, TurnContext, TurnEffects, TurnPort } from '../reed-engine';
import { isActiveContextEmpty } from '../reed-engine/active-context';
import { mergeQuestionSkills, openQuestionOf, reviseQuestion, stateOfOpenQuestion } from '../reed-engine/questions';
import type { PersonaBackend } from './backend';
import type { EvalCase } from './types';

// The engine's ports for an eval, over a persona's in-memory backend. Reads go through the same
// Convex queries the app uses (convex/reedEngine.ts `buildPorts`). Proposals are checked but
// never saved: there is no conversation turn to attach them to, and nothing may change between
// cases that share a backend.

export function evalPorts(backend: PersonaBackend, now: number): EnginePorts {
  const { t, profileId } = backend;
  const data = (request: DataRequest) => t.query(internal.reedEngineData.runDataTool, { profileId, now, request });
  return {
    data: {
      summarize: range => data({ tool: 'summarize', range }),
      listSessions: args => data({ tool: 'listSessions', ...args }),
      getSession: sessionId => data({ tool: 'getSession', sessionId }),
      listSets: args => data({ tool: 'listSets', ...args }),
      analyze: args => data({ tool: 'analyze', ...args }),
      exerciseHistory: args => data({ tool: 'exerciseHistory', ...args }),
      bodyweight: range => data({ tool: 'bodyweight', range }),
      goals: status => data({ tool: 'goals', status }),
      searchExercises: (query, limit) => data({ tool: 'searchExercises', query, limit }),
      planningOptions: () => t.query(internal.plannedSessions.loadPlanningContext, { profileId }),
      workoutOptions: async () => (await t.query(internal.reedSessionActions.loadSessionActionContext, { profileId })) ?? { activeWorkout: null, note: 'No workout in progress, or swaps are not enabled for this person.' },
    },
    memory: {
      recall: args => t.query(internal.reedEngineData.recall, { profileId, ...args }),
    },
    actions: {
      checkPlan: async plan => {
        const { choices } = await t.query(internal.plannedSessions.loadPlanningContext, { profileId });
        const proposal = plan as { title?: string; exercises?: Array<{ exerciseCatalogId?: string }> };
        const allowed = new Set(choices.map(choice => String(choice.exerciseCatalogId)));
        if (!proposal.exercises?.length || proposal.exercises.some(exercise => !allowed.has(String(exercise.exerciseCatalogId)))) {
          return { ok: false, error: 'The plan did not validate. Check that every exerciseCatalogId comes from planning_options and set counts are 1-8.' };
        }
        return { ok: true, summary: `"${proposal.title ?? 'Plan'}", ${proposal.exercises.length} exercises` };
      },
      checkWorkoutSwap: async () => ({ ok: false, error: 'The swap did not validate. Swaps are only available for an exercise not yet logged in the active workout, using ids and the revision from workout_options.' }),
      checkJob: async () => ({ ok: true, summary: 'room for a job' }),
    },
  };
}

/**
 * What the engine knows at the start of a case, assembled like a chat reply in production:
 * the person's context and memory from the backend, the conversation before the moment, and
 * the case's overrides.
 */
export async function evalContext(backend: PersonaBackend, evalCase: Pick<EvalCase, 'agreement' | 'reentry' | 'recentMessages' | 'extraNotes'>, now: number): Promise<TurnContext> {
  const { t, profileId, persona } = backend;
  const [person, memory] = await Promise.all([
    t.query(internal.reedEngineData.loadPersonContext, { profileId, now }),
    t.query(internal.reedEngineData.loadMemory, { profileId, now }),
  ]);
  const earlier = evalCase.recentMessages ?? persona.conversation.filter(message => message.at < now);
  const lastMessageAt = earlier.at(-1)?.at ?? null;
  const reentry = classifyReentry(lastMessageAt, now);
  const recentMessages = earlier.slice(-reentry.recentTurnCount);
  return {
    now,
    person: { displayName: person.displayName, timeZone: person.timeZone, trainingProfile: person.trainingProfile },
    memory: { ...memory, notes: [...memory.notes, ...(evalCase.extraNotes ?? []).map(note => ({ ...note, updatedAt: now }))] },
    appState: person.appState,
    timeline: person.timeline,
    reentry: evalCase.reentry ?? reentry.state,
    lastMessageAt,
    recentMessages,
    olderReactions: [],
    momentum: person.momentum,
    state: person.state,
    agreement: { ...person.agreement, ...evalCase.agreement },
    workoutContext: null,
    images: [],
    widgetChoices: { sessions: person.widgetChoices.sessions.map(session => ({ sessionId: session.sessionId, endedAt: session.endedAt })), presets: person.widgetChoices.presets },
  };
}

/**
 * The context for the next message in a scripted conversation: the exchange so far is now history,
 * and the active context the last turn left is carried over as the thread would keep it. Question
 * changes are applied the way convex/questions.ts saves them, so a question opened in one turn
 * (and the skills it remembers) is there for the next.
 */
export function continueContext(context: TurnContext, exchange: ConversationMessage[], now: number, effects?: Pick<TurnEffects, 'activeContext' | 'questions'>): TurnContext {
  const recentMessages = [...context.recentMessages, ...exchange];
  const activeContext = effects?.activeContext ? (isActiveContextEmpty(effects.activeContext) ? null : effects.activeContext) : context.activeContext;
  const memory = effects?.questions?.length ? { ...context.memory, questions: applyQuestions(context.memory.questions ?? [], effects.questions, localDay(now, context.person.timeZone)) } : context.memory;
  return { ...context, now, memory, recentMessages, lastMessageAt: recentMessages.at(-1)?.at ?? context.lastMessageAt, reentry: 'hot', activeContext };
}

const localDay = (now: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(now));

/** The open questions after a turn's changes, skipping any that no longer apply (as Convex does). */
function applyQuestions(questions: readonly OpenQuestion[], drafts: readonly QuestionDraft[], today: string): OpenQuestion[] {
  const states = new Map(questions.map(question => [question.key, { state: stateOfOpenQuestion(question), skills: question.skills }]));
  for (const draft of drafts) {
    const current = states.get(draft.key);
    const openOthers = [...states.values()].filter(entry => entry.state.status === 'open' && entry.state.key !== draft.key).length;
    const result = reviseQuestion(current?.state ?? null, draft, { openOthers, today });
    if (result.ok) states.set(draft.key, { state: result.state, skills: mergeQuestionSkills(draft.skills, current?.skills) });
  }
  return [...states.values()]
    .filter(entry => entry.state.status === 'open')
    .map(entry => ({ ...openQuestionOf(entry.state), ...(entry.skills?.length ? { skills: entry.skills } : {}) }));
}

/**
 * The person watching one reply, as the app would (convex/reedEngine.ts builds the real one over
 * reedReplies): it records the progress labels and the holding line, and hands over the messages
 * they "send" mid-turn at the first chance the engine gives to take them in. Like the server, it
 * refuses a holding line once the reply is writing and takes nothing in after that.
 */
export function evalTurnPort(addedWhileThinking: string[], at: number) {
  const waiting = addedWhileThinking.map((content, index) => ({ content, at: at + (index + 1) * 2_000 }));
  const taken: string[] = [];
  const activity: string[] = [];
  let writing = false;
  let holdingLine: string | null = null;
  const take = () => {
    const messages = waiting.splice(0);
    taken.push(...messages.map(message => message.content));
    return messages;
  };
  const port: TurnPort = {
    setActivity: async label => { if (!writing && activity.at(-1) !== label) activity.push(label); },
    takeAdded: async () => (writing ? [] : take()),
    startWriting: async allowMore => {
      if (writing) return [];
      if (allowMore && waiting.length) return take();
      writing = true;
      return [];
    },
    sendHoldingLine: async text => {
      if (writing || holdingLine !== null) return false;
      holdingLine = text;
      return true;
    },
    // The turn's result says whether it escalated (TurnRecordOut.thinking).
    escalate: async () => undefined,
  };
  return { port, record: () => ({ taken: [...taken], activity: [...activity], holdingLine, untaken: waiting.map(message => message.content) }) };
}
