# 006 — Give the editor and dock one layout policy

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: HIGH
- **Category**: Interruptibility and state consistency
- **Estimated scope**: 4–5 files; medium
- **Dependencies**: None; execute before 002/003/005

## Problem

`components/reed/reed-composer.tsx:80` computes:

```tsx
const expanded = !fullWave && (interaction.focused || typingWhileCapturing || text.length > 0 || attachments.items.length > 0);
```

But `components/reed/reed-surface.tsx:494` passes only `focused={isComposerFocused}` to the dock. A draft remains expanded on blur while the workout button returns and narrows it.

## Target

Use three explicit layout modes: compact, editing, recording. A single shared pure resolver takes focused, text presence, attachment presence, capturing and typingWhileCapturing. Precedence: full-wave capture -> recording; otherwise focus, typingWhileCapturing, any draft text (including whitespace/newlines) or attachments -> editing; otherwise compact. The workout button is present only in compact mode. Both editing and recording use full dock width. Dismissing a populated draft preserves its size and selection; an empty unfocused draft collapses. Full-wave capture retains the draft without showing it. Ending capture resolves from current focus/draft/attachments, never a stale callback.

## Steps

1. Introduce the pure resolver under `components/reed/`, with tests for its transition table. Keep capture status owned by the existing voice layer; do not create a competing recording state machine.
2. Lift only typingWhileCapturing to the common owner in `reed-surface.tsx`, then supply the resolved mode and a callback to enter typing-during-capture to `ReedComposer`. Derive capture from the existing voice state. Clear the typing override when capture ends.
3. Supply that same mode to `ReedDock`; the dock must not re-derive it from focused. Replace focused-based accessibility/pointer disabling with mode-based visibility. Retain native focus as distinct input state for the focus ring, not as a proxy for layout.
4. `reed-session-sheet.tsx` owns its equivalent local typing override and uses the same resolver; do not share transient focus across the root and sheet, only the existing authoritative draft. Keep the actual editor mounted in each surface.
5. Keep blur deferral only for the existing focus-retention purpose, cancel it on refocus and unmount. Test focus/blur/refocus faster than 150ms so an old blur cannot collapse an active editor. Do not remount input, programmatically move selection, or change send semantics.
6. Update the Composer section in `DESIGN.md` to record the final policy after all six plans are integrated. Do not document unverified native scrolling as proven.

## Repository conventions and boundaries

Workspace: `/Users/farzin/MyProjects/reed`. Baseline commit `41987e2`, plus substantial existing uncommitted work; the excerpts below describe the working tree, not only that commit. Preserve all unrelated changes. Implement sequentially in the current checkout; do not spawn agents without Farzin's permission. If source has drifted beyond the explicitly listed predecessor plans, stop and report the mismatch.

Use React Native, Reanimated, `useReedReducedMotion`, existing theme spacing, and tokens in `design/system.ts` and `design/motion.ts`. Keep the same native TextInput instance through layout changes. Preserve `submitBehavior="newline"`, existing voice capture/fallback/retry behavior, attachments, draft ownership, send admission, and web focus retention. Use `ReedSheetTextInput` in the workout sheet. No dependencies, backend changes, native builds, deployments, commits, or unrelated motion refactors.

## Verification common to this plan

Run from the workspace:

```sh
pnpm run typecheck
pnpm exec tsx --test tests/reed-composer-layout.test.ts tests/composer-draft.test.ts tests/frontend-lifecycle.test.ts tests/speech-hook.test.ts tests/reed-thread-scroll.test.ts
```

Run `pnpm exec eslint <changed-source-files> --max-warnings 0` with the actual changed files, and `git diff --check -- <changed-files>`. Expected: all checks pass. Extend behavioral tests for the cases below; do not merely assert new token values. Existing `tests/reed-composer-layout.test.ts:54` mocks native hosts, animation and text measurement: it proves neither UIKit caret behavior nor animation smoothness.

For native verification reuse the installed development client with `make expo-dev` (no CI=1, no local env inspection). Check tooling with `make agent-status`; do not build or install a simulator to manufacture runtime access. Test on iPhone with Apple keyboard and SwiftKey. If no device can be operated, report the native checks as pending; never mark the feel check passed from JSDOM or screenshots alone. Record a real-device interaction when available and examine it frame by frame at 0.25x. Verify Reduce Motion, rapid reversals, and larger Dynamic Type. Browser testing, when authorized, supplements but does not replace native proof.

## Plan-specific verification and done criteria

Test the transition table: empty focus/blur; draft focus/blur/refocus; clear focused; clear unfocused; attachment-only; recording with/without a draft; type while recording; return to waveform; stop recording; restored draft after screen reentry. Verify toolbar, workout action and editor always agree about mode. After blur with a draft, width and cursor position must not change. Empty blur may collapse once. Rapid reversals must not let stale timers win. Done when root and sheet match the policy and voice/draft regression tests remain green.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.
