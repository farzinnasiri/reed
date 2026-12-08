# Reed engine

The coach behind Reed, as a TypeScript package with no dependency on Convex, React or the app.
Convex hosts it today; scripts, test agents and later an MCP server can host it the same way.

Who Reed is lives in [`SOUL.md`](../SOUL.md). Every prompt in the engine starts with it.
His coaching procedures live in [`reed-skills/`](../reed-skills), and the training framework behind both in [`docs/research/training-as-adaptation-engineering.md`](../docs/research/training-as-adaptation-engineering.md).
Edit the character or a skill, then run `pnpm run engine:assets` (Convex can't read markdown at runtime,
so the file is bundled into `assets.generated.ts`; a test fails when it's stale).

## How a reply is made

```
person's message
   │
   ▼
thinker (LangChain agent, GPT, medium reasoning)
   - reads the moment: time, app state, memory, conversation
   - uses tools: training data, calculate, memory, proposals, UI, background jobs
   - opens skills (reed-skills/*/SKILL.md) with read_skill when one fits
   - can hand focused work to specialists through Deep Agents' `task` tool:
     analyst (data), researcher (web). No generic helper agent, no filesystem, no shell.
   - records what it wants to change (notes, a plan, a job) instead of changing it
   - ends with a plain-text brief
   │
   ▼
voice (the admin-configured speaking model, OpenRouter)
   - writes Reed's message from the brief, in character
   │
   ▼
one mutation saves the message (text, card, generated interface, replies, reaction)
together with everything the turn recorded: notes, a plan or swap, a bodyweight, activities, a job
```

A turn that fails, times out or is replaced by a retry changes nothing: the effects ride on the
message. Each reply carries an attempt number; a result from an older attempt is discarded.

Two models on purpose (default `REED_ENGINE_MODE=split`): the one that reasons best across multi-step tool calls (GPT-6.1 Terra) is cheaper and sharper than running Gemini 4 Neon through multi-turn tool loops, while Gemini 4 Neon sounds most like Reed. `REED_ENGINE_MODE=single` runs the voice model directly with tools for benchmarking.

## Layout

| Path | What it is |
|:--|:--|
| `core/` | Plain types and the **ports** the engine talks through (training data, memory, actions). |
| `models/` | Model creation per provider, the role → model map, and resilience (retries with exponential backoff and jitter, then a backup model, before the person sees an error). |
| `tracing/` | PostHog LLM tracing. One tracer per unit of work; every model and tool call lands under one trace. |
| `tools/` | What the thinker can do. Data tools are read-only and bounded. Memory, proposal, bodyweight, activity, probe and job tools only record into the turn (`TurnRecord`); proposals are checked by the host first and still need the person's tap. |
| `analysis/` | Deterministic analyses (weekly load, session times, set-order intensity, consistency). Numbers are computed in code, never estimated by a model. |
| `ui/` | Generated UI. The model writes OpenUI Lang; `catalog.ts` parses and validates it into the `ReedUi` tree in `types.ts`, which the app renders with its own components. |
| `prompts/` | Thin prompts per part (thinker, voice) and the rendered context. Behaviour should come from the character, not from rules added here. |
| `agents/` | The thinker loop, the voice, and the subagents. |
| `turns/` | One entry point per surface: `runCoachTurn` (chat, workout, intake), `runBackgroundJob`, `runOutreachTurn` (after a workout, check-ins), and memory work (`reflect`, `summarizeConversation`, `describeImage`). |
| `speaking-gate.ts` | Whether Reed may speak first: the deterministic gate (workout, quiet hours, standby, cooldown, weekly allowance, recent chat, value) and the attention budget that shrinks when he is ignored. Pure; Convex stores it (`convex/speakingGate.ts`). |


## Surfaces share a core, not everything

Chat, workout, intake, post-workout review, check-ins and background jobs all use the same
character, memory, data tools and models. They differ in situation, budget and which tools they
get: the workout surface has a tight budget, swaps and no specialists; outreach turns get a
`decide` tool and no proposals; background jobs get research but can't start more jobs.

**Intake** is the person handing Reed something to take in rather than a message to answer:
notes another assistant kept about them (Settings → What Reed knows has a prompt to copy into
ChatGPT or Claude), a photo of a scale, an old programme. It isn't a separate parser. The paste
becomes a message in the chat (`reed.shareWithReed`, source `shared`), goes through the same
turn as everything else, and Reed decides what to keep with the same `remember` tool he uses in
chat. Photos sent in the chat work the same way, through the vision step. Only the situation he
is told about, and the time he has, differ.

## Memory

- **Beliefs** (`beliefs`, `convex/beliefs.ts`): one per key, written with `remember`/`forget` during
  turns and by reflection. The engine still calls them notes, with kinds fact, preference,
  coaching_style, observation, commitment, health. Each says where it came from and how sure Reed
  is. The person sees them in Settings and can correct or remove any of them. Who wrote a belief
  decides who may change it:
  - the person's own edit always wins, and a belief they removed stays removed until they bring it up;
  - Reed in conversation may change anything, except that an inference never replaces their words;
  - reflection between conversations only touches its own inferences, and never revives a belief.
- **Person model** (`personModels`, `convex/personModels.ts`): Reed's working picture of the person,
  rewritten by background reflection until the person edits it, plus their own words (values, how to
  talk to them, constraints, levers). One row per profile, created by the first write.
- **Journeys** (`journeys`, `convex/journeys.ts`): the longer threads running through someone's
  movement life, shown as the Map. Reflection proposes focus shifts; the person confirms.
- **Journal** (`reedJournalEntries`): one entry per day they talked, in Reed's words, written 45 minutes
  after a day's last message (`convex/reedMemory.ts`). The last 14 days are in every prompt; older days
  and past notes are found with the `recall` tool.
- **Belief states**: active (carried every turn), past (was true, kept as history, found with `recall`),
  retired (wrong or removed). Short-lived beliefs carry an `until` day and become past on their own.
  Reflection cleans up: merges near-duplicates, moves stale patterns to past.
- **Forgetting**: removing a belief in Settings also rewrites Reed's picture and the journal days that
  mention it (`forgetEverywhere`).
- **Coaching agreement** (`coachingAgreements`): how the person asked to be coached (push, language,
  depth, warmth, check-ins, their own words), from Settings. Each step is written into the prompt as an
  instruction (`prompts/agreement.ts`); depth also scales chat length and check-ins sets how often
  Reed reviews whether to reach out. Swearing and Relentless need recorded consent.

## Prompt layout and caching

Most stable first, so the cached prefix is as long as possible: the soul and role instructions
(the same for everyone), the skills index, then the person (agreement, picture, notes, journeys,
journal), then the conversation, and the moment (time, gap, momentum, app state, photos) last,
inside the final message. History carries a day heading and a time on every message.

## Photos

The vision step returns a typed reading (kind, exact text and numbers, description, sensitive).
Earlier photos stay in history as one line; body and injury photos only as "sent a progress photo".
`look_again` asks the vision model a specific question about one of their photos.

## Limits

Every run has one deadline that covers images, thinking, specialists, web search, retries and
the voice (`convex/reedEngineBudget.ts`): 4 minutes for chat, 100 seconds in a workout, 8 for
intake, 8.5 for a background job, all under Convex's 10-minute action limit. The thinker also has
call limits (chat: 14 model calls, 30 tool calls), and each specialist has its own (10 and 24).

When thinking runs out of time, half-made cards and proposals are dropped, notes are kept, and
outside a workout the question becomes a background job, so "I'll come back to you" is true.
If a run dies anyway (a deploy, a crash), the expiry scheduled with it fails the reply or job
and tells the person, so nothing stays stuck.

## Running it without the app

```sh
pnpm exec convex run --env-file .env.dev reedEngineDev:converse \
  '{"email":"someone@example.com","message":"How did my week go?"}'
```

The exchange is saved in that person's chat as if they'd typed it. Add `"shared": true` to send
it as intake. The result includes the thinker's brief, tool calls and recorded effects.

`tests/reed-engine-turn.test.ts` runs whole turns offline with scripted models.

## Tracing

PostHog gets timings, models, token counts and errors. Prompts and outputs hold health notes and
private messages, so they are only sent when `REED_TRACE_CONTENT=1` (use it on dev).

## Models

Every model goes through OpenRouter. The voice is Gemini 4 Neon (`google/gemini-4-neon`, low
reasoning); every other role is GPT-6.1 Terra (`openai/gpt-6.1-terra`): medium for the thinker,
analyst and researcher, low for memory, summaries and vision. GLM 5.3 Flash is the one backup,
except for vision, which falls back to Gemini Flash-Lite because it needs image input.
Defaults live in `models/roles.ts`. Override a role on the Convex deployment only when needed:
models with `REED_VOICE_MODEL`, `REED_THINKER_MODEL`, `REED_ANALYST_MODEL`, `REED_RESEARCH_MODEL`,
`REED_WEB_SEARCH_MODEL`, `REED_COACHING_MEMORY_MODEL`, `REED_SUMMARY_MODEL`, `REED_IMAGE_ANALYSIS_MODEL`,
`REED_IMAGE_ANALYSIS_BACKUP_MODEL` and `REED_BACKUP_MODEL`; effort with `REED_VOICE_`, `REED_THINKER_`,
`REED_ANALYST_`, `REED_RESEARCH_`, `REED_MEMORY_`, `REED_SUMMARY_` or `REED_IMAGE_ANALYSIS_REASONING_EFFORT`.
Note polish and profile insight use Terra at low effort (`REED_NOTE_POLISH_MODEL`, `REED_PROFILE_INSIGHT_MODEL`).
