# 002 — Stop reflowing the editor during control transitions

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: HIGH
- **Category**: Performance and interruptibility
- **Estimated scope**: 4 files; medium
- **Dependencies**: 001 and 006

## Problem

`components/reed/reed-dock.tsx:53` animates reserved width:

```tsx
return { width: (width + theme.spacing.xs) * (1 - t), height: metrics.sessionRest,
  opacity: 1 - t, transform: [{ translateX: -theme.spacing.xs * t }] };
```

Meanwhile `components/reed/reed-composer.tsx:172` uses `reedLayoutTransitions.smooth` on the utility, microphone and send wrappers. The text row changes layout synchronously, while sibling controls and available text width keep moving.

## Target

Commit the editor's final width and toolbar placement once per mode change. Do not tween width, height, padding, or text scale. Remove the toolbar layout springs. A decorative, noninteractive copy of the outgoing workout button may fade/translate for 125ms using `Easing.bezier(0.23, 1, 0.32, 1)`; this must not reserve layout space. Use translateX from 0 to -8. Reverse entry from -8 to 0. Reduce Motion: opacity only. If that copy cannot be kept isolated without duplicating live actions, omit the transition rather than animating editor width. Existing keyboard translation remains the only movement of the whole dock.

## Steps

1. Use the shared mode from plan 006 in `reed-dock.tsx`. The workout slot width becomes either `sessionRest/sessionLive + theme.spacing.xs` or zero immediately, never interpolated.
2. If retaining button motion, render its purely visual shell in an absolute overlay within the old slot area, aria-hidden, inaccessible and pointerEvents none. Keep exactly one real Pressable. Do not duplicate LiveDot timers; the ghost can be a static visual. Unmount on a guarded completion only; reversing must invalidate stale completion callbacks.
3. Add scoped `reedMotion.composer` tokens for 125ms and 8px, and a scoped strong ease-out token in `design/motion.ts`; do not change global easing tokens.
4. Remove `layout={layout}` from typing toolbar wrappers in `reed-composer.tsx`, cleaning the now-unused layout prop plumbing. Preserve recording wave drawing and action glyph state feedback.
5. Update tests for both workout widths, rapid focus reversals, hidden hit targets and editing a selected middle word. Assert one accessible workout action at most and no frame-driven width animation.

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

Record empty focus, populated focus, Return, delete, dismiss/reopen, and rapid focus reversal. Once the editor switches to full width it must not wrap a line a second time as a button exits. Toolbar buttons must not chase their final positions or overlap text. There must be no stale ghost or invisible tappable workout action. Inspect Reduce Motion too. Done when geometry changes once and any retained decorative transition cannot alter it.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.

The optional outgoing-button ghost was omitted. The layout switches once; no duplicate control or extra animation state is introduced. Send-button ZoomIn/ZoomOut was also removed.
