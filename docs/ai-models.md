# Coach models

Reed has one engine in `reed-engine/`, hosted by `convex/reedEngine.ts`. By default it runs the thinker (GPT-6.1 Terra) and its tools first, then a voice (Gemini 4 Neon) writes the final reply; setting `REED_ENGINE_MODE=single` runs the voice model directly with tools (benchmarked on 2026-12-07 in `evals/baselines/2026-12-07-m1-single-agent.md` — single-agent Gemini 4 Neon cost +44% more per turn on multi-tool lookups and reasoned less accurately than Terra, so split remains the default). `reed-engine/models/provider.ts` builds the LangChain model from a name: `vendor/model` goes through OpenRouter, a bare `gpt-*` name straight to OpenAI. See [the engine README](../reed-engine/README.md).

## Which model does what

Set in `reed-engine/models/roles.ts`. Every model goes through **OpenRouter** (switched on 2026-12-07, after the OpenAI key ran out of credits and the Google key turned out invalid).

| Role | Model | Reasoning | Backup |
| --- | --- | --- | --- |
| Voice (final reply) | `google/gemini-4-neon` | low | GLM 5.3 Flash |
| Thinker, analyst, researcher | `openai/gpt-6.1-terra` | medium | GLM 5.3 Flash |
| Memory, journal/summary | `openai/gpt-6.1-terra` | low | GLM 5.3 Flash |
| Vision (photos) | `openai/gpt-6.1-terra` | low | `google/gemini-3.1-flash-lite` (the backup must read images) |
| Web search, note polish, profile insight | `openai/gpt-6.1-terra` | low | none |

Gemini 4 Neon is the voice because it is the most natural model to talk to. It uses em dashes unless told not to: the voice prompt forbids them and `cleanReply` replaces any that slip through. Neither Gemini 4 nor GPT-5+ takes a `temperature`, so the provider drops it for them. Web search uses OpenRouter's `web` plugin.

To try another model for one role, set its environment variable on the deployment (`REED_VOICE_MODEL`, `REED_VOICE_REASONING_EFFORT`, and so on; the full list is in the engine README). Leave them unset to use the defaults. Changes apply on the next turn.

Keys: `OPENROUTER_API_KEY` for every model. `OPENAI_API_KEY` is not required anywhere: the default roles all go through OpenRouter, and dictation no longer uses a cloud model. The provider still sends a bare `gpt-*` name straight to OpenAI, so only an explicit override of that kind would need the key. Production is not configured.

## Dictation

Dictation never leaves the phone. iOS transcribes the saved clip with Apple `SpeechAnalyzer` (iOS 26+ on supported hardware and languages); Android uses its on-device `SpeechRecognizer` (Android 13+ with an on-device recognition service). Both run in the local Expo module `modules/reed-speech`. Web offers no dictation: it shows no microphone and never asks for microphone access. There is no server transcription endpoint and no fallback: if the phone cannot transcribe, the clip stays on the device for retry or discard. Removed 2026-12-07 together with the `/speech/transcribe` endpoint and its `gpt-transcribe` call.

## Recovery

`reed-engine/models/resilience.ts` owns retries: by default, two additional primary attempts followed by one backup, with jittered backoff. SDK retries are disabled. Calls have a 90-second limit and are bounded by the whole turn's deadline.

HTTP errors, timeouts, empty replies and exhausted token budgets count as failed attempts. Every attempt uses the same prompt. The backup's reasoning and routing come from its own settings. The engine chooses presentation through thinker tools; the voice returns plain text.

Retry/backup recovery updates the existing pending message's `replyRecovery`. The authenticated subscription pushes these updates to home and workout conversations. The mascot uses authored recovery status copy, not extra chat rows. Completion, final failure and manual retry clear recovery state.

When generation fails, the existing chat error and Retry action appear on the same assistant row. Manual Retry starts a fresh turn. Effects commit with the primary message transaction, guarded by attempt number, so late or repeated completions cannot repeat a plan or session proposal.

## The GLM backup through OpenRouter

The adapter uses `POST https://openrouter.ai/api/v1/chat/completions` with bearer authentication and explicitly disables OpenAI Responses API selection. OpenRouter-specific fields travel in LangChain `modelKwargs`.

GLM 5.3 Flash requires reasoning; it is sent as `reasoning: { effort: "low", enabled: true, exclude: true }` with an 8,192-token completion budget shared by reasoning and visible output. Reasoning is billed even when hidden.

Routing uses an explicit provider allowlist (CoreWeave, Fireworks US), sorts by throughput, prefers at least 60 tps, requires support for request parameters, and permits failover within the allowlist. The price ceiling is a hard constraint: $0.25 input / $0.80 output per million tokens. The 60 tps preference is soft. See the [provider routing contract](https://openrouter.ai/docs/guides/routing/provider-selection).

## History

- Until 2026-11-14 the voice ran on OpenRouter models chosen in a `globalSettings` record (DeepSeek V4.1 Flash primary, GLM backup), with a temporary in-chat reply comparison across DeepSeek, GLM and MiniMax. Both were removed: the table, the comparison fields on `reedMessages`, the UI toggle and the DeepSeek and MiniMax presets. Dev data held no comparison rows at removal.
