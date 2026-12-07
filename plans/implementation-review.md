# Composer implementation review — 2026-11-12

| Before | After | Why |
| --- | --- | --- |
| Focus scales the composer up and springs back. | Focus changes rim/halo only; text has no animated scale. | Editing should not move the glyphs or selection. |
| Workout slot width tweens while toolbar controls spring. | One immediate geometry change; shared mode controls the editor and workout slot. No outgoing ghost. | Avoids repeated text wrapping and independent animation clocks. |
| Send action uses ZoomIn/ZoomOut when text becomes sendable. | No action entrance/exit zoom. | The first keystroke should not trigger decorative motion. |
| Two-line minimum, five-line maximum. | One line growing to eight, bounded by measured available space. | Short drafts stay compact and long drafts get more room. |
| Editor uses 16/22 with no vertical padding. | 17/24, scaled with system text, 4px expanded vertical padding counted once. | Improves legibility and preserves the expected number of visible lines. |
| Hero moves upward without a top bound. | Bounded position and size, 125ms focus-size transform, no extra position spring; hidden when room is below 64px. | Keeps the mascot clear of the header and composer. |
| Draft stays expanded but workout button returns on blur. | Draft remains full width across keyboard dismissal; empty/unfocused collapses. | Selection and wrapping remain stable. |

## Performance and simplification

Removed the focus pop, toolbar layout springs, animated workout width, and send entrance zoom.
The optional workout-button ghost was omitted, avoiding duplicate controls and completion callbacks.
Typing height changes are immediate; native scrolling remains responsible for caret reveal. The
keyboard's existing shared position remains the movement source. No JS per-frame state updates were added.

## Interruptibility and accessibility

The only new animation is a 125ms mascot size transform using cubic-bezier(0.23, 1, 0.32, 1).
It retargets from the current shared value; Reduce Motion applies its size immediately. Invisible
workout actions are disabled and hidden from accessibility. While editing or the software keyboard
is open, the mascot overlay is decorative and cannot intercept touches. Draft/editor identity is
preserved, including recording-to-typing transitions.

## Validation

37 targeted tests pass, including pure sizing/mode/keyboard-overlap/mascot bounds and mounted
composer draft/selection continuity, plus existing speech, thread, worklet and Skia regressions.
Typecheck, scoped lint and diff whitespace checks pass.

The installed React Native `RCTUITextView.mm:274` explicitly includes textContainerInset in
contentSize. The sizing helper therefore uses the reported measured height as-is and adds padding
only to the separately calculated explicit-line minimum/cap.

## Decision

**Approve the code-level motion changes.** Native feel, SwiftKey caret reveal/dragging and actual
viewport behavior remain pending Farzin's manual phone testing, as requested. No simulated or
browser evidence is being substituted for that check. See the phone checklist in README.md.

## Phone feedback follow-up — 2026-11-12

The phone screenshots exposed remaining clipping and mascot movement that the initial mock suite
could not detect. Two targeted regressions were added before changing source and failed:

- Native editor fixed height remained 32 points even for a long wrapping draft with no content-size event.
- Focus changed the actual mascot style's Y translation from 325 to 192 on the first animation frame
  (a 133-point jump) while its size transition was still at progress zero.

Both now pass. Native TextInput and its parent have intrinsic height with bounded min/max instead
of a content-size-driven fixed height. Explicit newlines set the minimum immediately; native layout
measures wrapped lines. Return uses newline submit behavior and blurOnSubmit=false. Web keeps its
existing measured-height path. The empty iOS accessory was removed: RN wraps even its zero-height
child in SafeAreaView, and keyboard tracking treats accessories specially. The exact phone gap
still requires rechecking after reload.

Mascot position and size now use the same continuous editing/keyboard progress. Repeated Today
measurements cannot replace its anchor during editing, later anchor changes retarget, and initial
anchor placement remains immediate. Available-room visibility fades through a band rather than
switching at one threshold.

Validation: 39 targeted tests, typecheck and scoped lint pass. Phone validation remains with Farzin;
this is not a claim that every intermittent SwiftKey/device case has been reproduced locally.

## Tap-to-dismiss follow-up — 2026-11-12

Two more regressions were captured before the fix: at keyboard progress 0.5 the old mascot stayed
at scale 0.64 instead of following to 0.82, and the halo retained opacity 0.28 after native blur.
Both pass after the change. Software keyboard progress now owns the full mascot cycle, with its
fallback focus progress held at rest. Keyboard dismissal also clears root focus as a final guard.
The empty native composer uses the keyboard event's layout animation (125ms native blur fallback);
populated drafts do not animate their text geometry. Halo light is extinguished before collapse.

Today anchors now sum local layout offsets. This replaces the former freeze/window-measurement
approach and prevents sampling a moving presentation position back into the mascot target.
A mounted Today regression covers ancestor-only movement without a slot resize.

Validation: the 43-test targeted suite passed, followed by 13 focused tests after the final
keyboard handoff guard. Typecheck and scoped lint pass. Native dismissal feel remains pending
Farzin's phone test; no native build or simulator was run.

## Selected resting draft — option 1

Implemented the chosen single-row mockup. Layout now distinguishes compact, draft, editing and
recording. A resting draft returns workout access and retains +, mic and Send. Its single-line
ellipsized preview does not replace or shorten the authoritative text. The real editor remains
mounted, hidden and excluded from accessibility/tab navigation while resting. Tapping the preview
commits expanded layout, then focuses the editor and restores its saved selection once using RN's
setSelection command (setSelectionRange on web). Normal typing never controls selection.

Attachments are summarized when resting and reviewed by opening the preview. Errors remain visible.
Send from a resting draft keeps the keyboard closed. Recording/retry admission stays unchanged.
This supersedes the earlier decision to retain the full-width editor after a populated blur.

Validation: 46 targeted tests, typecheck and scoped lint pass. Cases include long/multiline previews,
full-value Send, selection restoration after a hidden-editor resize, attachment-only drafts,
whitespace drafts, native keyboard collapse, speech and mascot regressions. Phone QA is pending
with Farzin. No native dependency or configuration changed; a Metro reload is sufficient.
