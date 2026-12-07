# Fold voice composer — browser QA, round 4 (report only)

Scope: the round 4 change list. Morph snap (item 1, re-measured per frame), Today chip hit-tests during a failure (item 2), clip ending with no feedback (item 3), mic stuck disabled (item 4), and the quick regression pass. No app source, tests, config, or docs were edited. Nothing was built, deployed, installed, committed, or pushed. No agents were spawned. No chat message was sent: the Send button was not clicked. The draft was cleared (textarea value `""` at the end). The browser session was closed (`No active sessions`).

## Environment

- URL: `https://reed.localhost/` (HTTP 200 at start). Route after sign-in: `https://reed.localhost/reed`.
- Browser: `agent-browser` 0.38.2, Chrome for Testing 147, launched with `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"`. Session `fold-qa-r4`; after it hung, a fresh session `fold-qa-r4b` (same args) was opened, signed in the same way, and used for the 320 regression pass and console check.
- Account: the `design` test account, signed in with **Sign in** and the dev email code. The email and password were read from the local test-account file named in AGENTS.md, with `jq` piped straight into the form. Nothing was printed. Account details are not in this report, the screenshots, or the JSON.
- Viewports: 390×844 (main), and 320×700 reached by a live resize from 390 (`set viewport`). Note: 320×700 has no scroll room on the Today view (`scrollHeight` 700 = viewport).
- Reloads: one full reload at the start, one before the sampler was installed, and a reload in the second session. Full reloads reset in-page recorders, so each recorder was reinstalled after a reload.
- Frame sampling: an in-page `requestAnimationFrame` recorder read the seven composer stroke paths' `d` attributes every frame, along with pointer and click events and their `performance.now()` times. Analysis is offline (node). Raw dumps are in `raw/`. The helper scripts are in `tools/` for the next round.
- Presses: real CLI clicks for most transitions. Timed interrupts (second press at +100 ms) were dispatched in the page with pointer, mouse, and click events, because CLI calls can't land within 100 ms. Discard was dispatched in the page after CLI clicks started hanging (see "Browser instability").
- Backend: `POST https://hallowed-vole-649.eu-west-1.convex.site/speech/transcribe` (the app's Convex site). The HARs were reduced to status, body, and timing in `raw/speech-transcribe-responses.json` and then deleted, because HARs carry request headers. Responses seen: `422` `{"error":"No speech was detected.","code":"empty_transcript"}` (25 responses) and `429` `{"error":"Too many voice requests. Please wait before retrying.","code":"rate_limited"}` (31 responses). No clip produced text, so no transcription success or retry success was observed.
- Rate limiting: my early cycles sent about a dozen 422 requests in a few minutes. After that, the endpoint returned `429 rate_limited`, and each Finish produced three 429 requests about 1.2 to 1.8 s apart (the client retries 429). The 429 windows cleared after one to four minutes. This affected the first clip-ending runs and part of item 4, so I re-ran item 3 after the limiter reset (see item 3).

## Results by round 4 item

| # | Item | Status | Evidence | Shots |
|---|---|---|---|---|
| 1 | Morph snap | **Partly fixed.** Idle→full, full→typing, and typing→full no longer jump on the first frame. Full→idle (Finish) still snaps: one frame moves 80–103 px (about 60–75% of travel) at +181 to +214 ms. Reversals during the two interruptions are smooth. | See the table below. | `raw/morph-cycle-*.json`, `raw/mode-cycle-*.json`, `raw/interrupt-*.json` |
| 2 | Today chip hit-tests during a failure | **Still broken.** The ↻ itself hits (25/25). Chips under the pass-through band still get 0/25. | 390 failure: 0/25 on both second-row chips. 320×700 failure: 0/25 on all four chips. | 15, 16, 17 |
| 3 | Clip ending with no feedback | **Fixed on the 422 path, in 6 of 6 clip runs** (5 s ×3, 20 s ×2, 45 s ×1). Round 3's silent end did not reproduce. **New:** one 422 left the UI pending for 4+ minutes (see item 4). | 422 → amber failure (× and ↻) in 1–2.7 s, every run. | 13, 14, 22, 23 |
| 4 | Mic stuck disabled | **Not reproduced** as round 3 described (3 back-to-back silent clips: mic enabled every time). **New issue:** a stuck pending state with `aria-busy=true` and the mic still enabled. One transient `aria-disabled=true` seen. | Details below. | 22, 23, 24, 25 |
| R | Regression pass | **Pass** on every item in the list (see table below). Draft card 56 px, not 60 px (round 3's note not reproduced). | — | 18–21, 26–30 |

### Item 1 — morph numbers

Method: each frame, the mean x of the seven points of each stroke is taken, measured from the frame just before the press. "Travel" is the largest per-stroke displacement at +600 ms. "First frame" is the first frame after the press. "Easing frames" are frames with displacement between 2% and 98% of travel. Monotonic means no stroke moves back against the overall direction by more than 2% of travel.

| Transition | Runs | First frame after the press | First frame that moved | Easing frames | Largest single-frame step (time from press) | Monotonic |
|---|---|---|---|---|---|---|
| Idle → full (mic) | 6 | 0.00 px (0%) | +48 to +75 ms (0.33 px) | 9–10 | 34.7–35.0 px (+148 ms) | yes |
| Full → typing (keyboard) | 3 | 0.00 px (0%) | +48 to +64 ms | 12 | 23.4–23.5 px (+148 to +164 ms) | yes |
| Typing → full (compact wave) | 6 | 0.00 px (0%) | +48 to +64 ms | 13–14 | 26.6–26.9 px (+148 to +184 ms) | yes |
| Full → idle (Finish) | 6 | 0.00 px (0%) | +59 to +83 ms (0.29–0.33 px), slow creep to about 15 px by +171 to +177 ms | 7–8 | **79.7, 79.9, 94.7, 80.2, 102.5, 102.2 px** (+181 to +214 ms) | yes (the step is a jump, not a reversal) |

Round 3 for comparison: first frame 65–94% of travel in all four transitions; 111 px on idle→full.

Full → idle detail (runs 1 and 4 shown):
- Run 1: 1.34 px (+86), 3.56 (+154), 7.65 (+156), 15.17 (+177), **95.02 (+182)**, 110.16 (+198), 119.49 (+215), 125.64 (+231).
- Run 4: 1.34 px (+103), 3.56 (+104), 7.68 (+170), 15.22 (+171), 30.2 (+181), **110.36 (+198)**, 119.67 (+214), 125.78 (+231).
- The same shape repeats in all six Finish transitions. Frame gaps around the snap are normal (about 16 ms), so the snap is not a stall. The stall comes earlier, at +84 to +170 ms, with a 65 to 91 ms gap.

Frame delivery: mean rAF gap 16.6–17.6 ms during the idle→full and typing transitions (max 28–50 ms). Mean 18.6–21.1 ms during the Finish windows (max 65–91 ms). A 65 to 91 ms gap happened in the same window as the Finish snap in every run.

Press timing: the morph starts on the release, and the click event is what I timed. The first moving frame was 48–75 ms after the click, not the 14 ms round 3 reported. I did not reproduce the round 3 press-timing observation directly.

Layout probe (one Finish, 390, rect recorded every frame): during the Finish morph, the Finish button shrinks from 40 px to 20 px wide (+55 to +170 ms) and is replaced by the mic at x 301 (327 before) at +173 ms. The field springs from 156 px to 189 px wide over about 250 ms. In this probe the step was 30 px at +182 ms and then slow creep, not 80 px. So the step size varied with recording conditions.

Interruptions (page-dispatched second press at +100 ms, 3 runs each):

| Case | Runs | Second press landed at | Forward motion, largest step | Reversal | Round 3 |
|---|---|---|---|---|---|
| Idle→full (mic), then Finish | 3 | +106, +107, +112 ms | 7.7, 7.7, 4.3 px (forward, before the reversal) | Smooth. Decays from 15.9 px (8.2 px in run 3) to 0 over about 200 ms, at most 4 px per frame | 104 px snap |
| Typing→full (waveform), then keyboard | 2 | +103, +104 ms | 3.2, 5.5 px (forward) | Smooth. Decays from 6.3 px (11.6 px in run 2) to 0 over about 250 ms | 87 px snap |

### Item 2 — Today chip hit-tests in failure

Round 3's second-row labels ("Next focus", "My progress") are not on the Today view today. The content changed, so I tested the chips that are there: row 1 "Get going" and "Short session", and row 2 "Plan today" and "Technique help". Each chip was tested with a 5×5 grid of `elementFromPoint` points inside its rect. Nothing was activated; no chip or ↻ was clicked.

| Viewport and state | Chip (rect, css px) | Hits | ↻ (rect) | What covers the chip |
|---|---|---|---|---|
| 390, failure | Get going (18, 609, 172×44) | **25/25** | 25/25 (0, 704, 44×44) | — |
| 390, failure | Short session (200, 609, 172×44) | **25/25** | | — |
| 390, failure | Plan today (18, 661, 172×44) | **0/25** | | DIV 390×104 at (0, 648), `pointer-events: auto`, `position: relative`, z-index 0 |
| 390, failure | Technique help (200, 661, 172×44) | **0/25** | | same band |
| 320×700, failure | Get going (18, 564, 138×44) | **0/25** | 25/25 (0, 560, 44×44) | DIV 320×104 at (0, 504), `pointer-events: auto` |
| 320×700, failure | Short session (164, 564, 138×44) | **0/25** | | same band |
| 320×700, failure | Plan today (18, 616, 138×44) | **0/25** | | composer row (y 614–670) |
| 320×700, failure | Technique help (164, 616, 138×44) | **0/25** | | composer row |
| 320×700, idle | Get going / Short session | **25/25** | — | — |
| 320×700, idle | Plan today / Technique help | **0/25** | — | composer row (y 614–670) |

- The ↻ overlaps "Get going" at 320 (x 18–44, y 564–604) by 26×40 px. The ↻ is on top, so taps on that corner go to Retry.
- The 390 band is the same shape as round 3 (0, 648, 390×104). Round 3 reported z-index 12. Now it's z-index 0 and still `pointer-events: auto`, so the pass-through did not land in this build.
- At 320×700 the second row is unreachable even when idle, because the composer row sits on top of it. This was not measured in round 3.

Screenshots: `15-failure-390-today-chips.png`, `16-failure-320-today-chips.png` (the amber ↻ sits over the "Get going" row), `17-idle-320-today-chips.png`.

### Item 3 — clip ending

Sampling: an in-page sampler read the composer every 1 s from the mic press to about 12 s after Finish. It recorded: card border colour, left button label, `Retry voice transcription` present, dashed pending ring count, mic `aria-disabled` and `aria-busy`, and any `role=alert` or `role=status` text inside the composer. The network status and JSON body came from the HAR, reduced to `raw/speech-transcribe-responses.json`.

Run 1 (5 s full-wave clip, 422 path), as an example of the per-second log:

| Time after Finish | Left button | Border | Retry | Ring | Mic | Network |
|---|---|---|---|---|---|---|
| 0.0 s | Finish click (composer in full wave) | blue, 0.42 alpha | no | 0 | absent | — |
| +0.7 s | Workout options | blue, 0.55 alpha | no | **1** | `aria-busy=true`, enabled | POST sent |
| +1.7 s | **× Discard unfinished voice** | **amber** (229,163,111, 0.55) | **yes** | 0 | enabled | **422** `empty_transcript` |
| +2.7 s to +10.7 s | × Discard unfinished voice | amber | yes | 0 | enabled | (no more requests) |

Runs 2 and 3 are the same. The failure state appeared at +1.7 s in all three. In run 1 a screenshot at about +2 s showed the pending ring (13), and the 1-s sampler had already shown failure at +1.7 s. The two timelines disagree by about a second. My screenshot command ran after its own sleep and CLI latency, so I can't tie the two exactly.

Summary across clip lengths (all went to amber failure; border colour amber):

| Clip | Runs | Pending ring | Failure (× and ↻) | Requests after Finish |
|---|---|---|---|---|
| ~5 s full wave | 3 | +0.7 s | +1.7 s | 1 POST each, 422 `empty_transcript`, 594–664 ms |
| ~20 s full wave | 2 | +0.7 s | +1.7 s and +2.7 s | 1 POST each, 422 `empty_transcript`, 1,053–1,365 ms |
| ~45 s full wave | 1 | +0.7 s | +1.8 s | 1 POST, 422 `empty_transcript`, about 1.1 s |
| ~5 s during rate limit (earlier) | 3 | +0.7 s | +4.7 s | 3 POSTs, 429 `rate_limited` each |

Round 3's "no feedback after a 21 s clip" did not reproduce in the six clip runs above. My pilot (13:53, before the sampler existed) went to idle within about 2 s of Finish, with a 422 in the log, and no failure state. I could not reproduce that. Its clip length was not recorded.

Round 3's issue 1 ("nothing shows") is not gone entirely: see the stuck pending state under item 4, which is the same symptom after a different sequence.

Screenshots: `13-clip-pending-ring-390.png` (pending: ring and spinner, about +2 s, see the timing note above), `14-clip-after-422-failure-390.png` (amber failure, × and ↻), `22-pending-stuck-390.png` (stuck pending, see item 4), `23-stuck-pending-after-422-390.png` (stuck pending, mascot "thinking", dashed ring on the mic).

### Item 4 — mic stuck disabled

- **3 back-to-back silent clips (~3 s each, 422s):** each press started a recording (Finish visible), each reached amber failure within 1 to 2 s, and I discarded it. The mic had `aria-disabled` absent in every sampled frame, and it was enabled immediately after each Discard. No mic stall longer than 3 s after a clip ended.
- **A mic press while a clip was still pending (+0.5 s):** accepted. A second recording started while the first one was pending. This allows overlapping clips. It may be intended; it is not what round 3 described.
- **Stuck pending after a 422 (new, one occurrence):** After the rate-limit run, I pressed Finish on a clip (14:14:26). The request was `422 empty_transcript` in 887 ms. The composer stayed in the pending state after that response. Observed over about four minutes (sampled at 14:17 and 14:18, and screenshot 23): the dashed pending ring on the mic, mic `aria-busy=true`, `aria-disabled` absent (enabled), no failure, no ↻, no × (the Discard button was absent), and the mascot in its "thinking" spinner. No further transcription request was sent during that time.
- **How it ended:** a mic press, which started a recording (Finish visible), then Finish, which then went through one more `429` and reached amber failure (× and ↻, mic enabled). One sample during that transition read `aria-disabled="true"`, `aria-busy=false`, with × present and ↻ absent. That reading lasted less than the ~10 s I sampled, and I did not measure its length. Screenshot 25 was taken in that transition: it shows the amber failure (× left, ↻ at left, mic enabled), so the disabled reading was transient.
- **Round 3's mic stall (`aria-disabled` for 20+ s after a clip):** not seen in this round. The closest observation is the stuck pending above, which is `aria-busy` rather than `aria-disabled`.
- **Last network events before the stuck state:** `429 rate_limited` at 14:13:28 (one request, then OPTIONS 204), then `422 empty_transcript` at 14:14:26 (887 ms, then OPTIONS 204). No transcription request after that in the HAR, which ends after the stuck period.
- **Console during the stuck state:** not captured. The CLI calls stopped responding after the stuck state (see Browser instability), so I have no console entries from that window.

### Regression pass

| Check | Result | Evidence |
|---|---|---|
| Strokes centred in mic, idle, empty, 390 | **Pass** | stroke centre (347, 786) = mic centre (347, 786) |
| Strokes centred, idle with draft "x", 390 | **Pass** | (301, 786) = (301, 786); the mic moves to x 301 with a draft |
| Strokes centred, failure, 390 | **Pass** | (347, 786) and (301, 786) with a draft, both equal to the mic |
| Strokes centred after live 390→320, idle | **Pass** | (277, 642) = (277, 642) |
| Strokes centred after live 390→320, failure | **Pass** | (277, 642) = (277, 642) |
| Card 56 px, 390: idle, full, typing, failure | **Pass** | 310×56, 310×56, 310×56, 298×56 |
| Card 56 px, 320: idle, full, typing, failure | **Pass** | 320×56 in all four |
| Card with draft "x", 390 | **Changed from round 3** | 310×56 (textarea 22 px). Round 3 reported 60 px and 44 px. Not reproduced. |
| No horizontal overflow at 320 | **Pass** | `scrollWidth` = `clientWidth` = 320 in idle, full, typing, failure |
| `aria-hidden` only in full wave | **Pass** | 390 and 320: full wave has textarea and "Show full waveform" under an `aria-hidden="true"` ancestor. Idle and typing do not. |
| Short tap (<350 ms) leaves nothing | **Pass** | Mic press then Finish at +122 ms: no ring, no failure, no retry, no discard in the sampler at 0.4–3.6 s. The request log showed **no** transcription request for this tap (the round 3 check did not look at the log). |
| No new console errors | **Pass** | `errors` empty. Warnings: expo-notifications (web), Clerk development keys, `useNativeDriver` fallback, Reanimated transform ×2. No new error types. |

Screenshots: `18-idle-empty-390.png`, `19-idle-draft-390.png`, `20-full-wave-390.png`, `21-typing-390.png`, `26-idle-320-after-live-resize.png`, `27-full-wave-320.png`, `28-typing-320.png`, `29-failure-320.png`, `30-final-idle-320.png`.

## New issues, ranked by user impact

1. **A clip can stay pending forever after a 422.** High.
   - Repro: a 422 after a rate-limited Finish and an overlapping recording. The response came in 887 ms; the UI stayed pending for 4+ minutes, with no failure, no retry, and no discard. The mic stayed enabled but its `aria-busy` was on.
   - Impact: the user has no way out of the state except pressing the mic again, and no sign the recording was lost.
   - Evidence: `23-stuck-pending-after-422-390.png`, the sampler at 14:17–14:18, and the HAR entry for 14:14:26.
   - Not reproduced on a clean run (3 clean 422 runs and 6 long-clip runs all went to failure).
2. **The full → idle (Finish) morph still snaps.** High.
   - Every Finish (6 of 6 runs) moves the strokes 80–103 px in one frame at +181 to +214 ms, after a slow start. Idle→full, full→typing and typing→full are smooth.
   - Impact: every clip ends with a visible jump.
   - Evidence: the table in item 1.
3. **Second chip row unreachable in failure at 390, and at 320×700 in every state.** Medium–high.
   - At 390 failure, the 104 px pass-through band (0, 648) still takes taps on the second row (0/25). At 320×700 the composer row covers the second row in idle as well.
   - Evidence: item 2 table and screenshots 15–17.
4. **The client retries 429 three times per Finish, which keeps the limiter busy.** Medium.
   - Each Finish during a limit window sends three requests about 1.5 s apart. In my session the endpoint returned 31 `429`s and 25 `422`s, and the limit hit after about a dozen quick silent clips.
   - Impact: repeated silent test clips and short retries stretch the pending state and can trigger the limit for everyone on the account.
5. **Overlapping recordings are allowed.** Low–medium. Needs a product decision.
   - A mic press during a pending clip starts a second recording. The two can then resolve in either order, which is how item 4's stuck state may have started (inference).
6. **Round 3's silent long-clip ending and mic stall were not reproduced.** Unknown.
   - Six clip-end runs and three back-to-back clips. The pilot silent end (13:53) is unexplained.

## What I could not verify

- A successful transcription or a successful retry: every request returned 422 or 429.
- The cause of the full → idle snap. The layout probe shows the Finish→mic swap and the field spring in the same window. Whether the snap is the morph timing or a late destination change (the idle target `micX`) is unknown. A per-frame trace of `micX`, `fieldX` and `rightX` in `FoldStrokes` would settle it.
- The cause of the stuck pending state, and whether it clears without a user press. I waited about four minutes and then pressed the mic and Finish.
- How long `aria-disabled="true"` lasted in the transient reading.
- The pilot's silent end (13:53, idle within 2 s, 422 in the log): no per-second log existed for it, and it did not reproduce.
- Chips "Next focus" and "My progress": not on the Today view any more. I tested the chips that are there.
- The rate limiter's window. The gaps I saw: the last 429 of the first run at 12:02:29 UTC, next 422 at 12:05:54 (about 3.5 min); the last 429 of the second run at 12:13:28 UTC, next 422 at 12:14:26 (58 s). It is not a fixed quiet period, and I can't say what it counts.
- Reduced motion, device performance, and morph at interrupt delays other than ~100 ms.
- Screenshot 24 (taken after the mic press in the stuck state): I did not review its contents in detail.
- The small white bolt icon over the blue dumbbell button at bottom left in screenshot 23 (and 22): not identified; likely a dev overlay, not investigated.

## Browser instability

- After the stuck state, `agent-browser` CLI calls hung for several minutes (`eval`, `click`, `set viewport`, `dialog status`, and `get url` at one point). `get url` answered earlier and then stopped. No JS dialog was confirmed. I can't tell whether the page's main thread was blocked or the daemon was.
- I force-killed the session's own daemon and Chrome processes (14 PIDs, all from this session), then opened a fresh session `fold-qa-r4b`, signed in, and finished the 320 pass. `agent-browser session list` shows no active sessions now.
- Side effect, my mistake: when I cleaned up `/tmp`, I also removed `/tmp/claude-501`, which holds harness task output. One background-task output file was lost (it's temp output only; nothing in the repo was touched).

## Facts vs inferences

- **Observed:** all numbers, rects, hit-test counts, frame samples, HAR statuses and bodies, console warnings, screenshots, and the timings in the item tables.
- **Observed but not explained:** the full → idle snap; the stuck pending state after a 422; the hung CLI calls; the pilot's silent end.
- **Inferred (not verified):**
  - The full → idle snap may come from the idle target (`micX`) changing when the mic remounts, rather than the morph timing alone. The layout probe is consistent with this.
  - The stuck pending may come from a late or overlapping response for a second clip, or from the 429 retry path leaving the pending flag set.
  - The 429 retry loop makes the limiter trip faster; this is a count, not a measured cause.

## Screenshot index (`round4/`)

- Start and idle: `00-start-390.png` (intro splash), `01-idle-empty-390.png`, `18-idle-empty-390.png`, `19-idle-draft-390.png`
- Full wave and typing: `20-full-wave-390.png`, `21-typing-390.png`, `27-full-wave-320.png`, `28-typing-320.png`
- Clip ending and failure: `13-clip-pending-ring-390.png` (pending, about +2 s), `14-clip-after-422-failure-390.png` (amber failure), `22-pending-stuck-390.png` (pending, 25 s wait), `23-stuck-pending-after-422-390.png` (stuck pending), `24-stuck-after-mic-press-390.png` (not reviewed in detail), `25-mic-disabled-with-discard-390.png` (amber failure after the transient disabled reading)
- Today chips: `15-failure-390-today-chips.png`, `16-failure-320-today-chips.png`, `17-idle-320-today-chips.png`
- 320 regression: `26-idle-320-after-live-resize.png`, `27-full-wave-320.png`, `28-typing-320.png`, `29-failure-320.png`, `30-final-idle-320.png`
- Other: `state-check-after-cycles.png` in `raw/` (idle, between cycles)

Note on file names: the screenshot of the stuck pending state was first saved under a failure-state name by a command that timed out. I renamed it to `22-pending-stuck-390.png` after checking that it shows the pending state.

## Raw data (`round4/raw/`, `round4/tools/`)

- `morph-cycle-1..3.json`, `mode-cycle-4..6.json`: per-frame stroke paths and pointer/click events for the morph table.
- `interrupt-A-*.json`, `interrupt-B-*.json`: the page-dispatched interrupt runs.
- `clip5s-run-*.json`, `clip5s-422-run-*.json`, `clip20s-run-*.json`, `clip45s-run-1.json`: 1-s composer samples and resource timings for item 3.
- `mic-b2b-samples.json`, `mic-press-during-pending.json`, `mic-disabled-6s.json`, `stuck-pending-5s.json`: item 4 samples.
- `short-tap-122*.json`: short tap.
- `speech-transcribe-responses.json`: status, body, and timing for the 56 transcription POSTs in the session (25 × 422, 31 × 429). The raw HARs were deleted.
- `tools/`: the install, sampler, interrupt, analysis, chip and regression scripts used here.

## Summary for the parent

- **Item 1 (morph), partly fixed.** Idle→full, full→typing, and typing→full are fixed: the first frame moves 0 px, and easing takes 9–14 frames. Full→idle (Finish) still jumps 80–103 px in one frame at +181 to +214 ms in 6 of 6 runs. The two interruptions reverse smoothly (largest reversal step 3–8 px). Round 3's 104 px and 87 px snaps don't reproduce.
- **Item 2 (Today chips), still broken.** The ↻ hits itself (25/25). The pass-through band (0, 648 at 390, z-index 0, `pointer-events: auto`) still blocks the second chip row (0/25). At 320×700 the first row is blocked by its own band (0/25) and the second row by the composer, in idle too.
- **Item 3 (clip ending), fixed on the 422 path.** 422 `empty_transcript` → amber failure (× and ↻) in 1–2.7 s, every time (6 of 6 clip runs, 5–45 s). Round 3's silent end did not reproduce. A rate-limited sequence led to a different bug (below).
- **Item 4 (mic stuck), not reproduced as described.** Three back-to-back silent clips left the mic enabled every time. New: after a 422 that followed a rate-limit run, the composer stayed pending for 4+ minutes (`aria-busy`, mic enabled, no failure, no ↻), and the browser's CLI calls hung around the same time.
- **New, ranked:** (1) a 422 can leave a clip pending indefinitely (high); (2) the Finish snap (high); (3) second-row chips blocked (medium-high); (4) three 429 retries per Finish feed the rate limit (medium); (5) overlapping recordings allowed (low–medium, a product call).
- **Regression pass:** passes, except the draft card is 56 px, not round 3's 60 px (not reproduced). Strokes centred at 390 and 320 (dx 0, dy 0), no overflow at 320, aria-hidden right, short tap leaves nothing (and sends no request), no console errors.
- **Could not verify:** a successful transcription or retry; the cause of the Finish snap; the cause and end of the stuck pending; the pilot's silent end; the mic-disabled reading's length.
