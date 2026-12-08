/**
 * Exercises that arrived since the timeline last saw the list. The first look at a list (`previous` is
 * null) finds nothing new: returning to the timeline must not replay the insert animation on every row.
 */
export function insertedExerciseIds(previous: readonly string[] | null, next: readonly string[]) {
  if (previous === null) return [];
  const seen = new Set(previous);
  return next.filter(id => !seen.has(id));
}

/** The one delete waiting for its confirming tap on the timeline: an exercise or a single set. */
export type ArmedDelete = { kind: 'exercise' | 'set'; id: string } | null;

/**
 * First tap arms a delete, a second tap on the same control confirms it. Arming another control disarms
 * the previous one, so two rows never both show a confirm checkmark.
 */
export function pressDelete(current: ArmedDelete, target: NonNullable<ArmedDelete>): { armed: ArmedDelete; confirm: boolean } {
  if (current?.kind === target.kind && current.id === target.id) return { armed: null, confirm: true };
  return { armed: target, confirm: false };
}

export function isArmed(current: ArmedDelete, kind: NonNullable<ArmedDelete>['kind'], id: string) {
  return current?.kind === kind && current.id === id;
}
