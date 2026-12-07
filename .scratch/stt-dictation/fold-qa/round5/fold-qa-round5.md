# Fold voice composer — browser QA, round 5 (report only)

Scope: round 4's open items, re-checked after the Today retry layer changed to `pointerEvents="box-none"` as a prop. No app source, tests, config, or docs were edited. Nothing was built, deployed, installed, committed, or pushed. No agents were spawned. No chat message was sent and Send was not clicked. The one failed clip was discarded, and the draft was empty at the end (`textarea.value.length` 0). The browser session `fold-qa-r5` was closed at the end.

## Environment and budget

- URL `https://reed.localhost/`, route `/reed` (Today view). Full reload at the start, and again before the samplers were installed.
- Browser: `agent-browser`, session `fold-qa-r5`, launched with `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"`. Same method as round 4.
- Account: the `design` test account from the test-account file named in AGENTS.md. I read only the key names of that file, then piped the email and password into the form with `jq` and did not print them. Sign-in used the dev email code. No `.env` file was read.
- Recordings used: **1 of 3**. That single 3 s clip made **1** `POST /speech/transcribe` (422, `empty_transcript`), plus its OPTIONS preflight (204). It was not a rate-limit test.
- `429` responses this round: **0**. I did not force one.
- Helpers: round 4's `install.js`, `sampler.js`, `regress.js` and `analyze.mjs`, plus two new helpers in `/tmp` with the `fold-qa-r5-` prefix (`fold-qa-r5-hits.js`, `fold-qa-r5-scrollers.js`). Raw morph and sampler dumps are in `round5/raw/`.
- Viewports: 390×844 and 320×700 (reached by live resize, so the failure state carried across).

## Results by item

| # | Item | Status | Numbers | Shots |
|---|---|---|---|---|
| 1a | Retry layer no longer intercepts | **Fixed** | The band (0,648, 390×104) and the presence row now compute `pointer-events: none`. The ↻ computes `auto`. At 320 the band (0,504, 320×104) is also `none`. | 03, 04 |
| 1b | ↻ hits itself | **Fixed** | 25/25 at 390 and at 320 (failure state, scroll top and scrolled to bottom). | 03, 04, 05 |
| 1c | Chips at 390 failure, scroll top | **Fixed** | Plan today 25/25, Short session 25/25, Check in 25/25, Technique help 25/25. The ↻ at (0,704, 44×44) touches Check in only at a 1 px corner (x 18–44, y 704–705); all 25 grid points on Check in fall outside the ↻ rect. | 03 |
| 1d | Chips at 320×700 failure, scroll top | **Partly fixed.** The band no longer blocks. The second row is still covered by the dock (expected, see below). | Plan today **20/25**: the 5 misses are all inside the ↻'s own rect (0,560, 44×44), which is the expected overlap. Short session 25/25. Check in **0/25** and Technique help **0/25**, covered by the composer dock. | 04 |
| 1e | Second row after scrolling Today to the bottom (the dock case) | **Fixed by scrolling.** Tappable only after scrolling. | Failure state, 320, wheel scroll to bottom (inner scroller scrollTop 116 of 816): Plan today 448, Check in 500, all **25/25**; ↻ 25/25. Idle 320, scrollTop 64 of 764: Plan today 500, Check in 552, all **25/25**. | 05, 08 |
| 2 | Rate limit fails fast | **Not verified for 429.** Verified for the 422 path. | The 422 clip: one POST. The request started +0.50 s after the Finish click and ended +1.95 s after it (resource duration 1,452 ms). The amber failure appeared between +1.1 s (sampler still pending) and +2.1 s. | 02, 03 |
| 3a | Strokes centred at 390 idle | **Pass** | Stroke centre (347, 786) = mic centre (347, 786). Card 298×56. Same after discard. | 06 |
| 3b | Strokes centred at 320 in failure | **Pass** | (277, 642) = (277, 642). | — |
| 3c | Idle→full morph, first frame | **Pass** | Click at t0. First frame (+44 ms) moves 0 px. First moving frame +62 ms (1.5 px). 10 easing frames. Largest single-frame step 35 px at +145 ms. Monotonic. | raw |
| 3d | Console errors | **Pass** | `errors` was empty. Console warnings only: expo-notifications on web, Clerk development keys, `useNativeDriver` fallback, Reanimated transform ×2. No error entries. | — |

Round 4 item 1 (Finish snap), observed in the same run (not in round 5's list): the Finish morph's first frame moves 0 px (+36 ms), then creeps to 7 px by +208 ms and jumps **91.2 px in one frame at +232 ms** (28 → 119 px). The largest frame gap in that window was 100.8 ms. Round 4 measured 80–103 px, so **still broken**.

## Item 1 detail: blockers and computed styles

Shown in the `fold-qa-r5-hits.js` format (`pe` = computed `pointer-events`, `z` = `z-index`).

- **390, failure, scroll top.** All four chips and the ↻ hit 25/25. The presence row is `pe=none z=12 absolute` at (0,648, 390×104). Its inner column is `pe=none z=0`. The ↻ BUTTON is `pe=auto z=0 relative` at (0,704, 44×44).
- **320×700, failure, scroll top.**
  - The ↻ BUTTON at (0,560, 44×44) is `pe=auto`. Its band is `pe=none z=0` (0,504, 320×104), inside a `pe=none z=12 absolute` row.
  - Plan today: 20/25. Its 5 misses are all inside the ↻ rect.
  - Check in (18,616, 138×44): 0/25. Blockers: BUTTON "Workout options" (14,614, 56×56, n=6); DIV (30,629, 24×26, n=4); DIV (85,622, 212×40, n=1); BUTTON "Discard unfinished voice" (85,622, 40×40, n=5); DIV (94.5,630, 21×24, n=4); DIV (131,622, 120×40, n=1); TEXTAREA "Message Reed" (131,631, 120×22, n=4).
  - Technique help (164,616, 138×44): 0/25. Blockers: DIV (131,622, 120×40, n=3); TEXTAREA (n=12); DIV (85,622, 212×40, n=1); BUTTON "Start voice mode" (257,622, 40×40, n=9).
  - Note on the computed styles: I measured `pe` and `z` on these blockers in the idle state at the same scroll position. The dock sits at the same rects in both states; the failure state swaps "More actions" for "Discard unfinished voice" at (85,622). Idle values: Workout options `pe=auto z=0 relative`; DIV (30,629) `pe=auto z=auto relative`; DIV (85,622) `pe=auto z=0 relative`; More actions `pe=auto z=0 relative`; DIV (94,629) `pe=auto z=auto relative`; TEXTAREA `pe=auto z=auto static`. The failure-state blocker list was taken without these fields.
- **320×700, idle, scroll top** (no failure): Check in 0/25 and Technique help 0/25, with the same composer blockers. Plan today and Short session 25/25. The labels in row 2 differ from round 4 (round 4 had "Plan today" and "Technique help" there), but the second row is 0/25 under the composer in both rounds.

Correction to round 4's note: the document has no scroll room at 320×700 (`scrollHeight` 700), but the Today view's **inner** scroller (DIV 0,0, 320×700) does. Its `scrollHeight` is 816 in failure and 764 in idle. Wheel-scrolling it to the bottom moves the second chip row above the dock.

## Item 2 detail: the one clip

- Sampler (1 s), Finish click at t0:
  - +0.1 s: pending, `aria-busy=true`, `aria-disabled=true`, `disabled=true`, ring 1 (one sample).
  - +1.1 s: pending, `aria-busy=true`, mic enabled, ring 1.
  - +2.1 s: amber failure, ×, ↻, mic enabled, ring 0.
- Network: one POST, status 422, start +0.50 s, end +1.95 s. No retry was sent after the 422, so this run did not test the 429 path.
- Not measured: the 429 path. The 3-request retry loop from round 4 is not verified this round.

## Facts vs inferences

- **Observed:** every rect, hit count, computed `pointer-events` and `z-index` value, sampler line, morph number, and network status listed above. The 429 count (0) is also observed.
- **Observed, not explained:** the Finish snap (91 px in one frame, same as round 4); the single mic-disabled sample at +0.1 s after Finish.
- **Inferred:** the band fix comes from the `pointerEvents` prop change. The band now computes `none`, and the chips and ↻ hit correctly, which matches the change. I did not compare the built code.
- **Not verified:** a second failure clip at 320 (I used one clip only); the 429 path; reduced motion; device performance.

## Method notes and mistakes

- A `fold-qa-r5-blockers.js` debug helper returned no chips, which I did not fully trace. I did not use its output. The results above come from `fold-qa-r5-hits.js`, which returns chips and blockers.
- The `Log weight` card is a DIV without `tabindex`. The helper did not measure it, so it is not in the chip results.

## Screenshots (`round5/`)

- `00-start-390.png`: Today, idle, before the clip (390×844).
- `01-full-wave-390.png`: full wave, about 3 s into the recording.
- `02-pending-390.png`: about 0.8 s after Finish, dashed ring on the mic and a spinner in the mascot.
- `03-failure-390.png`: amber × in the composer and ↻ above the dock, scroll top.
- `04-failure-320.png`: 320×700 failure, scroll top. The ↻ sits over Plan today; Check in and Technique help are under the composer.
- `05-failure-320-scrolled-bottom.png`: 320×700 failure after the wheel scroll to the bottom; all chips are above the dock.
- `06-idle-390-after-discard.png`: 390 idle after discard.
- `07-idle-320-after-discard.png`: 320 idle, scroll top.
- `08-idle-320-scrolled-bottom.png`: 320 idle after the wheel scroll to the bottom.

Raw: `raw/clip3s-sampler.json` (1 s composer samples and resource timing), `raw/morph-idle-to-full-and-finish.json` (frame paths and events for the morph analysis).

## Summary for the parent

- **Item 1 (chips):** the `box-none` prop fix works. The band computes `pointer-events: none`, the ↻ hits itself (25/25), and all chips are tappable at 390 failure (25/25 each). At 320×700 the second row is still under the composer dock at scroll top (0/25), as expected. Plan today's 5 misses are inside the ↻'s rect, also expected. Scrolling the Today list to the bottom makes every chip tappable (25/25) in failure and idle.
- **Item 2 (fail fast):** one 422 clip gave one request and an amber failure about 2 s after Finish. The 429 path was not exercised, so the fail-fast check for rate limits is not verified.
- **Item 3 (smoke):** the strokes are centred at 390 and 320; the idle→full first frame moves 0 px; no console errors. Round 4's Finish snap is still there (91 px in one frame).
- **Budget:** 1 of 3 recordings, 1 transcription request, 0 × 429.
