# Fold voice composer — browser QA, round 2 (report only)

Scope: the round 1 fixes, re-checked in the browser against the Expo Web dev server, plus the regression list. No app source, tests, config, or docs were edited. Nothing was deployed, built, installed, committed, or pushed. No agents were spawned. No chat message was sent to Reed: the Send button was never clicked (its held state was checked by attribute and hit-test only). Every draft was cleared, and no failed clip was left behind at the end.

## Environment

- URL: `https://reed.localhost/` (Portless). HTTP 200 at the start. Nothing started or restarted.
- Browser: `agent-browser` 0.38.2, session `fold-qa-r2`, launched with `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"`. Mic capture worked.
- Account: `design` test account, signed in via **Sign in** with the dev email code. Credentials were read from the local file and passed into the form. They are not in this report, the screenshots, or the logs.
- Full reload at the start. A second fresh reload was done before the bug 9 timer test.
- Viewports: 390×844 (main), 320×700, 728×900. Live resizes used `set viewport` without reloading.
- Backend: speech code is now deployed. Every clip in this round either **failed** (amber state, about 2 s after Finish) or, in one case, **vanished** with no feedback (a ~0.1 s clip). No clip produced text, so no draft cleanup was needed. I could not tell from the UI whether the failure comes from the provider or from the synthetic tone.
- Frame delivery: rAF sampling in-page showed 16.7–18.5 ms intervals (about 60 fps), so the morph measurements below are not a preview stall.
- Morph presses (item 4) were dispatched as DOM pointer, mouse, and click events inside the page. Real mouse events were used for everything else. All presses changed state as expected, confirmed by screenshots.
- Temp scripts were kept in `/tmp` and deleted afterwards. Screenshots are copied from the tool's temp folder into this folder.

## Results by round 1 item

| # | Item | Status | Evidence (px, css) | Shots |
|---|---|---|---|---|
| 1 | Mic glyph over Send when a draft exists | **Fixed** | 390, typed: strokes x 294–308, y 776.6–795.4, centre (301, 786). Mic button 281–321 × 766–806, centre (301, 786). Send at 327–367. 390, delete back to empty: strokes 340–354, centre (347, 786) in mic 327–367. 320, typed: strokes 224–238, centre x 231, in mic 211–251 (Send 257–297). 728, typed: strokes 628–642, centre x 635, in mic 615–655 (Send 661–701). 728, empty: strokes 674–688, centre x 681, in mic 661–701. | 07, 08, 10, 11, 12 |
| 2 | Strokes left behind after live resize | **Fixed** (cases tested) | Live 390→320, focused and empty: strokes 270–284, centre x 277, in mic 257–297. Live 390→320 with text: strokes 224–238 in mic 211–251. Live 390→728 with text: 628–642 in 615–655. Live 390→728 empty: 674–688 in 661–701. 320 failure (reached after the resize): 270–284 in 257–297. 320 full wave: bars 179–245 with the square at 257, a 12 px gap. | 09, 10, 11, 12, 14, 23 |
| 3 | No ↻ on Today | **Fixed** on Today and in the thread | Today 390: amber ↻ at x 0–44, y 678–722 (glyph centre ≈ x 22, y 700). Today 320: ↻ at x 0–44, y 534–578. In the thread (Chat history): ↻ beside the mascot. Retry tap: back to pending about 2 s, then failed again (same as round 1). No success path reached. | 04, 05, 22, 23 |
| 4 | Morph snaps (not animated) | **Still broken** in this preview (details below) | Each start and stop jumps 66–94% of its travel in the first sampled frame. The reversal in the interrupt case jumped 107.6 px in one frame. | 15, 16 |
| 5 | Compact wave touches the Finish square | **Fixed** | Typing-while-recording, 390: compact strokes x 292–310, Finish 327–367, gap 17 px. 728: strokes 626–644, Finish 661–701, gap 17 px. 320: about 16 px (estimated from the screenshot, not measured). | 03, 27 |
| 6 | Hidden field and wave button in the a11y tree | **Fixed** | Full wave (390, 320, 728): the field's textarea and the "Show full waveform" button each have an `aria-hidden="true"` ancestor. `snapshot -i` in full wave lists neither "Message Reed" nor "Show full waveform" (round 1 listed both). Typing-while-recording: field has no hidden ancestor. Idle: field has no hidden ancestor. | — |
| 7 | Intended behaviour (not bugs) | **Confirmed** | Field tap in full wave: focus stayed on BODY, mode stayed full wave. Border tint follows the accent: full wave `rgba(174,194,255,0.42)` (blue), typing-while-recording the same, pending reads alpha 0 (`rgba(61,102,242,0)`) right after Finish and alpha 0.55 about 1 s later (so it animates), failure `rgba(229,163,111,0.55)` (amber). **Accent setting:** You → Preferences → "Your color" has **Blue** checked (Rose is not selected). Round 1's "rose" reading doesn't match this account's current setting. Setting not changed. | 02, 24, 25 |
| 8 | Timer stuck at 0:00 on first recording (round 1 bug 9) | **Not reproduced** | Fresh reload, then a DOM press on the mic from inside the page: first `0:01` at **1.31 s** after the press. No permission sheet in the snapshot. Earlier, the first recording right after sign-in showed `0:01` within about 2.0 s, measured from the start of the sampling eval, so this is an upper bound. Round 1's 35 s freeze was not seen. | — |

### Item 4 — morph numbers (displacement of the seven strokes from the pre-press shape, px)

Method: the seven composer `path` `d` attributes were read every animation frame. The pre-press shape was captured after a 250 ms baseline. The press was dispatched on the frame after that. Steady full-wave baseline noise (the level-driven bars) was 0.3–1.8 px per frame, so steps larger than about 3 px are morph or jump.

| Transition | First frame after press (t, ms) | Displacement in first frame | Total travel | What follows |
|---|---|---|---|---|
| Idle → full (mic tap), 2 runs | 31; 48 | **113.3** (83%) | 136.6 | Eases about 2 px/frame and settles by ~350 ms (`t=65`: 113.9, `t=115`: 119.5, `t=165`: 126.2, `t=215`: 131.4, `t=265`: 134.5, `t=298`: 135.7) |
| Full → typing (keyboard glyph) | 31 | **81.0** (87%) | 93.0 | Eases about 0.3–1.2 px/frame, settles by ~400 ms |
| Typing → full (compact wave tap) | ~0 | **87** (94%) | 93 | The last ~6 px arrives over ~400 ms, mixed with level-driven bar motion |
| Full → idle (Finish) | 29 | **90.3** (66%) | 136.2 | Eases 4–16 px/frame to 136 by ~400 ms. One ~84 ms sampler gap (113–196 ms) and a 15.7 px step at 213 ms that follows it |
| Interrupt: mic tap, then Finish at 102 ms | (start: 0 → 2.3 px/frame, reaches 8.5 px at 102 ms) | **107.6** at the reversal frame (t≈135) | — | Before the reversal the strokes moved smoothly 0 → 8.5 px. Then they jumped to 99 px from start (idle end 113) in one frame |

Observed: the start of a morph is a jump in every run except one. In the one run with a smooth start, the mic tap was pressed immediately, with no 250 ms baseline first. The reversal of an interrupted morph also jumps.

Inference (not confirmed): the first-frame jump looks like the `from` value (or the clock) being stale at the first frame after the composer goes idle. `components/reed/voice-fold.tsx` `FoldStrokes` uses `motion.last` as `from` and stops the frame callback when idle. That is consistent with what I see, but I did not trace it.

Not checked here: reduced motion; the morph on a device.

## New issues, ranked by user impact

1. **Very short clip vanishes with no feedback (one run).** Medium.
   - Repro: tap the mic at 390, wait ~100 ms, tap Finish.
   - Observed: back to idle, empty draft, no text, no amber, no retry. The user has no sign the clip was dropped.
   - Evidence: `17-after-interrupt-run-390.png`. I saw this once. I did not test other short durations.

2. **Retry hit-box overlaps other controls.** Low to medium.
   - Repro: Today, produce a failure, then tap at (30, 710) at 390.
   - Observed: the tap lands on "Retry voice transcription", not on the "Recover well" chip (chip at x 18–190, y 696–738). The retry box spans x 0–44, y 678–722. At 320 the box (x 0–44, y 534–578) also overlaps the Log weight card (x 18–302, y 478–550) by about 26 × 16 px. I hit-tested 390 only.
   - Evidence: `26-today-failure-hit-test-390.png`; `elementFromPoint` returned the Retry button.
   - Inference: the 44 px hit box is set at x 0, flush to the screen edge, and the glyph centre (≈ x 22) doesn't line up with the Workout button (centre x 36).

3. **Left group shifts on focus.** Low; may be intended.
   - Repro: idle, empty. Tap the field.
   - Observed: "+" moves 85 → 73 and the field starts 131 → 119 (width 190 → 202). "Workout options" shrinks 56 → 44 px and moves to y 770.
   - Evidence: measurements only. Shots 06 and 07 show the difference.

4. **Placeholder truncated in typing-while-recording at 320.** Low, cosmetic.
   - Observed: "Talk to Reed" shows as "Talk to" beside the compact wave.
   - Evidence: `28-typing-while-recording-320.png`.

Bug 4 (morph snap) is still open and is the most important item in this round. It is listed under item 4 above, not repeated here.

## Regression re-checks

- **Card height:** 56 px at 390 in idle (empty), full wave, typing-while-recording (310 wide), pending, and failure. At 320: idle 56 px, full wave 56 px (228 wide). At 320 failure and at 728 I did not measure the card height directly.
- **Button sizes:** More actions, Start voice mode, Show full waveform, Finish recording, Type while recording, Discard unfinished voice, and Send are all 40×40. Retry is 44×44. Workout options is 56 px in idle and 44 px when the field is focused or in typing mode.
- **Horizontal overflow:** `scrollWidth` equals the viewport width at 320 (idle empty, idle typed, full wave, failure), 390, and 728.
- **Send held while pending:** `aria-disabled="true"`, `aria-busy="true"`, `pointer-events: none`. The hit-test at the Send centre returned a wrapper DIV, not Send. Not clicked. In failure with typed text, Send stays dimmed until discard.
- **Discard ×:** restores "+" (x 85) and keeps the typed text (checked with "x", then cleared). Send becomes active again.
- **Console:** no page errors. Warnings are the same four types as round 1, with no new kinds: `[Reanimated] Property [transform] may be overwritten…` (×22), `expo-notifications … not supported on web` (×3), Clerk development keys (×3), `useNativeDriver is not supported … falling back to JS` (×3). The log is cumulative since sign-in.

## Observed vs inferred

- **Observed:** all the measurements above, the screenshots, the accent setting, the timer result, the short-clip drop (one run), and the retry hit-box overlap.
- **Inferred:** the cause of the morph jump (stale `from`/clock on the first frame), the cause of the alignment of the retry glyph, and the mapping of "failure" to the provider vs the synthetic tone.

## Not verified

- A successful transcription and a successful retry (no clip returned text). So: Send un-hold after success, and draft text after a successful transcription, were not checked.
- Morph on a device, under reduced motion, and mid-morph Finish at other delays (only 100 ms was tested).
- Short-clip drop at other durations, or whether it happens on other accounts.
- Retry hit-box overlap at 320 (geometry only, no hit-test).
- Card height at 320 failure and at 728.
- Other accent colours. The accent was not changed.
- The 5:00 pulse and 10:00 amber countdown (skipped, as in round 1).

## Screenshot index (this folder)

- Idle, typed, and resize: `00-today-idle-390.png`, `07-idle-typed-one-char-390.png`, `08-idle-after-delete-390.png`, `09-idle-focused-resized-320.png`, `10-idle-typed-320.png`, `11-idle-typed-728.png`, `12-idle-empty-728.png`
- Full wave and typing: `01-full-wave-390.png`, `02-full-wave-field-tap-390.png`, `03-typing-while-recording-390.png`, `13-full-wave-728.png`, `14-full-wave-resized-320.png`, `27-typing-while-recording-card-390.png`, `28-typing-while-recording-320.png`, `29-full-wave-320-recheck.png`
- Morph and stop: `15-after-synthetic-morph-390.png`, `16-after-stop-morph-390.png` (settled failure, not the morph frames), `17-after-interrupt-run-390.png` (the vanished short clip)
- Failure and retry: `04-after-finish-390.png`, `05-after-retry-390.png`, `06-after-discard-390.png`, `18-typed-recording-390.png`, `19-pending-send-held-390.png`, `20-failure-typed-390.png`, `21-after-discard-typed-390.png`, `22-failure-in-thread-390.png`, `23-failure-320.png`, `26-today-failure-hit-test-390.png`
- Accent and other: `24-you-preferences-390.png`, `25-full-wave-accent-blue-390.png`

Note on the screenshot names: `28-typing-while-recording-320.png` was originally named as full wave and was renamed. Full wave at 320 is shown in `14-full-wave-resized-320.png` and `29-full-wave-320-recheck.png`.

## Summary for the parent

- **Fixed:** bug 1 (mic over Send), bug 2 (resize, all cases tested), bug 3 (retry on Today and in the thread), bug 5/6 (compact wave gap 17 px), bug 7 (aria-hidden in full wave).
- **Still broken:** bug 4 (morph snaps). Every start and stop jumps 66–94% of its travel in the first frame. An interrupted morph reverses with a 107.6 px jump.
- **Not reproduced:** bug 9 (timer; 0:01 at 1.3 s).
- **Intended / confirmed:** field taps are ignored in full wave. Border tint follows the accent, which is Blue for this account (You → Preferences).
- **New:** a very short clip vanished silently (one run); the 44 px retry hit box overlaps the "Recover well" chip and the Log weight card; the left group shifts on focus; the placeholder truncates at 320.
- **Could not verify:** a successful transcription or retry (every clip failed or vanished), and the morph on a device.
