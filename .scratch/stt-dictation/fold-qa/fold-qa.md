# Fold voice composer — browser QA (report only)

Scope: the eight states in the brief, run in the browser against the Expo Web dev server. No app source, tests, config, or docs were edited. No messages were sent to Reed. The draft was cleared at the end and no failed clip was left behind.

## Environment

- URL: `https://reed.localhost/` (Portless). The server returned HTTP 200 at the start. Nothing was started or restarted.
- Browser: `agent-browser` (Chromium, headless), named session `fold-qa`, launched with `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"`. No separate permission grant was made. Mic capture worked, so the fake-UI flag auto-accepted the prompt. The permissions API was not queried.
- Account: `design` test account, signed in via **Sign in** with the Clerk dev email code. Credentials were read from the local file and passed straight into the form. They do not appear in this report, the screenshots, or the logs.
- Viewports: 390×844 (main), 320×700, 728×900. Reduced motion was emulated with `set media light reduced-motion`.
- Backend: speech changes are not deployed to dev Convex, so every clip that was stopped failed transcription, as the brief predicted. Retry was tested and failed again. A successful retry was not reachable.
- Frame delivery: this preview stops delivering frames between commands. Timing probes were therefore run inside a single page `eval` with `requestAnimationFrame` active (60 fps measured). Observed "frozen" timers that matched a flat frame counter were treated as preview artifacts, not app bugs.
- Session URL changed from `/` to `/reed` partway through. Nothing in the flow depended on it.
- Temp scripts were removed from `/tmp` after the run. Browser screenshots are written by the tool to its own temp folder first, then copied here.

## State results

| # | State | Result | Evidence |
|---|---|---|---|
| 1 | Idle, empty draft: [+][Talk to Reed][mic], no action button | **Pass** | `01-idle-empty-390.png`. Single row, no action button. Mic glyph visible at 390 and 728. Strokes missing after a live resize to 320 (bug 2). |
| 2 | Idle with typed text: [+][field][mic][send] | **Fail** | `02-idle-typed-390.png`, `zoom-02-typed-mic-send-390.png`. Send is accent-filled and held correctly. The mic button at x≈281 is empty. Its 7-stroke glyph is drawn ~34 px to the right, over the Send disc (bug 1). |
| 3 | Full wave (tap mic, field unfocused) | **Partial** | `03-full-wave-390.png`, `15-full-wave-728.png`, `11-full-wave-320.png`. Keyboard glyph left, timer, 7 bars that move with the fake mic level, raised dark square on the right. Strokes do not animate; they snap (bug 4). Border tint is rose, not blue (bug 8). Field fade-out not verified because no text was in the field. Tapping the field does nothing (bug 5). |
| 4 | Typing while recording (keyboard glyph) | **Partial** | `04-typing-while-recording-390.png`. Field returns, is focused, and is editable. Wave shrinks into the mic slot. Left button back to "+". Tapping the compact wave returns to full wave (`05-back-to-full-wave-390.png`). Compact wave runs into the square (bug 6). |
| 5 | Mic started while field focused goes straight to typing-while-recording | **Pass** | `05-focused-start-typing-while-recording-390.png`. Caret stays in the field, compact wave in the mic slot. |
| 6 | Stop: strokes fold back, dashed ring rotates, Send held, new recording allowed | **Partial** | Ring present while pending and rotating in normal motion (matrix angle advanced across frames). Send held: `aria-busy` and `aria-disabled` true, `pointer-events: none`, and a real click did not send (text stayed in the field, nothing in the thread). A real pointer tap on the mic during the ring started a new recording and the ring stayed up. Fold-back snaps (bug 4). The 44 px ring around the Finish square in full wave is an observation (see below). |
| 7 | Failure: amber border, amber ×, amber ↻ beside mascot, no red toast, mic usable | **Partial** | Amber border `rgba(229,163,111,0.55)`, amber × "Discard unfinished voice", no toast, mic usable (recordings started from failure several times). Retry ↻ present in the thread (`07b-failure-thread-390.png`) but **absent on the Today home** (bug 3). Retry tap goes back to pending and fails again (expected). Discard restores "+", clears amber, and keeps typed text (`09-after-discard-typed-390.png`). |
| 8 | Reduced motion: morphs instant, bars static, ring still | **Pass with note** | With reduced motion on, bars held identical heights across ~100 ms of frames, and the ring kept an identity transform for 1.1 s. Normal motion rotates the ring. The morph is also instant in normal motion here (bug 4), so the reduced-motion "instant" result does not isolate its own behaviour. |

## Measurements

**Composer card height** (bordered container; 56 px is the card, not the 40 px input row):
- Idle, empty: 56 px (390 and 728).
- Full wave: 56 px (390 and 320).
- Typing while recording: 56 px (390).
- Pending: 56 px (390, sampled during the ring).
- Failure: 56 px (390, 320, 728).
- Nothing grew for a one-line draft.

**Hit boxes** (from element rects; hitSlop 4 is in source but not measured):
- All composer buttons measured 40×40 css px: More actions, Start voice mode, Send message, Finish recording, Type while recording, Discard unfinished voice. Retry measured 44×44 in the thread.
- Workout options (pink, 56 px) is outside the composer.
- Element at each button's centre hit-tests to that button, with two exceptions: the field in full wave (a wrapper `div` takes the tap), and the hidden compact button in full wave (`pointer-events: none`, expected).

**Overlay blocking:** both full-screen and wave SVGs have `pointer-events: none` (checked at 390 in full wave and on the 728 layout). The field is blocked by a 144×40 wave wrapper with `pointer-events: auto` (bug 5).

**Overflow:** `document.documentElement.scrollWidth` equals viewport width at 320 (full wave and failure), 390, and 728. No horizontal page overflow.

**Overlap and clipping:**
- Typing while recording: compact wave touches the square (bug 6).
- Idle with text: mic glyph overlaps Send (bug 1).
- At 320 after a live resize: mic glyph clipped out of the SVG (bug 2).

**Morph continuity:** sampled per frame with `requestAnimationFrame`:
- Start (glyph → bars): first sampled frame at 41 ms moved all seven strokes by up to 134 px. No intermediate positions in the following 500 ms, only level-driven changes.
- Stop (bars → glyph): first frame at 38 ms moved them by 134 px, with no intermediate positions.
- No stroke vanished (zero-size count 0 in every sample).
- Toggling keyboard or stop mid-morph could not be exercised, because there is no intermediate morph state to interrupt.

**Accessibility labels** (read from DOM/ARIA):
- "Type while recording", "Discard unfinished voice", "Retry voice transcription" (thread only), "Show full waveform" / "Start voice mode", "Finish recording" / "Send message", "More actions" (the "+" button), "Message Reed" (field).
- Hidden in full wave but still exposed in the web accessibility tree: "Show full waveform" and "Message Reed" (bug 7).

**Console and errors** (since the post-sign-in clear):
- No errors. `errors` list was empty throughout.
- Warnings: `[Reanimated] Property [transform] may be overwritten by a layout animation` (35×), `useNativeDriver is not supported ... falling back to JS` (4×), `expo-notifications ... not supported on web` (4×), Clerk development keys (4×), one VirtualizedList "large list is slow to update" note. The Reanimated warning may be composer-related; I did not attribute it.

## Bugs, ranked by user impact

1. **Mic glyph drawn over Send; the mic slot is empty when a draft exists (state 2).** High.
   - Repro: fresh load at 390×844, sign in, type one character in "Message Reed". The mic button (x≈281–321) shows no glyph. The 7-stroke glyph is centred near x≈335 instead of ≈301, overlapping the Send disc.
   - Before typing the glyph is centred at 347 on the mic at 327–367, so it is correct until Send appears.
   - Screenshots: `02-idle-typed-390.png`, `zoom-02-typed-mic-send-390.png`.
   - Likely cause (inference, not confirmed): stroke geometry comes from `micX` and `rightX`, set in the mic's `onLayout` (`components/reed/reed-composer.tsx:224`). RN-web `onLayout` probably fires on size change only, so a position-only move (mic shifting left when Send appears) does not update it.

2. **Mic glyph disappears after a live viewport resize (same root cause as 1).** High on small or resizable layouts.
   - Repro: load at 390×844, resize to 320×700 in the same page. Idle mic strokes are at x 340–351, outside the 212 px SVG and past the card's mic slot (257–297), so no glyph is visible. Reloading at 320 gives strokes at 270–281, correct.
   - The same stale position appears in failure at 320 (`12-failure-320.png`, `zoom-12-failure-mic-320.png`) and in idle (`13-idle-empty-320.png`).
   - Whether a native device hits this path (rotation, split view) was not tested.

3. **Retry control is not reachable from the Today home screen (state 7).** Medium.
   - Repro: produce a failed clip from the home screen and stay on Today. Amber border and amber × appear, but there is no amber ↻. The presence row, which holds the retry control, renders only outside Today (`components/reed/reed-surface.tsx` renders `PresenceRow` under `isTodayMode ? null : …`).
   - Retry is visible after entering chat via Chat history (`07b-failure-thread-390.png`). Discard works from Today.
   - Screenshots: `07-failure-390.png`, `16-failure-728.png`, `12-failure-320.png`.

4. **Morph snaps instead of animating (state 3 and 6).** Medium (polish, but the brief specifies ~240 ms).
   - Repro: tap mic, or tap the square, while sampling stroke positions per frame. Strokes jump 134 px in one frame and show no intermediate positions. The same happens in the reverse direction.
   - Caveat: measured in this preview with rAF at 60 fps. Confirm on device before treating it as definitive.
   - Code pointer (inference): the `motion` state in `components/reed/voice-fold.tsx:109–135` sets `from = current.last`, and progress collapses to 1 when `from` is null. That is consistent with an instant snap, but I did not confirm the branch.

5. **Field taps are ignored in full wave.** Low to medium.
   - Repro: in full wave, tap the field centre. Focus stays on the body and the mode does not change.
   - The 144×40 wave wrapper with `pointer-events: auto` sits over the textarea. The spec says the overlay must not block the field. Screenshot: `03-full-wave-390.png`.

6. **Compact wave runs into the Finish square.** Low to medium, visual.
   - Repro: typing while recording at 390. Bars run into and under the dark square with no gap. `04-typing-while-recording-390.png`, `zoom-04-composer-right-390.png`.

7. **Hidden full-wave controls stay in the web accessibility tree.** Low, web only.
   - Repro: in full wave, `snapshot -i` lists "Show full waveform" and "Message Reed". The composer sets `accessibilityElementsHidden` but no `aria-hidden` reached the DOM on web. Native was not tested.

8. **Border tint is rose, not blue.** Low, spec mismatch to confirm.
   - Full wave border is `rgba(237,176,194,0.42)` and fades to transparent during pending. The accent is rose. If the spec's "blue" was intentional, this is a bug. Otherwise it is only a wording issue.

9. **Timer read 0:00 for ~35 s on the first recording after sign-in (unconfirmed).** Low, possibly environmental.
   - The first recording held at 0:00 while bars moved and while a 2 s rAF probe measured 60 fps. The second recording advanced normally (0:00 → 0:05 in one eval).
   - Later frozen readings (0:07, 0:40, 0:59) matched a flat frame counter, which points to the preview stall. I could not rule the first case out.

## Observations (not counted as bugs)

- **Ring placement in full wave:** with a pending clip, the 44 px dashed ring sits around the Finish square rather than the mic. The spec only names the mic, but the mic is hidden in full wave, so this may be intended. Confirm.
- **"Workout options" dims and shrinks to 44 px** during typing-while-recording and in the typed-failure state. It is outside the composer and not in the spec.
- **Incidental, outside the composer:** at 320 on Today, the mascot circle overlaps the "Midday check-in" heading (`11-full-wave-320.png`, `13-idle-empty-320.png`).
- **Incidental:** in the thread, scrolled message text shows under the top "Today" back link (`07b-failure-thread-390.png`). Probably the top fade; not checked against the design.
- **No retry success path:** the backend is not deployed, so "Send stays held until retry succeeds" was only checked as far as failure persistence.

## Not verified

- Send becoming un-held after a successful retry or after Discard. Discard was checked (Send became active with typed text, and was not tapped).
- Field text fading out when entering full wave. The field was empty in every full-wave entry, so this was not observed.
- Mid-morph interruption (keyboard or stop during the morph). Morphs snap in this preview, so there was no intermediate state to interrupt.
- Typed state at 320 and 728 for the mic-glyph bug. Only the 390 case was captured in that state.
- Native behaviour (device rotation, Dynamic Type, VoiceOver/TalkBack, haptics). Web only.
- The 5:00 pulse and 10:00 amber countdown were skipped as the brief asked.
- Dev Convex is not on the latest speech code. Transcription behaviour beyond "fails" and "retry fails" is not represented.

## Screenshot index (this folder)

- Main 390 states: `01-idle-empty-390.png`, `02-idle-typed-390.png`, `03-full-wave-390.png`, `04-typing-while-recording-390.png`, `05-focused-start-typing-while-recording-390.png`, `05-back-to-full-wave-390.png`, `07b-failure-390-recheck.png`, `07b-failure-thread-390.png`, `08-failure-typed-held-send-390.png`, `09-after-discard-typed-390.png`
- Mid-transition or superseded: `06a-stop-morph-390.png`, `06b-pending-ring-390.png`, and `06c-after-stop-settled-390.png` are idle frames taken after the stop had already settled, not morph captures. `07-failure-390.png` was taken mid-transition with no mic glyph visible; `07b-failure-390-recheck.png` is the correct one. `01b-idle-empty-after-return-390.png` and `10-after-morph-test-390.png` are context shots.
- 320 px: `11-full-wave-320.png`, `12-failure-320.png`, `13-idle-empty-320.png`
- 728 px: `14-idle-empty-728.png`, `15-full-wave-728.png`, `16-failure-728.png`
- Zooms: `zoom-02-typed-mic-send-390.png`, `zoom-04-composer-right-390.png`, `zoom-07b-failure-mic-390.png`, `zoom-09-send-and-mic-390.png`, `zoom-12-failure-mic-320.png`
- Note: `zoom-07b-failure-mic-390.png` shows the mic glyph in the correct slot at 390. `zoom-12-failure-mic-320.png` shows only the border, which matches the missing glyph at 320 (bug 2).
- Pending-ring screenshot: none captured with the ring visible. Ring presence was confirmed through the DOM and frame samples only.
