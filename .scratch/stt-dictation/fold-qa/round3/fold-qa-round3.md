# Fold voice composer — browser QA, round 3 (report only)

Scope: the round 2 follow-ups. Morph (bug 4) re-measured after the switch to a timed morph, Today retry layout, very short taps, and a regression pass. No app source, tests, config, or docs were edited. Nothing was deployed, built, installed, committed, or pushed. No agents were spawned. No chat message was sent to Reed: the Send button was never clicked (its state was checked by attribute and hit-test only). The draft was cleared at the end and the browser session was closed.

## Environment

- URL: `https://reed.localhost/`. HTTP 200 at the start. Nothing was started or restarted. After a second reload the app's route read `https://reed.localhost/reed`. Same host, different route.
- Browser: `agent-browser` 0.38.2, session `fold-qa-r3`, launched with `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"`. Closed at the end (`No active sessions`).
- Account: the `design` test account, signed in with **Sign in** and the dev email code. The password was read from the local file and passed straight into the form. It is not in this report, the screenshots, or the logs.
- Reloads: one full reload at the start, and one more later (to clear a stuck mic state, see issue 2).
- Viewports: 390×844 (main) and 320×700 (same as round 2), set live with `set viewport`. A live 390→320 resize was done in the failure state.
- Frame sampling: an in-page `requestAnimationFrame` recorder read the seven composer `path` `d` attributes on every frame. Mean frame gap 16.7 ms in the clean runs, max 17 ms. Frame gaps of 67 ms and 83 ms showed up around two Finish presses (see item 1). Presses were dispatched either as real CLI clicks (the click timestamp was taken from the page) or as DOM pointer, mouse, and click events inside the page, which is how the timed interrupt cases were run.
- Backend: every `POST …/speech/transcribe` request in the network log returned HTTP 422 (seven in total). Most of those clips showed the amber failure state. Some Finish presses showed nothing at all, and I could not match each of them to a request (see issue 1). No clip produced text, so no draft clean-up was needed beyond clearing a typed test string.
- Scratch: the helper JS was passed to `agent-browser eval`, first written to `/tmp` and deleted after each use. Screenshots were copied here from the tool's temp folder. Nothing else was written outside this folder.

## Results by round 3 item

| # | Item | Status | Evidence (px, css) | Shots |
|---|---|---|---|---|
| 1 | Morph snap (bug 4), now a timed 240 ms morph | **Still broken.** The first frame after every mode change is already 65–94% of the way there. Reversals also jump in one frame. | Travel is measured in x (mean x of each stroke). See the morph table below. Start jumps: 111.1 (idle→full), 88 (full→idle), 81 (full→typing), 87 (typing→full). Reversal jumps: 104.2 (Finish at +101 ms into idle→full), 87 (keyboard at +101 ms into typing→full). | 02, 03, 08, 09, 10 |
| 2 | Retry on Today: ↻ 44×44 box no longer overlaps chips; chip taps still hit the chip | **Partly fixed, partly still broken.** The ↻ sits above the dock. Chip taps are blocked in the second row while a clip has failed. | 390 failure: ↻ box 0–44 × 704–748 (dock top 758). It overlaps no chip rectangle with the current chip labels. Second-row chips (Next focus 18–190 × 644–688; My progress 200–372 × 644–688) return **0/25** hit-tests. The first row (Check in, Plan today) returns 25/25. Cause: an absolutely positioned, 390×104, z-index 12, `pointer-events: auto` box at 0,648 takes every tap in its band. 320×700 top: ↻ 0–44 × 560–604 overlaps Next focus 18–156 × 550–594 by 26×34. Chips return 5/25 and 0/25. 320×700 scrolled to bottom (scroll room 116 px before the reload, 50 px after): ↻ 0–44 × 560–604 overlaps no chip. Check in and Plan today return 25/25. Next focus and My progress still return 0/25, with the overlay at 504–608. | 04, 05, 06, 25 |
| 3 | Very short taps leave nothing behind | **Fixed** for the two short taps measured. Nothing appeared. | Tap at 122 ms (measured, start to Finish): back to idle, draft empty, no Retry or Discard, no `role=alert` or `role=status` text, mic enabled, no new `/speech/transcribe` request in the log. Tap at 101 ms (measured): back to idle with nothing left, 2.5 s later. I did not check the request log for this one. | 14 |
| R1 | Mic strokes centred in the mic button, with and without text | **Pass** | Idle empty, 390: stroke bbox centre (347, 786) = mic centre (347, 786), dx 0, dy 0. Idle with draft "x", 390: (301, 786) = (301, 786). Failure, 390, empty and typed: dx 0. Failure after live 390→320, mic 257–297: (277, 642) = (277, 642). | 01, 13, 12, 24 |
| R2 | Composer card 56 px in idle, full, typing, failure | **Pass** for those states. **Note:** with a draft, the card is 60 px. | Idle empty, 390: 310×56. Full wave, 390: 298×56. Typing, 390: 310×56. Failure, 390 (empty and typed): 298×56 and 310×56. Full wave, 320: 228×56. Typing, 320: 240×56. Failure, 320: 240×56. Idle with draft, 390: textarea 44 px, card 310×60. Round 2 did not measure this state. | 01, 13, 17, 18, 19, 22, 23, 24, 26 |
| R3 | No horizontal overflow at 320 | **Pass** | `scrollWidth` = `clientWidth` = 320 in idle empty, full wave, typing, and failure. Also 390 in the same states. | 21, 22, 23, 24 |
| R4 | Send held while pending | **Pass** (attributes and hit-test only; Send not clicked) | Typed draft, then Finish: Send `aria-disabled="true"`, `aria-busy="true"`, `pointer-events: none`. Hit-test at its centre finds no labelled element. Still disabled in failure with the draft kept. | 18, 19 |
| R5 | Discard × restores "+" and keeps the typed text | **Pass** | Failure with draft "Round three draft": Discard → More actions back at x 73, 40 px wide. Draft text kept. Send enabled. | 20 |
| R6 | `aria-hidden` on field and wave only in full wave | **Pass** | Full wave, 390 and 320: textarea and "Show full waveform" have an `aria-hidden="true"` ancestor. Typing, 320: neither is hidden. | 22, 23 |
| R7 | No new console errors | **Pass** | `errors` empty. Warnings are the same four types as round 2: Reanimated transform (×21), expo-notifications on web (×3), Clerk development keys (×2), useNativeDriver fallback (×2). New non-error lines: "query results … took more than Ns" (×2) and "WebSocket reconnected" (×1). | — |

### Item 1 — morph numbers

Method: the seven stroke paths were sampled every frame. Travel is measured in x: the mean x of each stroke against its pre-press value, max over strokes. "Frac" is first-frame displacement ÷ total travel. Monotonic means no frame moved back against the overall direction by more than 0.02 of the travel.

| Transition | Runs | First frame after press (ms) | First-frame jump (px) | Frac of travel | Travel (px) | Monotonic | What follows |
|---|---|---|---|---|---|---|---|
| Idle → full (mic) | 3 | +14 to +15 | **111.1** | **0.83** | 134.5 | yes | Smooth 0–2.3 px/frame. 117.3 at +98 ms, 130.5 at +215 ms, 134.1 at +315 ms. The three runs gave identical numbers. |
| Full → idle (Finish) | 2 | +14 | **88** | **0.65** | 135 | yes | 4–5 px/frame, then a 67–83 ms frame gap (+~100 to +200 ms), then a 15.7 px step at +181 or +214 ms. |
| Full → typing (keyboard) | 1 | +14 | **81** | **0.87** | 93.3 | yes | 0.1–1.7 px/frame, settled by about +320 ms. |
| Typing → full (compact wave) | 1 | +14 | **87** | **0.94** | 92.1 | yes | Flat at 87 px for about 200 ms, then creeps to 92 px by +314 ms. |

Point-based displacement, the largest distance any control point moves from its pre-press position, shows the same first-frame pattern: 113.3 px (idle→full), 90.3 px (full→idle), 81 px (full→typing), 87 px (typing→full).

Press-timing check: a 151 ms hold on the mic (down at 0, up at +151) changed nothing until release. The first changed frame came at +153 ms, when stroke 0's centre went from 259 px to 173 px in one frame. So the morph starts on release, not press-down. The jump is still there.

Interruption cases:

| Case | Result | Largest single-frame step |
|---|---|---|
| Mic, then Finish at +101 ms (measured) | The first frame at +13 ms jumped 111 px. The strokes then moved smoothly at 0–2.2 px/frame to about 117 px. At +12 ms after Finish, they jumped back to idle in one frame: 104.2 px (x 101.9). About 15 px was left, which then decayed at 3.2, 1.7, 1.7 … px/frame. | **104.2 px** at the reversal. The neighbouring steps were 2.2 px before and 3.2 px after. |
| Typing → full (compact wave), then keyboard glyph at +101 ms (measured) | Full wave appeared in one frame at +10 ms (87 px). The keyboard tap sent it back to typing in one frame at +110 ms (87 px). No intermediate frames. | **87 px** at each switch. The mid-morph state never showed on screen. |

rAF delivery: 16.7 ms mean in the clean runs. The Finish presses in full→idle showed 67–83 ms gaps (see above). A stall like that was followed by a step of 14–16 px when frames resumed, so I cannot separate a snap from a stall in those runs. The clean runs show the snap without any stall.

Not checked: reduced motion, device performance, and Finish presses at delays other than +101 ms.

Cause, observed vs inferred: the first-frame jump is the same in every case, 65–94%. So changing to a timed morph did not remove it. The timed morph seems to start about 150 ms into its curve. That is an inference. I did not trace the cause in the code. Read `components/reed/voice-fold.tsx` lines 95–131 with that in mind.

## New issues, ranked by user impact

1. **A clip can end with no feedback.** High.
   - Repro: mic, then Finish. A 21 s full-wave clip (screenshot 11) ended with nothing on screen: no failure, no text, no Retry. It was checked at about 2.5 s and 6.5 s. The network log has a `/speech/transcribe` 422 right after that clip's blob reads. That request is probably this clip's, but I did not confirm the match.
   - A 101 ms tap (measured) also ended with nothing visible, 2.5 s later.
   - The same 2.9 s length later failed with a 422 and showed the failure state (screenshot 16), so duration alone does not decide the outcome.
   - Impact: a 21 s recording can disappear with no sign, so the user has no reason to re-record. The 422 shows the provider did receive a request, so the UI is not reporting it.
2. **Mic stuck disabled after a silent clip (seen once).** High if it reproduces, unconfirmed.
   - Observed: after a silent 2.9 s clip (measured), Start presses at about +76 s and +92 s did nothing. The Start button stayed `disabled` with `aria-busy="true"` for at least 20 s. A reload cleared it. The network log shows one clip-blob read for that clip and no `/speech/transcribe` request after it. I did not reproduce it with the 122 ms tap or with a later 2.9 s clip, which both behaved normally.
   - Evidence: screenshot 14, the disabled attributes in the eval output, and the network log entries above.
3. **Second chip row blocked while a clip has failed.** Medium.
   - Repro: produce a failure, then tap Next focus or My progress at 390 or 320.
   - Observed: 0/25 hits in each second-row chip at 390; the taps go to the retry band. The ↻ box also overlaps Next focus at 320 when not scrolled.
   - Evidence: the 104 px overlay (0,648 at 390; 504–608 at 320 scrolled bottom), and screenshots 04–06 and 25.
4. **Draft card is 60 px, not 56.** Low.
   - With any draft, the textarea grows to 44 px and the card to 60 px. The empty idle card is 56 px. Round 2 did not measure this, so I cannot say whether it is new.
5. **Mascot shows the two-bar face while idle with the field focused.** Low, possibly intended. Screenshot 13 shows it; I have not checked whether it matches the design.

## What I could not verify

- A successful transcription or a successful retry. All seven requests returned 422.
- The 422 response body. I did not read it. The amber state shows the failure, but not the reason.
- Whether the mic-stuck state (issue 2) reproduces. I saw it once.
- The cause of the silent ends (issue 1). The network log does not pair each Finish with a request, so I cannot say which silent end made which request.
- The cause of the morph jump (inference above). The timed morph was not traced in code.
- Morph on a device, reduced motion, and mid-morph Finish at delays other than +101 ms.
- The retry-tap result (back to pending, then failure). Not in this round's list.
- Idle at 320 measured directly. The 320 mic-centring figure is from the failure state, where the mic sits in the same place.
- The Today scroll room at 390. Only 320 was measured (116 px before the reload, 50 px after).

## Facts vs inferences

- **Observed:** all rectangles, hit-test counts, frame samples, request-log entries, console warnings, and screenshots above.
- **Observed but not explained:** the first-frame jump on every mode change; the single-frame reversal jumps; the silent ends; the one mic-disabled episode.
- **Inferred:** the timed morph starts about 150 ms into its curve (stale start timestamp or similar). The mic-disabled state may have been waiting on a request that never came back. The overlay is the failure-row container. (Its identity comes from its size, z-index, and parentage. I did not read the component to confirm.)

## Screenshot index (this folder)

- Idle and typed: `01-idle-empty-390.png`, `13-idle-typed-390.png`, `12-idle-empty-390-after-discard.png`, `07-after-discard-390.png`, `27-final-idle-390-clean.png`
- Full wave, typing, and morph context: `02-full-wave-390.png`, `08-full-wave-390-run2.png`, `09-typing-while-recording-390.png`, `10-full-wave-after-typing-390.png`, `17-typed-full-wave-390.png`, `26-full-wave-390-final.png`
- Finish and failure: `03-after-finish-390.png`, `11-after-finish-after-full-wave-390.png` (the silent 21 s clip), `14-idle-after-short-tap-attempt-390.png` (the stuck mic), `16-failure-390-after-2.9s-tap.png`, `18-pending-typed-390.png`, `19-failure-typed-390.png`, `20-after-discard-typed-390.png`
- Today and retry: `04-failure-today-320.png`, `05-failure-today-320-scrolled-bottom.png`, `06-failure-390-top-chip-hit-test.png`, `25-failure-390-retry-overlap-recheck.png`
- 320: `21-idle-empty-320-live-resize.png`, `22-full-wave-320.png`, `23-typing-320.png`, `24-failure-320.png`
- Reload: `15-after-reload-390.png`

Note: `06` was originally named as a scrolled shot. The Today scroller was not moved for it. The file is the 390 failure state at scroll top, renamed for clarity.

## Summary for the parent

- **Bug 4 (morph snap): still broken.** The timed morph did not remove the jump. The first frame after each mode change is already 65–94% of the way (idle→full 111 px, full→idle 88 px, full→typing 81 px, typing→full 87 px). Reversals jump in one frame: 104 px after a Finish at +101 ms, and 87 px after a keyboard tap at +101 ms. Frame delivery was 16.7 ms on average, so the snap is not a stalled frame.
- **Retry on Today: partly fixed.** The ↻ box sits above the dock. At 390 it overlaps no chip rectangle. At 320 unscrolled it overlaps Next focus by 26×34 px. But the failure row's 104 px overlay takes every tap in its band, so Next focus and My progress return 0/25 hits at 390 and at both 320 scroll states.
- **Very short taps: fixed.** A 122 ms tap and a 101 ms tap both left nothing behind: no text, no failure, no retry. The log showed no new request after the 122 ms tap; I did not check it for the 101 ms tap.
- **Regression pass: passes**, except that a draft makes the card 60 px rather than 56 (not measured in round 2). Mic strokes are centred (dx 0), Send holds while pending, Discard keeps the text, aria-hidden is right, no page errors.
- **New, ranked:**
  1. A 21 s clip ended with no visible state, though the log shows a 422 that is probably its request. A 101 ms tap also left nothing. High.
  2. The mic stayed disabled for 20+ s after a silent clip and was only cleared by a reload. Seen once, not reproduced. High if real.
  3. The second chip row is blocked during failure. Medium.
  4. Draft card 60 px. Low.
  5. Mascot two-bar face while idle and focused. Low; may be intended.
- **Could not verify:** a successful transcription (all seven requests returned 422), the 422 body, a retry, the mic-stuck state's trigger, the cause of the morph jump, and the morph on a device.
