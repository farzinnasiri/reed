import { normalizeMetricValueForField } from './metric-formatting';
import { getRecipeFieldDefinitions, getRecipeInitialMetrics, isDurationField, type RecipeKey } from './recipes';

/** A set's numbers as typed text, one entry per input. A duration is typed as minutes and seconds. */
export type SetTextDraft = Record<string, string>;

export function draftSetMetrics(recipeKey: RecipeKey, metrics: Record<string, number> | null, countUnit?: string): SetTextDraft {
  const values = getRecipeInitialMetrics(recipeKey, metrics, countUnit);
  const draft: SetTextDraft = {};
  for (const field of getRecipeFieldDefinitions(recipeKey, countUnit)) {
    const value = values[field.key];
    if (isDurationField(field)) {
      draft[`${field.key}:minutes`] = String(Math.floor(value / 60));
      draft[`${field.key}:seconds`] = String(Math.round(value % 60));
    } else {
      draft[field.key] = String(value);
    }
  }
  return draft;
}

/** Text left empty counts as the recipe's lowest value; anything out of range is brought back into it. */
export function parseSetDraft(recipeKey: RecipeKey, draft: SetTextDraft, countUnit?: string): Record<string, number> {
  return Object.fromEntries(getRecipeFieldDefinitions(recipeKey, countUnit).map(field => {
    const value = isDurationField(field)
      ? (parseDecimal(draft[`${field.key}:minutes`]) ?? 0) * 60 + (parseDecimal(draft[`${field.key}:seconds`]) ?? 0)
      : parseDecimal(draft[field.key]) ?? 0;
    return [field.key, normalizeMetricValueForField(field, value)];
  }));
}

/** Reads a typed number. Much of the world, and its phone keyboards, writes the decimal as a comma. */
export function parseDecimal(text: string | undefined): number | null {
  const parsed = Number.parseFloat((text ?? '').trim().replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
