# 003 — Give long drafts usable space and preserve native caret scrolling

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: HIGH
- **Category**: Sizing and editing continuity
- **Estimated scope**: 5–6 files; medium
- **Dependencies**: 004 and 006; integrate with 002

## Problem

`design/system.ts:26` fixes the expanded range to two through five lines:

```ts
inputExpandedMinLines: 2,
inputMaxLines: 5,
```

`components/reed/reed-composer.tsx:83` combines content size with explicit newlines, capped at that limit:

```tsx
const inputHeight = fullWave ? lineHeight : Math.min(maxHeight, Math.max(minimumInputHeight,
  text ? contentHeight : 0, text.split('\n').length * lineHeight));
```

The user reports scrolling at approximately three visible lines. The code's five-line limit does not prove why the device behaves that way. Native measurement, inset and caret behavior must be checked.

## Target

One-line minimum, up to eight visible text lines at normal size when space permits. Grow immediately as text wraps; no per-keystroke animation. Beyond the cap, let the native editor scroll and reveal the insertion caret without forcing the entire draft to the bottom. The text viewport is bounded by actual available height above the keyboard; typography and insets come from plan 004. Keep the same native editor and do not control selection during ordinary typing.

Use `desired = max(lineHeight, measuredContentHeight - verticalTextInsets, explicitLineCount * lineHeight) + verticalTextInsets`; clamp to the smaller of eight scaled lines plus insets and the parent's available text budget. Confirm the native contentSize inset convention before implementing the subtraction; a platform adapter must avoid counting insets twice. Empty drafts discard stale measured height. Do not infer wrapped line count from character count.

## Steps

1. Change inputExpandedMinLines to 1 and inputMaxLines to 8 in `design/system.ts` after plan 004. Add a pure sizing helper under `components/reed/` so bounds can be tested without a renderer.
2. Add a text-height budget prop to `ReedComposer`. The root surface computes it from measured stage height minus occupied keyboard overlap, header, dock bottom padding, card padding, toolbar and any attachment/error rows. Keep 24px between header and card. Clamp at zero before choosing a usable one-line fallback for exceptionally small windows; never return negative geometry.
3. Use the existing keyboard controller as the keyboard source. Audit whether the host resizes on each platform: subtract only the overlap within the measured host, not keyboard height a second time. Read settled keyboard dimensions for budgeting; do not emit JS setState on every keyboard frame. Keep existing native keyboard-follow translation. Do not derive the cap recursively from current input height or whole dock height.
4. Pass a budget from `components/reed/session/reed-session-sheet.tsx` using its actual sheet content space. The sheet must retain its fixed outer height; the editor takes space from its thread, not by changing snapPoints. Inspect its keyboard handling before subtracting any keyboard height.
5. Keep native scrollEnabled and multiline/newline behavior initially. Reproduce the reported early scrolling on the phone with logged numeric dimensions only (never draft text). If the native scroll view scrolls prematurely during growth, correct its height/inset accounting before trying platform scrollEnabled switching. Do not add manual scroll-to-bottom, selection resets, or timers to every edit.
6. Test explicit newlines, measured wraps, 40-line paste, deletion back to one line, clearing, changing width, font scale 1/1.5/2, hardware keyboard, landscape, and small budgets. Update `tests/reed-composer-layout.test.ts` for both parents and retain the voice transition cases.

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

On both iOS keyboards, type eight lines, then twelve; test long unbroken text as well. At each Return the insertion caret must be visible. Drag a selection across the top/bottom boundary and scroll back to edit the first line: it must not jump to the end. Use keyboard spacebar cursor movement where supported; arbitrary dragging need not override the platform's selection gestures. Delete back to one line and ensure the empty gap disappears. Paste mixed Persian/English, emoji and accented text. Verify sheet and root. Done only when device-visible lines match the intended budget and caret/selection checks pass; otherwise report the unresolved native condition.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.
