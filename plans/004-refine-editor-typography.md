# 004 — Refine editor type and text insets

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: MEDIUM
- **Category**: Cohesion and accessibility
- **Estimated scope**: 4 files; small
- **Dependencies**: 001

## Problem

`design/system.ts:24` currently supplies:

```ts
inputFontSize: 16,
inputLineHeight: 22,
```

`components/reed/reed.styles.ts:127` removes all text inset:

```tsx
paddingBottom: 0,
paddingHorizontal: 0,
paddingTop: 0,
```

The current two-line minimum creates space beneath a short draft without improving text legibility.

## Target

Use Reed's existing body font at 17pt and 24pt line height. Preserve system font scaling. Expanded editor vertical insets: 4pt top and 4pt bottom. Keep the existing horizontal card inset plus `theme.spacing.xs` on the expanded text frame. Do not animate font size or line height. Compact editor stays vertically centered within the existing 40pt control row. Remove the forced two-line minimum through plan 003, not through negative margins.

## Steps

1. Update the composer-only typography tokens in `design/system.ts`; do not change global body typography.
2. In `reed-composer.tsx`, include the 8pt vertical inset in calculated input height and maxHeight. Apply the inset exactly once to TextInput, not both it and its frame. Scale text metrics once: native font scaling plus the calculated viewport must agree, without multiplying the rendered font twice.
3. Remove obsolete duplicated composer fontSize/lineHeight/maxHeight constants in `reed.styles.ts` when overridden by tokens; preserve Android includeFontPadding behavior, web outline suppression, and width bounds.
4. Extend sizing tests to distinguish text line height from viewport padding. Confirm empty, ascender/descender-heavy text, emoji, Persian and mixed-direction selection are not clipped.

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

Compare one line and eight lines on the same iPhone against the supplied ChatGPT references for legibility and balance, not exact font-family imitation. Inspect cursor top/bottom and selection handles near rounded edges. Test default and large Dynamic Type, light and dark themes, and compact row alignment. Done when no glyphs clip, the empty field has no artificial second line, and editing never changes the rendered text scale.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.
