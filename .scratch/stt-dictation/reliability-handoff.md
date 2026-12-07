# Dictation reliability handoff

Completed implementation and local checks, 22 October 2026. No commit, push, deployment, build, local env-file read, dependency installation or additional agent. Existing unrelated dirty work was preserved. The prototype and research documents were left to the parent.

## Implemented behavior

- Exact `gpt-transcribe` on `/v1/audio/transcriptions`, behind the existing authenticated Convex HTTP endpoint. `REED_STT_MODEL` no longer overrides this choice. OpenAI's key remains server-side. Installed `@langchain/openai/node_modules/openai/src/resources/audio/transcriptions.ts` includes the model, multipart contract and JSON transcript fields. The current official file-transcription guide was fetched: https://developers.openai.com/api/docs/guides/speech-to-text . Default JSON is used, with short topic context, without deprecated model-only settings. No live provider request or account-access test.
- One microphone owner globally, immutable capture identity and exact prepared native URI. Android cache scanning is removed. Preparation and stop failures restore audio mode. Late completion callbacks cannot stop a newer live capture on the same recorder. A native `forDuration: 630` stop backstop accompanies elapsed-time and foreground/interruption reconciliation.
- One 5:00 gentle warning and one 10:00 final warning with the remaining 30 seconds displayed. At 10:30 capture finalizes once, never sends or restarts. Leaving the foreground finalizes readable captured audio. A fresh explicit press is needed for another recording.
- `ensureMicrophonePermissionAsync()` is consumed from the permission agent's module. False means a quiet return to typing, with no duplicate error or permission UI. Returning from Settings never starts capture.
- Account/destination-scoped local draft journal and per-clip jobs. At most two transcription transports across chat and note editors, independently of capture. Typing and another capture can continue while older jobs run. Failure retains a clip for explicit retry/discard; a failed earlier clip holds later results until resolved. Send/Save waits for all unresolved, failed and overflowing clips, plus unfinished storage commits.
- Draft text and insertion receipts commit together. Each clip appends once, in capture order, to the current manually edited text. Account change/sign-out/unmount suspends and aborts transports rather than discarding finalized clips. Reopening restores the matching draft and pending jobs, with a review notice. A stale account's callback cannot update the active editor.
- Native finalized audio copies into document storage, with an AsyncStorage journal. Browser blobs and journals use IndexedDB; transaction completion, not request success, acknowledges persistence. Original source audio cleanup waits until the durable URI/destination journal commits. An interrupted finalization can retry its exact clip-owned file/blob. Successful audio cleanup follows durable text/receipt insertion; failed clips have no silent expiration. The unresolved backlog is capped at 12 clips.
- Session/onboarding schema limits remain 2000/4000 characters. Overflow retains the entire raw and formatted transcript rather than acknowledging a truncated insertion. Existing editors offer full raw-transcript copy and explicit discard. A formatter shortening the raw transcript below the limit cannot bypass overflow. The session notes journal clears only after an explicit successful Save acknowledgement, not a swallowed save error.
- Session-note polish errors, empty results and timeouts return the raw successful transcript with `formatting: fallback`. Raw and formatted results remain separate until delivery acknowledgement.
- A job has a 240s deadline including waiting for a shared transport slot. Each transport attempt has 110s, up to three attempts, fresh Clerk `convex` template tokens and jittered backoff. Native uses cancellable upload tasks; abort reaches the actual transport. Server ingress has 20s, STT 75s, and optional formatting 8s. Explicit permanent codes override retryable HTTP statuses.
- Shared 12 MiB audio cap, actual streamed bytes checked before multipart parsing, MIME allowlist, safe public error messages, and no provider error bodies logged or forwarded. One small atomic Convex admission table enforces two requests per user and 12 attempts per ten minutes; abandoned leases expire after two minutes. No queue service or new dependency.

## Exact ownership and integration paths

Speech implementation:

- `lib/speech/audio-recording.ts`
- `lib/speech/use-speech-draft.ts`
- `lib/speech/transcription-api.ts`
- `lib/speech/transcription-response.ts`
- New `lib/speech/abort.ts`, `dictation-session.ts`, `journal-storage.ts`, `limits.ts`, `speech-feedback.tsx`, `transcription-slots.ts`
- `convex/speech.ts`, `convex/speechHttp.ts`, `convex/speechHttp.test.ts`, new `convex/speech.test.ts`
- `convex/schema.ts`: only the `speechAdmission` table addition belongs to dictation. All other schema changes were already dirty and belong to other work. The table and internal admission/release mutations must deploy together.

Minimal existing-editor integration:

- `components/reed/reed-composer-context.tsx`: journal-backed draft authority; existing shared store and separate meter context retained; store recreates per Clerk account.
- `components/reed/reed-composer.tsx`: input remains editable during capture/transcription, mic can capture while jobs wait, semantic status/retry/discard feedback. The existing composer layout is retained; no prototype recorder UI or aesthetic replacement. Send stays visually stable during a draft storage write and is guarded while blocked.
- `components/reed/reed.types.ts`: semantic speech fields/statuses.
- `components/reed/reed-surface.tsx`, `components/reed/session/reed-session-sheet.tsx`: semantic forwarding, recovery operations and synchronous Send guards.
- `components/workout/workout-session-notes-sheet.tsx`: session-specific destination, full overflow recovery, successful-Save acknowledgement, scrollable fixed-height content so recovery controls remain reachable.
- `components/onboarding/steps-notes.tsx`: distinct onboarding/profile destinations, full overflow recovery, pending state includes failed/overflow clips, editability waits for journal hydration.
- `components/workout/workout-surface.tsx`, `components/workout/workout-history-screen.tsx`: only the notes `sessionId` prop and boolean Save acknowledgement plumbing. Other pre-existing changes were preserved.

Permission/startup/native config files were not edited by dictation. Parent owns the final visual design. `SpeechFeedback` is functional recovery/status plumbing that the parent can restyle; keep per-clip retry/discard, full overflow access, timing warnings and Send guards.

Tests:

- New `tests/speech-capture.test.ts`, `speech-hook.test.ts`, `speech-notes.test.ts`, `speech-session.test.ts`, `speech-slots.test.ts`, `speech-storage.test.ts`, `speech-transport.test.ts`.
- `tests/frontend-lifecycle.test.ts`: speech late-result regression now uses explicit discard, since reset cannot silently delete unresolved speech; composer mock includes account/draft semantics. Permission agent separately added its AppState mock; preserved.

## Validation

All final checks passed:

- 65 client tests across the seven speech suites plus existing frontend lifecycle/boundaries, composer draft, app-permission and permission-integration suites.
- 14 Convex speech/service/HTTP/admission tests, including concurrent lease claims, request window limits, streamed excess bytes, provider deadline, raw polish fallback and safe errors.
- `npx tsc --noEmit --pretty false`.
- `npx tsc --noEmit --pretty false -p convex/tsconfig.json`, using existing generated bindings; no codegen/upload/deployment.
- ESLint on every changed speech/backend/test/editor path with `--no-ignore --max-warnings 0`, including the normally excluded onboarding file.
- Focused `git diff --check` passed.

Regression evidence includes two jobs overlapping capture, current-text ordered append, retry/discard without duplication, failed capture preserving older clips, account/destination isolation, actual native upload cancellation, auth/provider/slot deadlines, storage quota/copy/journal failure, source cleanup ordering, complete overflow at both field limits, successful Save acknowledgement, warnings once each, finalization once despite duplicate callbacks, late recorder callback rejection, and quiet handled permission cancellation. These are synthetic/mocked platform and provider tests, not microphone or device measurements.

## Limits and next verification

No implementation work remains within the authorized scope. Before live QA, the owner must deploy the backend schema/functions together. No native compilation, physical microphone/device QA, browser layout/IndexedDB quota QA or live provider accuracy/access test was performed. Browser suspension cannot guarantee exact wall-clock cutoff; native duration/size backstops are configured but need real iPhone/Android checks. Verify interruption, permission cancellation/Settings, background/resume, ten-minute capture, standalone cold recovery and storage behavior on the intended binaries.

Force-killed in-progress recording has no recovery guarantee. Finalized recovery depends on successful device storage commits and browser storage retention; failures are surfaced and audio is retained where readable. The local journal is not a cross-device or multi-tab collaboration system. Provider execution is not deduplicated after ambiguous transport failures, so duplicate provider billing remains possible; local draft insertion is idempotent. Native file cleanup is best effort. Session-note polish accuracy and gpt-transcribe accuracy/access remain unevaluated against real gym audio.
