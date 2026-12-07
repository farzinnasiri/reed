# 005 — Keep the typing mascot between the header and editor

- **Status**: IMPLEMENTED — local checks passed; phone validation pending
- **Commit**: 41987e2 (working-tree baseline, 2026-11-12)
- **Severity**: HIGH
- **Category**: Physicality and spatial consistency
- **Estimated scope**: 3–4 files; medium
- **Dependencies**: 003 and 006

## Problem

`components/reed/presence-mascot.tsx:100` clears the dock by moving the hero upward:

```tsx
const dockTop = cornerY.value + PRESENCE_ROW_HEIGHT / 2 - lift - HERO_DOCK_GAP;
const heroBottom = heroY.value - scrollY.value + heroSize.value / 2;
const fromY = heroY.value - scrollY.value - Math.min(lift, Math.max(0, heroBottom - dockTop));
```

Its size remains unchanged and there is no header bound. The supplied Reed screenshot shows the hero disappearing behind the Pulse.

## Target

During editing, the hero's desired diameter is 96pt (the existing corner size), bounded further by available height. Work in stage-local coordinates. Let `top = headerBottom + 8`, `bottom = composerTop - 24`, `room = max(0, bottom - top)`. Set `diameter = min(96, room)` and clamp the center into `[top + diameter/2, bottom - diameter/2]`. If room < 64pt, hide and disable mascot interaction instead of drawing a tiny or overlapping face. Restore the normal authored hero when editing ends. Do not shrink the conversation corner mascot unless it also cannot fit.

Use the keyboard's existing shared progress for keyboard-follow geometry, not a second spring. Any focus-only size change without a software keyboard can use a 125ms interruptible transform with cubic-bezier(0.23, 1, 0.32, 1); reuse plan 002's scoped easing/duration. Reduce Motion changes geometry immediately, with opacity feedback only if needed. No bounce, layout-size animation, remount, or new mascot instance.

## Steps

1. Pass stage-local header bottom and the coordinated editing mode from `reed-surface.tsx` into `PresenceMascot`. Keep the actual keyboard lift and dock bounds as shared inputs. Include comparison chrome only in the mode where it is visible.
2. Audit the current hero measurement: Today uses measureInWindow, while mascot anchors are documented as stage coordinates. Normalize by the stage's measured window origin before calculating bounds; never assume screen and stage Y are identical.
3. Extract a pure bounded-placement helper (worklet-safe if used on UI) with helpers declared above callers. Implement the size/center rules and hidden threshold without changing the normal Today scroll placement or the existing hero-to-chat glide.
4. Keep the same Skia mascot root and controller. Use transform/opacity only; when hidden, disable its touch wrapper and accessibility action. Reserve no extra layout space for this overlay.
5. Test header/dock overlap, exact 64pt threshold, portrait/landscape, negative free room, nonzero stage origin and normal corner placement. Preserve native Skia-context and worklet regression tests.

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

Run `pnpm exec tsx --test tests/mascot-worklet.test.ts tests/native-glow-theme.test.ts` in addition to common checks. On device, focus, grow to eight lines, paste a long draft, dismiss/reopen, rotate and open the workout sheet. The hero must never cross the Pulse or composer. Track keyboard dismissal at 0.25x: no delayed jump after it finishes, no double mascot and no invisible touch blocker. Done when bounds hold across all sampled keyboard positions and normal nonediting placement is unchanged.

## Implementation notes — 2026-11-12

Implemented in the current working tree. The owner will perform native checks on their phone;
no local simulator or native build was started. The focused automated suite passes (37 tests),
including mode, bounded sizing, keyboard overlap, selection continuity and existing speech regressions.
Device feel and SwiftKey caret behavior are not claimed as verified.

The mascot uses a 125ms focus-size transform and follows the existing shared keyboard position without a second position spring. While editing or a software keyboard is open its overlay is decorative and cannot intercept text gestures.
