/**
 * Something chosen in the session panel (Finish, Notes, duration, an exercise) runs once the panel has
 * settled closed, so a sheet never opens over it (AGENTS.md: anything opening over a live session waits
 * for the panel). If the panel opens again, or the session view goes away, before that, the choice is
 * dropped rather than firing over whatever is on screen by then.
 */
export function createPanelHandoff(
  delayMs: number,
  timers: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void } = {
    set: (run, ms) => setTimeout(run, ms),
    clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
) {
  let pending: unknown = null;
  const cancel = () => {
    if (pending !== null) timers.clear(pending);
    pending = null;
  };
  return {
    /** Run `action` after the panel's close; replaces any earlier pending choice. */
    after(action: () => void) {
      cancel();
      pending = timers.set(() => {
        pending = null;
        action();
      }, delayMs);
    },
    cancel,
    get isPending() {
      return pending !== null;
    },
  };
}

export type PanelHandoff = ReturnType<typeof createPanelHandoff>;
