# Three voice-composer takes

22 October 2026. Continuation of the waveform study after Farzin rejected the recordings panel and text-heavy states. These are isolated design prototypes. Production composer integration awaits a choice.

Open `three-takes.html` on the existing local study server at `http://127.0.0.1:8769/three-takes.html`. The self-contained page is also published inline in the thread. Use 1–3 or the picker to switch; R replays. A new selection previews recording after 500 ms. Ready returns to idle. The slow-motion and reduced-motion controls belong to the study, not the app.

## Directions

- Fold: seven continuous microphone strokes spread into the field. Finish gathers them back to the microphone while the processing ring remains small. Typing is available through the keyboard control; starting from a focused draft preserves editing. Most explicit voice mode; typing requires a tap.
- Underline: the strokes move beneath the draft as a low-amplitude waveform. The field remains editable and elapsed time uses the former mic position. Least visual interruption; the audio signal has less space.
- Orbit: the strokes become a compact waveform inside the mic button. The field remains editable. Least layout change; the signal is smaller.

All use Reed's existing dark palette, embedded Figtree, 56 px composer and 44 px action targets. No recordings list, tab, details sheet or status paragraphs. Processing is a small ring. Failure adds an amber retry icon beside Reed and a discard icon at the composer's left; the microphone remains available for another recording. The same error controls persist during later capture. Send waits for unresolved voice; completion never sends automatically.

## Motion

Occasional state indication and feedback. Mode morphs use 240 ms, matching Reed's existing mode duration; draft arrival uses 180 ms; press response uses 100 ms. The shape and arrow-to-square transitions use the animate skill's on-screen movement curve. Actual SVG control points interpolate because a continuous microphone-to-waveform shape is the requested effect. DOM layout changes do not supply the morph source: each transition captures the currently rendered strokes, including mid-transition reversal. Pending rings use linear rotation. Reduced motion uses static waveform levels and static ring marks. Hover styles are gated to fine pointers. No new dependencies.

## Verification

- Collaborative browser: 39 behavior assertions passed, 13 for each direction. Covered focused typing, capture during processing, ordered completion, preserving drafts/caret, duplicate completion, capture after failure, Send gating, retry/discard, cancel, 10:30 finalization once without sending, and absence of a recordings dialog.
- Collaborative browser: 6 coordinate-continuity assertions passed. Starting and reversing each morph preserved every current SVG coordinate at transition time zero.
- HTML preview: 90 layout combinations passed across 320, 360, 390, 600 and 728 px. Every tested state kept the composer at 56 px, visible product actions at least 44 × 44 px, and no horizontal page overflow. Each width exercised all three directions in idle, typing, failure, overlap, time-limit and processing states.
- Visually inspected all three recording directions at 320 px and the inline failure treatment. HTML previews reported no console errors. Whitespace and inline JavaScript syntax checked locally.
- A later optional collaborative-browser recording attempt failed with `Preview automation recordingStart timed out after 15000ms.` Subsequent evaluation and recording-stop calls reported `No preview automation host is available`. No motion recording or measured frame-rate claim is made.

Waveform levels, transcription, failures and completion are simulated. No real microphone, provider request, persistence, permission or physical-device behavior was established here. The existing backend/permissions work remains separate. No deployment, native build, commit or push was performed.

`build-takes.py` regenerates this standalone HTML using the previous study's embedded font and the prototype skill's picker chrome. It does not import into production code.
