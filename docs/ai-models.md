# Coach models

Reed has one engine in `reed-engine/`, hosted by `convex/reedEngine.ts`. It runs the thinker/tools first, then a voice writes the final reply. `reed-engine/models/provider.ts` builds the LangChain model from a name: `gpt-*` goes to OpenAI (Responses API), `vendor/model` to OpenRouter, `gemini-*` to Google, `grok-*` to xAI. See [the engine README](../reed-engine/README.md).

## Which model does what

Every role uses **GPT-6.1 Terra** (`gpt-6.1-terra`), set in `reed-engine/models/roles.ts`. Switched on 2026-11-14.

| Role | Reasoning effort | Backup |
| --- | --- | --- |
| Voice (final reply) | medium | GLM 5.3 Flash |
| Thinker, analyst, researcher | medium | GLM 5.3 Flash |
| Memory, journal/summary | low | GLM 5.3 Flash |
| Vision (photos) | low | Gemini 3.1 Flash-Lite, because the backup needs image input |
| Web search, note polish, profile insight | default (search) / low | none |

Terra accepts `none`, `low`, `medium`, `high`, `xhigh` and `max` ([model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra.md)). The engine sends `max` as `high`. GPT-5 and later models reject `temperature`, so the provider drops it for them.

To try another model for one role, set its environment variable on the deployment (`REED_VOICE_MODEL`, `REED_VOICE_REASONING_EFFORT`, and so on; the full list is in the engine README). Leave them unset to use the defaults; `make convex-env-push` no longer uploads model choices. Changes apply on the next turn.

Keys: `OPENAI_API_KEY` for Terra and web search, `OPENROUTER_API_KEY` for the GLM backup, `GOOGLE_API_KEY` or `GEMINI_API_KEY` for the vision backup. The development deployment has all three. Production is not configured.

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
