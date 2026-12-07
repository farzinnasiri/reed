# 001 — Remove the composer focus pop

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: HIGH
- **Category**: Purpose and frequency
- **Estimated scope**: 3 files; small
- **Dependencies**: None

## Problem

`components/reed/reed-composer.tsx:114` scales the entire editable surface whenever focus starts:

```tsx
function popOnTouch() {
  if (reduced || interaction.focused) return;
  pop.set(withSequence(withTiming(reedMotion.composer.focusScale, { duration: reedMotion.composer.focusMs }), withSpring(1, reedSprings.pop)));
}
```

`design/motion.ts:47` supplies `focusScale: 1.03`, `focusMs: 110`; the return uses the 380ms pop spring. Focus and press-in both call the helper. Text, caret, and selection all inherit this decorative movement.

## Target

The editor never scales on focus, pointer down, typing, selection, or Return. Retain the existing focus rim/halo and press feedback on actual action buttons. No replacement translation, bounce, blur, or new entrance animation.

## Steps

1. In `components/reed/reed-composer.tsx`, remove only the `pop` shared value, `popOnTouch`, its focus/press-in calls, and the card scale transform. Keep `withSequence` if still used by CaptureTime or other controls.
2. Keep `restoreHiddenComposerAncestors` and the blur-timer cancellation in `focus()` intact.
3. Search usages before deleting only unused `focusScale` / `focusMs` tokens in `design/motion.ts`; leave the globally shared pop spring intact.
4. Extend `tests/reed-composer-layout.test.ts` to exercise repeated focus/blur and verify editor identity and selected range survive. Review the actual transform chain in source as well; mocked animations cannot establish motion correctness.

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

Focus an empty draft, populated draft, and previously selected text ten times each. The text must retain its exact rendered size. Opening and closing the keyboard must not introduce a secondary overshoot. Reduce Motion retains the focus color cue. Done when these observations pass and no focus-triggered composer transform remains.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.
