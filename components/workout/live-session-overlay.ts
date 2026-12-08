/**
 * The one sheet open over a session at a time: add exercise, finish, notes, or the timing editor.
 * Opening one replaces whatever was open, and a sheet only closes itself, so a late close from a sheet
 * that was already replaced cannot dismiss the new one. (Reed's conversation sheet is separate: it has its
 * own closing hand-off with the dock mascot.)
 */
export type LiveOverlay<Timing = unknown> =
  | { kind: 'add' }
  | { kind: 'finish' }
  | { kind: 'notes' }
  | { kind: 'timing'; edit: Timing }
  | null;

export type LiveOverlayKind = NonNullable<LiveOverlay>['kind'];

export function closeLiveOverlay<Timing>(current: LiveOverlay<Timing>, kind: LiveOverlayKind): LiveOverlay<Timing> {
  return current?.kind === kind ? null : current;
}

/**
 * What may stay open on a given workout view. The live sheets belong to the active session; a draft only
 * has the add-exercise sheet; history and a past session have none of these. Leaving a view closes its
 * sheets, so coming back never re-opens a stale Finish or Notes sheet.
 */
export function liveOverlayForView<Timing>(
  view: 'history' | 'past-session' | 'draft' | 'active',
  current: LiveOverlay<Timing>,
): LiveOverlay<Timing> {
  if (!current) return null;
  if (view === 'active') return current;
  if (view === 'draft') return current.kind === 'add' ? current : null;
  return null;
}
