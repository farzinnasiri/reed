/**
 * The open/close state of one `ReedSheet`, kept apart from gorhom so it can be reasoned about (and
 * tested) on its own. gorhom's modal has its own status, and three of its behaviours bite:
 *
 * - `dismiss()` after the modal has unmounted leaves its status DISMISSING, and a later `present()`
 *   then renders nothing. So a close is only ever requested while the sheet is shown.
 * - `present()` is deferred a frame, and a close requested in that frame hits a sheet that is not
 *   mounted yet: it is silently dropped and the sheet opens anyway. So a close that arrives before
 *   the sheet has started to show is held until it does.
 * - `dismiss()` is a forced close that ignores `snapToIndex`, so reopening during it is lost, and its
 *   `onDismiss` then tells the parent the sheet closed after the parent asked for it again. The sheet
 *   closes with an ordinary `close()`, which a `present()` interrupts; if gorhom finishes closing
 *   anyway, the reopen is replayed instead of reporting a dismissal.
 */
export type SheetPhase = 'closed' | 'opening' | 'open' | 'closing';

export type SheetLifecycleDriver = {
  /** Ask gorhom to show the sheet (or to come back up while it is closing). */
  present: () => void;
  /** Ask gorhom to close a sheet that is shown. */
  close: () => void;
};

export type SheetLifecycle = {
  readonly phase: SheetPhase;
  present: () => void;
  dismiss: () => void;
  /** gorhom started moving towards a resting height (it reports `onAnimate` to an index ≥ 0). */
  shown: () => void;
  /** gorhom started moving towards closed: a drag, the scrim, or our own close. */
  hiding: () => void;
  /** gorhom finished closing and unmounted. `reopen`: present again instead of telling the parent. */
  dismissed: () => 'closed' | 'reopen';
};

export function createSheetLifecycle(driver: SheetLifecycleDriver): SheetLifecycle {
  let phase: SheetPhase = 'closed';
  // A close asked for before gorhom showed the sheet: run it as soon as it does.
  let closeWhenShown = false;

  return {
    get phase() {
      return phase;
    },
    present() {
      closeWhenShown = false;
      if (phase === 'open' || phase === 'opening') return;
      phase = 'opening';
      driver.present();
    },
    dismiss() {
      if (phase === 'opening') {
        phase = 'closing';
        closeWhenShown = true;
        return;
      }
      if (phase !== 'open') return;
      phase = 'closing';
      driver.close();
    },
    shown() {
      if (closeWhenShown) {
        closeWhenShown = false;
        driver.close();
        return;
      }
      if (phase === 'opening' || phase === 'closing') phase = 'open';
    },
    hiding() {
      if (phase === 'open') phase = 'closing';
    },
    dismissed() {
      const reopen = phase === 'opening' && !closeWhenShown;
      phase = 'closed';
      closeWhenShown = false;
      return reopen ? 'reopen' : 'closed';
    },
  };
}
