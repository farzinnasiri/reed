# Coach models

Reed has one engine in `reed-engine/`, hosted by `convex/reedEngine.ts`. By default it runs the thinker (GPT-6.1 Terra) and its tools first, then a voice (Gemini 4 Hydrogen, or Gemini 4 Neon when the reply runs as Thinking) writes the final reply; setting `REED_ENGINE_MODE=single` runs the voice model directly with tools (benchmarked on 2026-12-07 in `evals/baselines/2026-12-07-m1-single-agent.md` — single-agent Gemini 4 Neon cost +44% more per turn on multi-tool lookups and reasoned less accurately than Terra, so split remains the default). `reed-engine/models/provider.ts` builds the LangChain model from a name: `vendor/model` goes through OpenRouter, a bare `gpt-*` name straight to OpenAI. See [the engine README](../reed-engine/README.md).

## Which model does what

Set in `reed-engine/models/roles.ts`. Every model goes through **OpenRouter** (switched on 2026-12-07, after the OpenAI key ran out of credits and the Google key turned out invalid).

| Role (env prefix) | Model | Reasoning | Backup |
| --- | --- | --- | --- |
| Voice, final reply, Fast (`VOICE`) | `google/gemini-4-hydrogen` | low | `google/gemini-4-neon` (low) |
| Voice, final reply, Thinking (`REED_VOICE_THINKING_MODEL`) | `google/gemini-4-neon` | low | the Fast voice |
| Thinker, analyst, researcher (`THINKER`, `ANALYST`, `RESEARCH`) | `openai/gpt-6.1-terra` | thinker low, specialists medium; all high in Thinking, background jobs and when Reed speaks first | GLM 5.3 Flash |
| Memory reflection (`MEMORY`) | `openai/gpt-6.1-terra` | low | GLM 5.3 Flash |
| Journal summary (`SUMMARY`), profile page text (`PROFILE_INSIGHT`) | `deepseek/deepseek-v4.1-flash-1017` | low | GLM 5.3 Flash |
| Holding line (`HOLDING`) | `deepseek/deepseek-v4.1-flash-1017` | none, latency-sorted hosts | none: a late holding line is not sent |
| Vision, photos (`IMAGE_ANALYSIS`) | `openai/gpt-6.1-terra` | low | `google/gemini-3.1-flash-lite` (the backup must read images) |
| Web search | `openai/gpt-6.1-terra` (`REED_WEB_SEARCH_MODEL`) | low | none |

Gemini 4 Hydrogen is the voice since 2026-12-10. It takes the same parameters as Neon (reasoning effort, tools) at half the price ($1.50 / $7.50 per million tokens against Neon's $3 / $15), and the voice is the one call on every reply that writes what the person reads, so most of its cost is paid on routine turns where Neon's extra depth isn't used. Hydrogen has not yet been compared with Neon in evals (no key at the switch); see Candidates to A/B. Neon stays in two places: as Hydrogen's backup (instead of GLM, so a failed voice call is still answered by a Gemini voice) and as the voice of Thinking replies. Neither Gemini 4 model may use em dashes: the voice prompt forbids them and `cleanReply` replaces any that slip through. Neither Gemini 4 nor GPT-5+ takes a `temperature`, so the provider drops it for them. Web search uses OpenRouter's `web` plugin.

Both voices are Google models, so a Google outage takes out the voice and its backup together; set `REED_VOICE_MODEL` or `REED_VOICE_THINKING_MODEL` to another vendor's model if that happens.

## Fast and Thinking

The person chooses Fast (the default) or Thinking with the composer's switch; the mode goes with `reed.sendMessage` and is kept on the reply (`docs/state-machines.md` §4). Fast is the table above. Thinking (`thinkingModelRoles` in `roles.ts`) runs the thinker, analyst and researcher on the same models at **high** effort, with more rounds and a longer deadline (chat 420 s instead of 240 s; the engine README has every limit), and writes with **Neon at low** effort, backed up by Hydrogen. Neon stays at low because the voice writes from the thinker's brief; the extra thought goes into the thinker. Try `medium` with an eval before changing it.

A Fast turn can escalate on its own. The thinker has a `think_harder` tool to call only after looking, when it still cannot make a call that matters (conflicting evidence, a plan over weeks, a problem earlier advice did not fix). Until 2026-12-10 it was told to call it first for any pain, plan or stall, and live it escalated nearly every coaching question (37 to 82 s a reply). Calling it moves the rest of that turn to the Thinking configuration, Neon voice included, and the stage line says "Thinking it through". Its schema is one short field (about 136 tokens of the thinker's 3.6k tokens of core tool schemas, `pnpm run evals:audit`). Whether it fires too often or too rarely is an eval question: the report counts escalated turns.

To try another model for one role, set its environment variables on the deployment: `REED_<PREFIX>_MODEL`, `_REASONING_EFFORT` (`none | minimal | low | medium | high | max`), `_PROVIDER_ORDER`, `_PROVIDER_ONLY` and `_PROVIDER_SORT` (the engine README has the details). Leave them unset to use the defaults. Changes apply on the next turn. A model that rejects an effort (`minimal`, `none`) fails that attempt, and the resilience layer retries and falls back as for any error, so try new efforts in evals first.

Background writing nobody waits on moved to DeepSeek V4.1 Flash on 2026-12-08; memory reflection stays on Terra until an eval shows Flash keeps its structured output right.

## Caching and latency

Every coach call carries an opaque per-person OpenRouter `session_id`, so a person's calls stay on the host holding their cached prefix, and the history window is anchored so the prompt's beginning repeats across turns (engine README, "Prompt layout and caching"). The thinker caches well: its tool list is the same from round to round and, with sticky kits, from turn to turn (see Tool kits below). The voice request is short (2.7k to 3.5k tokens) and showed no cache hits in the 2026-12-08 measurements; Gemini caches nothing below its minimum prefix, so expect hits only once anchored history makes the stable part long enough. `REED_VOICE_CACHE=explicit` adds a `cache_control` breakpoint at the end of the voice's stable prefix; whether it pays for its cache writes is an eval question (`cached` and cost per role in `report.md`).

### Tool kits

Since 2026-12-10 the thinker's first call carries a core of tools plus only the kits the moment calls for, chosen in code; `load_tools` loads the rest mid-turn (engine README, "Tool kits"). Measured with `pnpm run evals:audit` (o200k tokens of the JSON LangChain sends, which overstates each tool's fixed overhead a little; billed numbers come from a live run's `report.md`):

| First thinker call, typical message | Before (every tool) | After | Tools |
|:--|--:|--:|:--|
| Chat, John, "How did my week go?" | 8,892 total, 4,996 in tools | 7,479 total, 3,583 in tools | 28 → 22 (core) |
| Chat, Alex, same message | 9,622 total, 4,996 in tools | 8,209 total, 3,583 in tools | 28 → 22 |
| Chat, "Help me plan my week" (planning kit) | 4,996 in tools | 3,949 | 24 |
| Workout, "Shoulder feels off. Keep going?" | 4,058 in tools | 3,607 | 25 → 23 (core and workout kit) |
| Intake, "Here are my notes" | 4,226 in tools | 4,008 | 25 → 25 (cards always; background on request) |

About 190 tokens of the saving is shorter descriptions; the rest is kits staying out of calls that don't need them. Kits: planning 366, commitment 383, cards 482, background 165, workout 275; `load_tools` itself is 174. The same saving repeats on every later round of the turn, so a five-round chat turn sends about 7k fewer input tokens.

When a model round is added: only when the thinker needs a kit the routing didn't load and doesn't load it in the same step as its lookups. A plan or commitment asked for in words, or offered in Reed's last message, starts loaded; a kit used in the last three turns stays loaded; a skill read loads its kit for the next call; a hidden kit tool called anyway runs. The remaining case is a plan or card Reed decides on with no cue in sight, where `load_tools` usually rides along with a lookup. Each live report counts turns that loaded a kit mid-turn ("Tool kits" line); watch that number and the `kits_loaded` field of `reed_engine_turn` before widening a cue.

Caching: the order is the core, then loaded kits in a fixed order, and it doesn't change between rounds except through `load_tools` (or a hidden tool being called). That one call misses the cache after the core (after the system prompt too, if the provider renders tools before it); the rounds after hit again. A cue-loaded kit that isn't used changes the list for that turn only.

The chat's latency budget is in the engine README: a stage line within 2 s, a first message from Reed (the reply or a holding line) within about 10 s.

### Candidates to A/B

Run `pnpm run evals -- --label <name>` with one change at a time, then `pnpm run evals:diff`:

- **Hydrogen vs Neon as the Fast voice** (not run yet: no key on 2026-12-10). With `OPENROUTER_API_KEY` exported:
  1. `pnpm run evals -- --label voice-hydrogen` (the default: Hydrogen).
  2. `REED_VOICE_MODEL=google/gemini-4-neon REED_VOICE_THINKING_MODEL=google/gemini-4-hydrogen pnpm run evals -- --label voice-neon` (swaps the two voices, so the backup stays the other Gemini).
  3. `pnpm run evals:diff voice-neon voice-hydrogen`, run directory names as printed. Compare judge tone and grounding, the `no_em_dash` and word-budget checks, the voice phase latency, and voice cost per turn. Read a few transcripts side by side; the judge does not hear voice well. Keep Hydrogen unless tone or grounding drops.
- **Thinking against Fast:** `pnpm run evals -- --mode thinking --label thinking` against the Fast run above. Expect higher cost and latency (the `latency_ok` check's 60 s ceiling will flag some Thinking turns; read that as latency, not a defect); look for better grounding and usefulness on the planning and care cases (`john-b*`, `john-c*`, `alex-03`).
- **Escalation rate:** the Fast run's report line "N of M turns escalated to thinking" and the `mode` column. Escalating on greetings or simple lookups (`alex-02`, `john-a*`) means the tool description or prompt line is too loose; never escalating on the knee and plateau cases means it is too tight.

- Voice at minimal reasoning: `REED_VOICE_REASONING_EFFORT=minimal` (then `none`). Watch tone and grounding in the judge, and the voice phase.
- Thinker on DeepSeek V4.1 Flash on fast hosts: `REED_THINKER_MODEL=deepseek/deepseek-v4.1-flash-1017`, `REED_THINKER_REASONING_EFFORT=medium` (then `low`), `REED_THINKER_PROVIDER_SORT=throughput` (or a pinned `REED_THINKER_PROVIDER_ORDER` of the fastest hosts OpenRouter lists for it). Analyst and researcher follow it. Watch grounding, tool use and the thinking phase.
- Voice explicit caching: `REED_VOICE_CACHE=explicit`. Watch voice `cached` and cost.

Keys: `OPENROUTER_API_KEY` for every model. `OPENAI_API_KEY` is not required anywhere: the default roles all go through OpenRouter, and dictation no longer uses a cloud model. The provider still sends a bare `gpt-*` name straight to OpenAI, so only an explicit override of that kind would need the key. Production is not configured.

## Dictation

Dictation never leaves the phone. iOS transcribes the saved clip with Apple `SpeechAnalyzer` (iOS 26+ on supported hardware and languages); Android uses its on-device `SpeechRecognizer` (Android 13+ with an on-device recognition service). Both run in the local Expo module `modules/reed-speech`. Web offers no dictation: it shows no microphone and never asks for microphone access. There is no server transcription endpoint and no fallback: if the phone cannot transcribe, the clip stays on the device for retry or discard. Removed 2026-12-07 together with the `/speech/transcribe` endpoint and its `gpt-transcribe` call.

## Recovery

`reed-engine/models/resilience.ts` owns retries: by default, two additional primary attempts followed by one backup, with jittered backoff. SDK retries are disabled. Calls have a 90-second limit and are bounded by the whole turn's deadline.

HTTP errors, timeouts, empty replies and exhausted token budgets count as failed attempts. Every attempt uses the same prompt. The backup's reasoning and routing come from its own settings. The engine chooses presentation through thinker tools; the voice returns plain text.

Retry/backup recovery updates the existing pending message's `replyRecovery`. The authenticated subscription pushes these updates to home and workout conversations. The mascot uses authored recovery status copy, not extra chat rows. Completion, final failure and manual retry clear recovery state. (The holding line is different: a real message, written by its own model, sent once when a reply runs long.)

When generation fails, the existing chat error and Retry action appear on the same assistant row. Manual Retry starts a fresh turn. Effects commit with the primary message transaction, guarded by attempt number, so late or repeated completions cannot repeat a plan or session proposal.

## The GLM backup through OpenRouter

The adapter uses `POST https://openrouter.ai/api/v1/chat/completions` with bearer authentication and explicitly disables OpenAI Responses API selection. OpenRouter-specific fields travel in LangChain `modelKwargs`.

GLM 5.3 Flash requires reasoning; it is sent as `reasoning: { effort: "low", enabled: true, exclude: true }` with an 8,192-token completion budget shared by reasoning and visible output. Reasoning is billed even when hidden.

Routing uses an explicit provider allowlist (CoreWeave, Fireworks US), sorts by throughput, prefers at least 60 tps, requires support for request parameters, and permits failover within the allowlist. The price ceiling is a hard constraint: $0.25 input / $0.80 output per million tokens. The 60 tps preference is soft. See the [provider routing contract](https://openrouter.ai/docs/guides/routing/provider-selection).

## History

- Until 2026-12-10 the voice was Gemini 4 Neon at low thinking with GLM as its backup, and every reply ran the same way. Hydrogen became the voice, Neon its backup and the Thinking voice, and the Fast/Thinking switch and `think_harder` escalation were added.

- Until 2026-11-14 the voice ran on OpenRouter models chosen in a `globalSettings` record (DeepSeek V4.1 Flash primary, GLM backup), with a temporary in-chat reply comparison across DeepSeek, GLM and MiniMax. Both were removed: the table, the comparison fields on `reedMessages`, the UI toggle and the DeepSeek and MiniMax presets. Dev data held no comparison rows at removal.
