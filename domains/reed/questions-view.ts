import type { ExperimentView, ExplanationConfidence } from '../../reed-engine/questions';

// The words the Map uses for what Reed is figuring out (convex/questions.ts `listMine`). Plain and
// non-medical: Reed has guesses and tests them, he never diagnoses.

/** How sure Reed is, in plain words. */
export function sureLabel(confidence: ExplanationConfidence) {
  if (confidence === 'guessing') return 'A guess';
  if (confidence === 'fairly_sure') return 'Likely';
  return 'Very likely';
}

/** "8 Dec" from a local day, formatted in UTC so the day never shifts. */
export function shortDay(day: string) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** One line for the experiment on an explanation: waiting on a yes, running, or ended and waiting for Reed to ask. */
export function experimentLine(experiment: Pick<ExperimentView, 'title' | 'status' | 'endsOn' | 'progress'>) {
  if (experiment.status === 'proposed') return `Testing it with "${experiment.title}", once you start it.`;
  if (experiment.status === 'active') return `Testing it now: "${experiment.title}", ${experiment.progress}, until ${shortDay(experiment.endsOn)}.`;
  // The resolution summary says how it closed (finished, partly, let go) in its own words.
  return `${sentence(experiment.progress)} Reed will ask you how it went.`;
}

/** What to check, as a line under the explanation. */
export function testLine(test: string) {
  const text = test.trim();
  // "Heel-elevated squats" reads on after the colon; "ACL test" keeps its capitals.
  const lead = /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
  return `To check: ${sentence(lead)}`;
}
