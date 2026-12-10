import { summarizeMetrics, type RecipeKey } from './recipes';

/** An exercise's sets on one line, without effort: "62.5 kg × 8, 60 kg × 8". Repeats are counted, not listed. */
export function summarizeSets(sets: { metrics: Record<string, number>; recipeKey: RecipeKey }[]) {
  const runs: { count: number; text: string }[] = [];
  for (const set of sets) {
    const text = summarizeMetrics(set.recipeKey, set.metrics)
      .replace(/ · (?:RPE|Intensity) [\d.]+$/, '')
      .replace(/(× \d+) reps?/, '$1');
    const last = runs.at(-1);
    if (last?.text === text) last.count += 1;
    else runs.push({ count: 1, text });
  }
  return runs.map(run => run.count > 1 ? `${run.text} (${run.count} sets)` : run.text).join(', ');
}
