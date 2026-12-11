import type { CaptureCard, EditingSet, MetricValues, SetOutcomeDetails } from './workout-surface.types';

export type SetDraft = { metrics: MetricValues; outcome: SetOutcomeDetails; warmup: boolean };
type SetEditorState = {
  captureKey: string | null;
  draft: SetDraft;
  drafts: Record<string, SetDraft>;
  /** What the draft started from; still the same object while the values are untouched. */
  seed: MetricValues;
  editing: { target: EditingSet; draft: SetDraft } | null;
};
type SetEditorAction =
  | { type: 'capture'; card: CaptureCard | null }
  | { type: 'edit'; target: EditingSet | null }
  | { type: 'change'; mode: 'new' | 'edit'; update: (draft: SetDraft) => SetDraft };

export function captureIdentity(card: CaptureCard | null) {
  return card
    ? `${card.sessionExerciseId}:${card.exerciseCatalogId}:${card.currentSetNumber}:${card.recipeKey}`
    : null;
}

export function initialSetEditor(card: CaptureCard | null): SetEditorState {
  const seed = card?.initialMetrics ?? {};
  return {
    captureKey: captureIdentity(card),
    draft: { metrics: seed, outcome: card?.initialSetOutcomeDetails ?? {}, warmup: false },
    drafts: {},
    editing: null,
    seed,
  };
}

/** Whether the editor has to catch up: another set is open, or the numbers this one starts from arrived late. */
export function setEditorIsBehind(state: SetEditorState, card: CaptureCard | null) {
  return state.captureKey !== captureIdentity(card) || !sameMetrics(state.seed, card?.initialMetrics ?? {});
}

function sameMetrics(left: MetricValues, right: MetricValues) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
}

export function reduceSetEditor(state: SetEditorState, action: SetEditorAction): SetEditorState {
  switch (action.type) {
    case 'capture': {
      const next = initialSetEditor(action.card);
      if (state.captureKey === next.captureKey) {
        // Values already dialled in stay.
        return state.draft.metrics === state.seed
          ? { ...state, draft: { ...state.draft, metrics: next.seed }, seed: next.seed }
          : { ...state, seed: next.seed };
      }
      const drafts = action.card
        ? { ...state.drafts, ...(state.captureKey ? { [state.captureKey]: state.draft } : {}) }
        : {};
      return {
        ...next,
        drafts,
        draft: next.captureKey ? drafts[next.captureKey] ?? next.draft : next.draft,
        editing:
          action.card && state.editing?.target.sessionExerciseId === action.card.sessionExerciseId
            ? state.editing
            : null,
      };
    }
    case 'edit':
      return {
        ...state,
        editing: action.target
          ? {
              target: action.target,
              draft: {
                metrics: action.target.metrics,
                outcome: action.target.setOutcomeDetails ?? {},
                warmup: action.target.warmup,
              },
            }
          : null,
      };
    case 'change':
      if (action.mode === 'edit')
        return state.editing
          ? { ...state, editing: { ...state.editing, draft: action.update(state.editing.draft) } }
          : state;
      return { ...state, draft: action.update(state.draft) };
  }
}
