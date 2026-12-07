# Reed dictation: research, audit and proposed behavior

22 October 2026. Owner: Farzin. Research and design study. Follow-up implementation is in progress, not deployed.

Follow-up decisions: Farzin selected `gpt-transcribe`, rejected the expanded/multi-row composer proposals, and requested a microphone that morphs into an elegant waveform within the existing single row. Dictation reliability and contextual iOS/Android permissions are separate delegated implementation tasks. The interactive study at `.scratch/stt-dictation/prototype.html` now follows the waveform direction. It remains a simulation, not the application's recording UI.

Farzin requested a software-craft audit, competitor research, long voice notes, recording while previous clips transcribe, and a clearer composer. Source inspection and synthetic reproductions below are current-checkout evidence. They are not measurements of the deployed TestFlight binary, live model accuracy, or physical microphone behavior. No deployment, dependency installation, native build or production source change was performed for this study.

## Decisions and open choices

- One recording may run for 10 minutes plus a final 30-second grace period. Five minutes is a soft suggestion, not a stop.
- At 5:00, show one gentle suggestion to finish a thought and start another clip. Do not repeat it every minute or interrupt speech with audio.
- At 10:00, say the recording is ending soon. Show the final 30 seconds in the UI. The user should know when capture will end, even if the grace period is an internal implementation detail.
- At 10:30, stop capture and enqueue transcription once. Never send the chat message automatically and never restart the microphone automatically.
- Let the user record another clip and edit the draft while earlier clips transcribe. Allow only one microphone capture at a time; do not confuse recording concurrency with upload concurrency.
- Farzin explicitly selected **Send waits until all clips finish**. A failed clip must be retried or explicitly discarded before Send enables. Continuing to speak must remain possible.
- Append finalized text in recording order, once per clip, without replacing manual edits.
- UI direction is one fixed-height composer row. The microphone's strokes become the waveform. A keyboard control folds the wave beside an editable draft while capture continues. No recorder shelf or additional toolbar row.
- Recommendation, not yet approved: stop and preserve capture on app backgrounding, phone-call/audio interruption or microphone change in the first implementation. Sustained locked-screen recording is a distinct capability requiring native configuration and real-device evidence.
- Recommendation, not yet approved: retain failed/unresolved clips on-device for recovery; remove successful audio after durable draft insertion, and provide explicit discard. Agree retention/backlog limits before implementation; do not quietly expire a pending ten-minute recording.

## What established dictation products do

### Wispr Flow

The user referred to “whisperflow”; this research assumes **Wispr Flow**. Its Android docs describe a fixed five-minute session, a warning roughly a minute earlier, and automatic stop/submission at the limit. That preserves the recording rather than cancelling it. Android ignores a new recording press while transcription is processing. These are product-specific choices, not an Android-wide five-minute restriction. [Official Android time-limit behavior](https://docs.wisprflow.ai/articles/2312866822-Dictation-session-time-limits-on-Android).

Flow distinguishes unavailable capture from captured audio whose text is missing. The latter can be retried from retained history; audio never captured cannot be recovered. It documents handling mic disconnection and interrupted sessions. Reed should use similarly honest states: microphone failure, saved audio awaiting transcription, and completed text are different outcomes. [Official microphone troubleshooting](https://docs.wisprflow.ai/articles/4351452717-troubleshooting-mic-issues).

Insertion is a separate failure boundary. Flow offers copying/recovering a transcript when it fails to land in the target field. Some desktop flows can be interrupted by newer dictation, and recovery can itself block recording. Do not infer a proven non-blocking queue from its marketing or copy those constraints into Reed. [Official insertion/recovery behavior](https://docs.wisprflow.ai/articles/7971211038-Fix-text-not-pasting-after-dictation).

Its accessibility docs distinguish screen-reader announcements, keyboard navigation and reduced motion, and acknowledge platform gaps. For Reed, announce start, stop, threshold warning and failure; do not announce a changing timer or every waveform sample. [Official accessibility guide](https://docs.wisprflow.ai/articles/3941699399-keyboard-and-screen-reader-accessibility-in-wispr-flow).

### Superwhisper

Superwhisper documents storing audio, the original transcription and formatted results separately, with history/reprocessing and configurable retention. The transferable pattern is recoverability and separation of capture, recognition, formatting and insertion. Reed does not need its global keyboard integration, model picker, perpetual archive or general-purpose text automation. [Official history/reprocessing guide](https://superwhisper.com/docs/get-started/history).

### What this establishes

These are documented behaviors, not claims about either company's private architecture or independent reliability measurements. The strongest shared lesson is to protect captured speech and make recovery reachable. A decorative waveform does not supply that guarantee. Farzin's non-blocking requirement is a Reed-specific extension beyond the documented Flow Android experience.

## Current OpenAI choices

Verified against official docs through the OpenAI developer-docs tools on 22 October 2026.

| Model | Intended use | Published estimated cost | Reed fit |
| --- | --- | --- | --- |
| `gpt-transcribe` | Completed files, optionally streamed transcript output; also committed Realtime turns | $0.0045/minute, about $0.04725 for 10:30 | Recommended first candidate for Reed's stop-then-transcribe flow |
| `gpt-live-transcribe` | Live microphone transcript deltas | $0.017/minute, about $0.1785 for 10:30 | Consider if live words during capture become a requirement |
| `gpt-4o-mini-transcribe` | Existing file-transcription integration | $0.003/minute, about $0.0315 for 10:30 | Current source fallback; deprecated |

Prices exclude retries, Convex costs and optional note formatting. They are estimates from the published per-minute table, not measured invoices. Account access to the new models was not tested. [Official workflow selection](https://developers.openai.com/api/docs/guides/transcription), [pricing](https://developers.openai.com/api/docs/pricing), [GPT-Transcribe model](https://developers.openai.com/api/docs/models/gpt-transcribe), [GPT-Live-Transcribe model](https://developers.openai.com/api/docs/models/gpt-live-transcribe).

OpenAI lists `gpt-4o-mini-transcribe`, `gpt-4o-transcribe`, `gpt-4o-transcribe-diarize` and `whisper-1` for shutdown on **26 February 2027**. Moving to the larger old 4o transcription model is not the preferred long-term migration. [Deprecations](https://developers.openai.com/api/docs/deprecations#2026-08-26-transcription-models).

`gpt-transcribe` accepts topic context, literal keyword hints and multiple language hints. Those could help exercise names, units and mixed-language speech; they do not prove accuracy. Avoid turning hints into required words or rewriting negation, loads, reps or pain descriptions. Evaluate with accented speech, gym noise, long pauses and realistic terminology. [File transcription and context inputs](https://developers.openai.com/api/docs/guides/speech-to-text).

Streaming the output of a completed file is different from streaming microphone audio. Recording clip B while clip A's file transcribes requires neither WebRTC nor a permanent WebSocket. A Realtime design adds audio-buffering, reconnect/commit and event-ordering responsibilities; its completion events can arrive out of order too. [Realtime transcription](https://developers.openai.com/api/docs/guides/realtime-transcription).

### Size and length

The current native preset targets 128 kbps AAC. At that target, 630 seconds is approximately 10.08 MB before container overhead. The application should measure actual bytes; bitrate estimates are not enforcement. A 10:30 time cap plus a conservative byte cap can fit the file path without an audio-splitting system.

The provider accepts files up to 25 MB; Convex multipart requests have a separate 20 MiB limit and HTTP actions have 64 MiB runtime memory. Reed currently buffers entire request bodies and builds another outbound form. Native raw uploads avoid the multipart ingress limit, but not buffering/memory costs. Do not promise that every near-25 MB file is safe. Prefer one documented safe byte budget and early streamed enforcement over raw/multipart surprises. [OpenAI file limits](https://developers.openai.com/api/docs/guides/speech-to-text), [Convex HTTP limits](https://docs.convex.dev/functions/http-actions#limits).

Chunking is not necessary just to meet the requested ten-minute cap. Add it only if model evals or measured memory/latency show a need. Do not stop/restart a recorder every few seconds and assume no phonemes are lost at file boundaries.

## Software-craft audit

Reviewed `lib/speech/*`, `convex/speech.ts`, `convex/speechHttp.ts`, the shared composer owner and both chat surfaces, session/onboarding notes, recording presets and relevant tests. Existing dirty edits were preserved. Findings are ranked by user harm, not module size.

### P1: a new attempt destroys previously captured speech

`lib/speech/use-speech-draft.ts:82–100` clears `cachedRecordingRef` and deletes the previous recording before the next microphone start resolves. The hook cleanup also deletes the only retained failed clip at `43–50`. A permission/preparation failure after a failed upload leaves the user with neither clip nor retry path. The existing single-cache design cannot safely support recording another clip.

**Evidence:** synthetic hook reproduction against current source: fail clip A's transcription, start B with a microphone failure, and observe A deleted. No microphone/network used.

**Fix direction:** one immutable owned file per clip; starting capture never deletes earlier work. Acknowledge delivery into its destination draft before removing successful audio. Unmount/sign-out suspend and isolate work rather than silently converting it into discard.

### P1: Android recovery can transcribe the wrong recording

`lib/speech/audio-recording.ts:97–121` scans the common Audio cache when the recorder URI is unreadable and chooses the nearest modification timestamp, with no maximum age, owner or capture ID. Even an unrelated old file is accepted when it is the only candidate. That can insert stale personal speech into the current message.

**Evidence:** synthetic filesystem reproduction returns a file with modification time near the Unix epoch for a new missing recording URI. This demonstrates the selection bug, not its frequency on actual Android devices.

**Fix direction:** establish the exact capture-owned file. If a narrow SDK workaround is still necessary, require capture identity and bounded start/end timestamps; reject ambiguous or unrelated candidates. Never substitute “whatever audio is available.”

### P1: one global status couples capture, transcription and cancellation

`lib/speech/use-speech-draft.ts:13–18, 63–84, 103–129` has one status and one generation counter for all work. The composer disables its mic while transcribing and replaces the editable field with status text (`components/reed/reed-composer.tsx:117–140, 173–208`). Simply enabling that button would invalidate older operations and overwrite the single cached clip.

The current shared draft appends to the latest text (`reed-composer-context.tsx:10–12`), which correctly avoids overwriting a manual edit today. There is no clip ID/order/draft epoch for future concurrency. Both chat send paths clear the draft and reset voice. Removing the UI block without a destination/delivery rule risks late text in the wrong draft or cancellation of words the user expects.

**Evidence:** call-path inspection, existing lifecycle test protects current repeated-stop/late-result behavior. Farzin approved Send waiting for unresolved clips.

**Fix direction:** independent capture state and clip-job state. Keep exactly one microphone, a small bounded transcription worker pool, ordered delivery and explicit failed-clip handling. Do not delete the existing late-result protection without replacing its ownership guarantee.

### P1: upload/provider waits and resets are not bounded operations

`lib/speech/transcription-api.ts` retries three times with 700/1600 ms waits, but has no per-attempt timeout, total deadline or abort ownership. Native uses non-cancellable `uploadAsync`; browser and provider fetch have no abort signal. Hook reset ignores late results but leaves the actual request/retry work running. A request that never settles never reaches the retry loop.

The HTTP error handler maps missing configuration to HTTP 500, which the client treats as retryable even when the explicit code is `configuration`. This can waste all three attempts on a permanent setup error.

**Evidence:** direct transport and classification inspection, not simulated operating-system timeout measurements.

**Fix direction:** a total job deadline plus bounded transport attempts, cancellable tasks, fresh auth per retry, capped exponential backoff with jitter, explicit permanent-vs-transient error codes. Preserve the clip when a deadline expires. Client timeout does not prove the server stopped; local append idempotency is necessary, and duplicate provider billing remains possible without server deduplication.

### P2: capture lifecycle can disagree with reality

`startLocalSpeechRecording` enables recording audio mode before recorder preparation; a preparation error does not restore it. The hook reads only metering from recorder status, not stopped/error/media-service-reset events. It publishes “listening” while permission/start is still pending. No timer/foreground/interruption reconciliation owns the capture.

**Evidence:** synthetic prepare failure shows only `{allowsRecording:true, playsInSilentMode:true}` applied, with no restoration. Missing callbacks and deadline are source-confirmed; locked-screen/call behavior remains unverified.

**Fix direction:** explicit starting, recording and finalizing states; always release the recording audio-mode lease on error/stop; use recorder completion/interruption events. Use native `record({forDuration:630})` as a stop backstop plus elapsed-time warnings and foreground reconciliation, not a JS interval as the sole capture limit. Web suspension cannot promise an exact wall-clock cutoff. [Expo SDK 58 audio API](https://docs.expo.dev/versions/v58.0.0/sdk/audio/).

### P2: optional note formatting can discard a valid transcript

`convex/speech.ts:65–90` awaits another model after transcription for `session_notes`. A thrown formatting request returns an overall failure; the raw successful transcript is neither returned nor retained separately.

**Evidence:** synthetic provider returns a valid raw transcript and the formatter throws; the exported service rejects that transcript.

**Fix direction:** return the raw transcript on formatting failure with a safe degraded-state signal. Keep the raw result separate from edited/cleaned text until delivery is acknowledged. Formatting must preserve exercise names, numbers, units and negation.

### P2: long dictation conflicts with note-field capacity

Session notes truncate the completed transcript to 2,000 characters, while onboarding notes truncate to 4,000. The hook then treats delivery as successful and deletes the audio. Both show a trimming notice, so this is visible truncation, but a ten-minute recording will often exceed those fields. Chat cannot blindly share the same delivery acknowledgment as those bounded fields.

**Evidence:** `workout-session-notes-sheet.tsx:44–55`, `onboarding/steps-notes.tsx:20–25` and speech success cleanup. No artificial data was saved.

**Fix direction:** keep schema limits for now, preserve/copy the full overflow transcript and require an explicit resolution before discarding the clip. Changing persisted note limits is a separate contract decision. Never label truncated content as fully delivered.

### P2: admission controls happen too late

The HTTP action authenticates and allowlists actors, which should stay. It then buffers the full body before checking file size in the service. It lacks an explicit per-user admission/concurrency budget, MIME allowlist and capture/job identity. A raw provider error can reach the client verbatim.

**Fix direction:** enforce real bytes as the body is consumed, validate media type, apply small per-user concurrency/rate limits, preserve safe error codes and map public messages. Do not trust client-declared durations for the only abuse protection, and do not add a new API server.

## Recommended module shape

Keep one Convex backend and the existing Clerk boundary. No queue service, separate Node server, realtime infrastructure or general-purpose “audio platform” is needed for the requested flow.

1. **Capture adapter.** Permission, exact file ownership, metering, native deadline, recorder events and audio-mode restoration. Exactly one capture globally; transient call/background events finalize recoverable audio and explain what happened.
2. **Dictation session.** A small engine owns capture state plus ordered clip jobs and their destination. Public operations remain start, stop, retry, discard and resolve overflow. UI subscribes to semantic state; it does not own request lifetimes.
3. **Local journal.** Each finalized clip has stable `clipId`, `ownerId`, `draftId`, sequence, URI/blob reference, actual MIME/bytes/duration and job status. Persist the destination draft too. A saved file without a durable destination is insufficient for crash recovery. Native files must leave the purgeable cache; web blobs need durable browser storage. Verify persistence/quota before showing “saved on this device.” Do not mix records between Clerk accounts.
4. **Transcription transport.** At most two in-flight jobs initially; this is a proposed bound to measure, not a user-facing setting. Upload can overlap capture. Bounded retries/deadlines, abort support and structured safe telemetry. Keep `OPENAI_API_KEY` server-side.
5. **Draft delivery.** Mark results ready, then append only contiguous resolved clips in sequence order. Persist the insertion receipt keyed by clip ID with the draft update. Retrying a delivered clip cannot append again. A failed first clip holds later results visibly until Retry or explicit Discard. A later error never clears an earlier transcript or user typing. Do not auto-send a recovered transcript on reopen.

Local once-only insertion is not exactly-once provider execution. For an initial recoverable client queue, duplicate provider calls after an ambiguous timeout are an acknowledged cost risk. If measurement shows that matters, add a minimal Convex job/result record keyed by user/clip ID with atomic claim/lease and result reuse; a bare preflight lookup alone is not sufficient deduplication. This does not justify a separate queue system.

Existing dependencies should be checked before choosing storage; use project platform adapters and installed filesystem/browser primitives. A durable pending queue is justified by the explicit “keep recording and recover speech” requirement. Indefinite archival, searchable dictation history and cross-device audio synchronization are not required.

## UI proposal

The 22 October follow-up supersedes the recordings-details panel below. Farzin requested three distinct motion directions with hidden recording complexity and icon-based recovery. The current study is [Three voice-composer takes](../../.scratch/stt-dictation/three-takes-design.md), with its interactive comparison in `.scratch/stt-dictation/three-takes.html`. Farzin chose **Fold** on 22 October. It is integrated in the chat composer (`components/reed/reed-composer.tsx`, `components/reed/voice-fold.tsx`), with retry beside Reed in `presence-row.tsx`. One deviation from the study: while typing during a recording, the left control stays "+" and tapping the compact wave returns to the full waveform; there is no cancel-recording control, so a stray tap cannot destroy a long recording. Notes editors keep their existing `SpeechFeedback` recovery controls. Browser QA (five rounds, `.scratch/stt-dictation/fold-qa/`) confirmed layout, retry/discard, the Today retry mark and smooth morphs into voice and typing modes. On web the Finish morph still jumps once because finishing a clip blocks the JavaScript thread mid-curve; native runs that animation on the UI thread and needs a device check. No successful transcription was observed in the browser: the fake microphone tone always returned `empty_transcript`.

The composer remains 56 px tall in every voice state. On capture, seven continuous strokes that draw the microphone interpolate into seven rounded waveform bars across the field. The rightmost control becomes Done, with a 44 px hit target. A fixed-width elapsed timer stays inside the row. Use the existing palette/Figtree and shared motion/haptic policies; no glass, new visual theme, audible warning while recording, or animated fake percentage.

Typing remains available. The keyboard control switches from the full waveform to an editable field with a compact wave beside it, without stopping capture. Starting a recording from an already-focused field preserves that typing mode. The mic remains available when draft text arms Send, so the user can add another recording. Earlier clip status uses the existing presence area beside Reed. Recording details, Retry and Discard open a separate panel. A waveform means microphone level, not recognition progress. Show no live transcript until that feature exists.

States in the prototype: idle, opening microphone, recording, five-minute nudge, ten-minute warning, automatic stop, transcription, capture while processing, failed saved clip, offline retained clip, restored clip, permission denial, interruption and out-of-order completion. The prototype uses synthetic text and simulated completion controls; it does not capture audio, persist data or call a provider.

Preserve keyboard focus/caret while clips append. Normal edits change the current draft; new transcripts append at its end without replacing what the user typed. A durable draft ID and insertion receipt belong below the UI. At narrow widths/large font sizes, preserve the Done label and hit target before waveform width. Use reduced-motion static levels and announce state transitions, not every second.

## Verification and implementation sequence

First ship correctness within the existing structure: exact-file ownership, preserve failed clips, cleanup in error paths, raw-note fallback, bounded transport and consistent byte admission. Protect those concrete regressions.

Then introduce the small clip-session engine and persistent recovery as one working path, with account/draft identity, upload/capture separation, ordered append and once-only delivery. Add the approved timing behavior and send gate. Only then replace the composer's status-dependent rendering and mic/send multiplexing with the selected design.

Model migration follows a fixture evaluation of `gpt-transcribe`, using consented or synthetic samples rather than real user health notes. Test five- and ten-minute clips, accented and mixed-language speech, noisy gym audio, pauses and exercise names. Judge omitted words, changed numbers/units/negations, latency, timeout rate and cost. Do not equate a successful API response with correct transcription.

Required behavior checks include: B starts while A processes; B finishing before A preserves order; Retry cannot append twice; a failed A does not prevent capturing B; a failed A remains resolvable and blocks Send; app/account/draft changes cannot redirect speech; cold reopen restores pending work without auto-sending; overflow is recoverable; microphone start failure preserves earlier audio; 5:00 warns once, 10:00 warns once and 10:30 finalizes once; interruption/stop races preserve one owned file; restored audio mode does not break sound cues.

Physical iPhone/Android checks still need phone calls/Siri, screen lock, Bluetooth disconnect/reconnect, permission denial, background/resume, force close after finalization, weak/offline network and a full 10:30 recording. A force-killed in-progress recorder is not guaranteed recoverable merely because finalized clips are durable. Browser recovery is subject to storage eviction and container finalization too.

## Evidence collected in this pass

- `.scratch/stt-dictation/audit-reproductions.ts` executes the actual hook/adapters/service with synthetic boundaries. Four reproduction assertions passed. It reads no env file and makes no network call.
- The prior focused lifecycle/parser and HTTP-auth tests are useful existing evidence, but do not cover queueing, durable recovery or physical interruptions. No claim is made that this research changes production behavior.
- `.scratch/stt-dictation/prototype.html` is a self-contained interaction study, with local embedded Figtree. Its built-in assertions exercise append order, overlapping capture/processing, auto-stop without send, and preserving failed clips. Prototype behavior is a proposed contract, not a test of production implementation.
- HTML previews at 320 and 728 CSS pixels reported no console errors. All 28 layout combinations (14 states × two arrangements) passed overflow/Done-target checks at both widths, before and after font loading. Five prototype behavior assertions passed. Collaborative-browser interactions additionally verified starting capture during a pending job, retaining two clip jobs after stop, and preserving typed text when a result arrives. Real-device accessibility, keyboard geometry and microphone behavior remain unverified.
