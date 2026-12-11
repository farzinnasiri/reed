# Reed engine

The coach behind Reed, as a TypeScript package with no dependency on Convex, React or the app.
Convex hosts it today; scripts, test agents and later an MCP server can host it the same way.

Who Reed is lives in [`SOUL.md`](../SOUL.md). Every prompt in the engine starts with it.
His coaching procedures live in [`reed-skills/`](../reed-skills), and the training framework behind both in [`docs/research/training-as-adaptation-engineering.md`](../docs/research/training-as-adaptation-engineering.md).
Edit the character or a skill, then run `pnpm run engine:assets` (Convex can't read markdown at runtime,
so the file is bundled into `assets.generated.ts`; a test fails when it's stale).

## How a reply is made

```
person's message(s): everything sent in a 1.5 s burst, answered as one
   │
   ▼
thinker (LangChain agent, GPT, low reasoning; high in Thinking)
   - reads the moment: time, app state, memory, conversation
   - uses tools: training data, calculate, memory, proposals, UI, background jobs;
     each call carries a core set plus the tool kits the moment calls for (see Tool kits)
   - starts with the skills already open for this turn (see Skills below), and opens others
     (reed-skills/*/SKILL.md) with read_skill when one fits
   - can hand focused work to specialists through Deep Agents' `task` tool:
     analyst (data), researcher (web). No generic helper agent, no filesystem, no shell.
   - records what it wants to change (notes, a plan, a job) instead of changing it
   - takes in messages they send meanwhile, before each model round and as the loop ends
   - ends with a plain-text brief
   │
   ▼
voice (Gemini 4 Hydrogen; Gemini 4 Neon in a Thinking reply; OpenRouter)
   - writes Reed's message from the brief, in character, as one to three bubbles (split on `---`)
   │
   ▼
one mutation saves the reply (bubbles, card, generated interface, replies, reaction)
together with everything the turn recorded: notes, a plan or workout change, exercises Reed made, a bodyweight, activities, a job
```

## The person in the loop

A chat reply is a pending row that the person watches move through **received → reading →
looking → writing → sent | failed** (`docs/state-machines.md` §4; server side `convex/reedReplies.ts`,
engine side `turns/reply-progress.ts` through the optional `TurnPort`):

- **Burst window.** The run starts 1.5 s after the message, and takes every message sent since the
  thread's watermark (`takenThrough`), so a burst gets one reply.
- **Honest progress.** Each tool that starts sets the label the person sees (`turns/activity.ts`:
  "Looking at your squat"); the vision step says "Looking at your photo". Nothing estimates time.
- **Double texting.** Messages sent while Reed thinks are folded into the same reply (before each
  model round, and up to twice more as the loop ends); the voice reads them under "Then, while you
  were looking into it, they added". Once the reply is writing, new messages wait for a follow-up
  reply that starts the moment this one is sent or fails. Sending never waits for Reed.
- **Holding line.** About 8 s in (`HOLDING_LINE_AFTER_MS`), the holding role (DeepSeek Flash, no
  reasoning, latency-sorted, no backup) writes one short "on it" line from their message and the
  current label. It may only name work that is running: with no label it says Reed is thinking,
  and `acceptHoldingLine` drops a line that claims a lookup (or a form, setup or video check)
  the label doesn't show. It is sent as a real message unless the reply is already writing; the
  voice is told it went out, so the reply doesn't repeat it.
- **Bubbles.** The voice may split a chat reply into up to three bubbles with a `---` line; the card
  and chips go under the last. The app shows later bubbles one at a time.

Evals and tests run without a `TurnPort` (nobody watching) or with `evalTurnPort` (`evals/ports.ts`).

### Latency budget (chat)

| Moment | Target | How |
| --- | --- | --- |
| Sign of life | immediately | The message appears and the mascot hops on send (client only) |
| First stage line | ≤ 2 s | Reading after 400 ms; Thinking once the run starts (after the 1.5 s burst window) |
| Honest progress | each tool | Label from the running tool |
| First message from Reed | ≤ 10 s | The reply, or the holding line at about 8 s |
| Full reply | p50 ≤ 15 s, p95 ≤ 40 s | Fewer thinker rounds, routed skills, cheaper voice prefix; measured by `pnpm run evals` (phases `firstSignal`, `firstMessage`, `final`) |

A turn that fails, times out or is replaced by a retry changes nothing: the effects ride on the
message. Each reply carries an attempt number; a result from an older attempt is discarded.

Two models on purpose (default `REED_ENGINE_MODE=split`): the one that reasons best across multi-step tool calls (GPT-6.1 Terra) is cheaper and sharper than running a Gemini voice through multi-turn tool loops, while Gemini sounds most like Reed. `REED_ENGINE_MODE=single` runs the voice model directly with tools for benchmarking.

## Fast and Thinking

Every reply runs in one of two modes (`ReplyMode`). The person picks one with the composer's
switch; it travels with `reed.sendMessage` and is kept on the reply row (`replyMode`), so a
retry runs in the same mode. Server-started turns (follow-ups take the mode of the reply that
ended; outreach and jobs) run Fast.

| | Fast (default) | Thinking |
| --- | --- | --- |
| Thinker, analyst, researcher | Terra, low (specialists medium) | Terra, high (`THINKING_EFFORT`) |
| Voice | Gemini 4 Hydrogen, low; backup Neon | Gemini 4 Neon, low; backup Hydrogen |
| Thinker budget, chat | 14 model calls, 30 tool calls, 150 s | 22, 45, 330 s |
| Thinker budget, workout | 8, 14, 50 s | 12, 20, 110 s |
| Thinker budget, intake | 16, 40, 300 s | 22, 50, 400 s |
| Whole reply (`convex/reedEngineBudget.ts`) | chat 240 s, workout 100 s, intake 480 s | chat 420 s, workout 160 s, intake 480 s |

The voice keeps its 40 s reserve (`VOICE_RESERVE_MS`) in both.

**Escalation.** A Fast split turn offers the thinker `think_harder` (`agents/escalation.ts`), for
real difficulty only: a decision about pain or injury, a plan over weeks, evidence that conflicts
across sports, a stall with no clear cause. Calling it switches the rest of that turn to
Thinking: the thinker's (and its specialists') next model calls go to the Thinking models, the
round and tool budgets and the deadline grow to Thinking's, and the Thinking voice writes the
message. The stage line shows "Thinking it through" (the tool's activity label) and the reply
row gets `replyEscalated`. It is offered once per turn and never in a Thinking turn. The turn
result (`thinking: { mode, escalatedFor }`) and the `reed_engine_turn` event (`reply_mode`,
`escalated`, `voice_model`) record it. The holding line works as in Fast, which matters more
when a turn runs long.

## Layout

| Path | What it is |
|:--|:--|
| `core/` | Plain types and the **ports** the engine talks through (training data, memory, actions). |
| `models/` | Model creation per provider, the role → model map, and resilience (retries with exponential backoff and jitter, then a backup model, before the person sees an error). |
| `tracing/` | PostHog LLM tracing. One tracer per unit of work; every model and tool call lands under one trace. |
| `tools/` | What the thinker can do. Data tools are read-only and bounded. Memory, proposal, bodyweight, activity, probe and job tools only record into the turn (`TurnRecord`); proposals are checked by the host first and still need the person's tap. |
| `analysis/` | Deterministic analyses (weekly load, session times, set-order intensity, consistency). Numbers are computed in code, never estimated by a model. `momentum.ts` and `state.ts` write the moment's rhythm and state lines every turn: days since, load in the last 7 and 28 days against their own usual (by body region when it shifted), whether they are already resting, recent notes and told activities about pain, sleep, illness, stress, travel or food, and bodyweight direction. The data is gathered in `convex/reedEngineData.ts` (`readState`); a line appears only when the data says something. |
| `ui/` | Generated UI. The model writes OpenUI Lang; `catalog.ts` parses and validates it into the `ReedUi` tree in `types.ts`, which the app renders with its own components. |
| `prompts/` | Thin prompts per part (thinker, voice) and the rendered context. Behaviour should come from the character, not from rules added here. |
| `agents/` | The thinker loop, the voice, and the subagents. |
| `turns/` | One entry point per surface: `runCoachTurn` (chat, workout, intake), `runBackgroundJob`, `runOutreachTurn` (after a workout, check-ins), and memory work (`reflect`, `summarizeConversation`, `describeImage`). |
| `speaking-gate.ts` | Whether Reed may speak first: the deterministic gate (workout, quiet hours, standby, cooldown, weekly allowance, recent chat, value) and the attention budget that shrinks when he is ignored. Pure; Convex stores it (`convex/speakingGate.ts`). |


## Tool kits

Tool schemas lead every thinker request and are resent on every round, and most turns use two or
three tools. So each model call carries a **core** and only the **kits** the moment needs
(`agents/tool-kits.ts`):

| Kit | Tools | Loaded on the first call when |
|:--|:--|:--|
| core (always) | data lookups, `calculate`, `remember`, `forget`, `recall`, `update_context`, `read_skill`, `ask_probe`, `suggest_replies`, `react`, `record_activity`, `look_again` (photos only), `think_harder` (Fast only), `task`, `load_tools` | |
| `planning` | `planning_options`, `propose_plan`, `make_exercise` | their words or Reed's last message ask for a plan or an exercise ("plan", "programme", "what should I train today", "drill", "laps", "physio"), or `planning-a-block` / `hybrid-week` / `choosing-exercises` is open |
| `commitment` | `propose_commitment` | "challenge", "commit", "habit", "every day", "N days straight", or `commitments-and-challenges` / `getting-back-on-track` is open |
| `cards` | `show_widget`, `record_bodyweight`, `suggest_coaching_change` | a photo is attached, or "weigh", "scale", "my map", "push me", "too long"...; always on intake |
| `background` | `start_background_job` | never by cue: only once loaded or used |
| `workout` | `workout_options`, `propose_workout_change` | always on the workout surface (the only surface that has it), with `make_exercise` beside it |

- **Chosen in code, before the first call** (`routeKits`): from the surface, whether photos are
  attached, the open skills, plain cues in their message and Reed's last one, and stickiness. No
  model round. Cues are loose on purpose: a kit loaded for nothing costs its tokens for one turn.
- **Sticky.** A kit the turn used (one of its tools ran, or the thinker loaded it) stays loaded for
  three turns (`ActiveContext.kits`, like mounted skills; a topic change or 48 h of silence clears
  it). So the tool list doesn't change every turn, and the cached prefix holds.
- **`load_tools`** lists every kit of the surface in its own description (fixed per surface, so it
  is cached too) and loads one or more for the rest of the turn, from the next model call. Its
  description asks for it to be called alongside lookups, so it usually costs no extra round.
- **Nothing breaks if a hidden tool is called.** The agent is built with every tool and
  `toolKitMiddleware` only filters `request.tools` per model call: a kit tool called while hidden
  runs if its arguments parse (and an error, if they don't, is an ordinary tool error), and its kit
  loads so the next call has its schema. A skill read loads the kit its procedure ends in.
- **Order is fixed**: the core in its own order, then loaded kits in a fixed kit order. A kit coming
  or going leaves the core's part of the prefix unchanged.
- The turn reports `kits: { start, loaded }` (in `reed_engine_turn` as `kits_start`, `kits_loaded`,
  `sticky_kits`; in `reedEngineDev:converse`; and per turn in the eval transcripts). A kit that is
  often loaded mid-turn wants a better cue; one loaded on the first call and never used wants a
  narrower one.

`pnpm run evals:audit` prints the core and each kit per surface, and the tools a typical first call
carries.

## Surfaces share a core, not everything

Chat, workout, intake, post-workout review, check-ins and background jobs all use the same
character, memory, data tools and models. They differ in situation, budget and which tools they
get: the workout surface has a tight budget, workout changes and no specialists; outreach turns get a
`decide` tool and no proposals; background jobs get research but can't start more jobs.

**Intake** is the person handing Reed something to take in rather than a message to answer:
notes another assistant kept about them (Settings → What Reed knows has a prompt to copy into
ChatGPT or Claude), a photo of a scale, an old programme. It isn't a separate parser. The paste
becomes a message in the chat (`reed.shareWithReed`, source `shared`), goes through the same
turn as everything else, and Reed decides what to keep with the same `remember` tool he uses in
chat. Photos sent in the chat work the same way, through the vision step. Only the situation he
is told about, and the time he has, differ.

## Skills: when they come in, how long they stay

A skill is know-how for a situation (`reed-skills/*/SKILL.md`). The system prompt lists them all;
the full text of the ones that fit sits in the turn's last message, after the scratchpad and
before the moment, so the cached prefix never changes. Which skills open, and why, is
`skill-lifecycle.ts` (`planTurnSkills`); what stays is `advanceActiveContext` in `active-context.ts`.
No model round goes to either.

- **Hot.** A skill the thinker read, or one a situation brought in, stays mounted while the
  conversation is hot: until a gap of more than an hour, a topic change, or the thinker drops it.
- **Routed.** `agents/skill-route.ts` opens up to two skills when the message plainly calls for them
  ("sore after squats" is recovery, "sore knee" is pain; a stall, recurring pain or fatigue with no
  clear cause is working out why). It is a hint for that turn: the skill stays only if the thinker
  reads it or the router matches it again while the conversation is hot. One line in `SKILL`
  renames a routed skill.
- **Situations that last weeks.** A message that shares a word with an open question (its question,
  explanations or what it ruled out) opens the skills that question was worked on with
  (`questions.skills`, saved with the turn that changed it; a question without any routes its own
  words). A message that touches an active commitment opens `commitments-and-challenges`. A greeting
  touches nothing. Active blocks have no link yet: the turn context has no accepted plan to match.
- **Cost.** At most 3 open at once and about 3,000 tokens (`MAX_OPEN_SKILLS`, `SKILL_TOKEN_BUDGET`;
  the estimate runs about 10% above the real count, see `pnpm run evals:audit`). The message's
  matches come first, then hot skills by how recently they were relevant. Every model call of a
  turn pays for them, since the last message isn't cached.
- **Seen.** The turn event (`reed_engine_turn`) has `open_skills` (`name:why`), `read_skills`,
  `mounted_skills` (kept for the next turn) and `skills_left`; eval transcripts show the same line.

## Memory

- **Beliefs** (`beliefs`, `convex/beliefs.ts`): one per key, written with `remember`/`forget` during
  turns and by reflection. The engine still calls them notes, with kinds fact, preference,
  coaching_style, observation, commitment, health. Each says where it came from and how sure Reed
  is. The person sees them in Settings and can correct or remove any of them. Who wrote a belief
  decides who may change it:
  - the person's own edit always wins, and a belief they removed stays removed until they bring it up;
  - Reed in conversation may change anything, except that an inference never replaces their words;
  - reflection between conversations only touches its own inferences, and never revives a belief.
- **Questions** (`questions`, `convex/questions.ts`; logic in `questions.ts`): what Reed is working
  out over days or weeks ("why does the left knee hurt in deep squats"), so an investigation
  survives the 48 h scratchpad. The thinker opens and moves them with `track_question`: possible
  explanations (each a belief with status `hypothesis`, a confidence, evidence for and against, and
  its cheapest test in `whatWouldChangeIt`), explanations ruled out with the reason (`ruled_out`,
  kept), and a close with a conclusion. The explanation that held becomes an ordinary active
  belief. At most 5 open, 4 explanations in play each, 10 in all. Every change runs through
  `reviseQuestion` both in the tool (so the thinker hears what's wrong) and when saved with the
  reply (all or nothing). Open questions sit in the thinker's person section; the voice doesn't see
  them, so the reply stays one clear call. Closed questions and ruled-out explanations are found
  with `recall`. Explanation keys are `<question>--<explanation>`, so they never collide with notes.
- **Person model** (`personModels`, `convex/personModels.ts`): Reed's working picture of the person,
  rewritten by background reflection until the person edits it, plus their own words (values, how to
  talk to them, constraints, levers). One row per profile, created by the first write.
- **Journeys** (`journeys`, `convex/journeys.ts`): the longer threads running through someone's
  movement life, shown as the Map. Reflection proposes focus shifts; the person confirms.
- **Journal** (`reedJournalEntries`): one entry per day they talked, in Reed's words, written 45 minutes
  after a day's last message (`convex/reedMemory.ts`). The last 14 days are in every prompt; older days
  and past notes are found with the `recall` tool.
- **Belief states**: active (carried every turn), past (was true, kept as history, found with `recall`),
  retired (wrong or removed), and for a question's explanations hypothesis and ruled_out (shown under
  the question, never as notes; `remember`, `forget`, reflection and Settings can't touch them). Short-lived beliefs carry an `until` day and become past on their own.
  Reflection cleans up: merges near-duplicates, moves stale patterns to past.
- **Forgetting**: removing a belief in Settings also rewrites Reed's picture and the journal days that
  mention it (`forgetEverywhere`).
- **Coaching agreement** (`coachingAgreements`): how the person asked to be coached (push, language,
  depth, warmth, check-ins, their own words), from Settings. Each step is written into the prompt as an
  instruction (`prompts/agreement.ts`); depth also scales chat length and check-ins sets how often
  Reed reviews whether to reach out. Swearing and Relentless need recorded consent.

## Prompt layout and caching

Most stable first, so the cached prefix is as long as possible: the soul and role instructions
(the same for everyone), the skills index, then the person (agreement, picture, notes, open
questions (thinker only), journeys, journal), then the conversation, and the moment (time, gap,
rhythm and state, app state, photos) last,
inside the final message. History carries a day heading and a time on every message.

What keeps the prefix the same from one turn to the next:
- The person block is stable across a day: commitments count against the local day, not the minute.
  It changes when Reed's memory of them changes.
- The history window is anchored (`reedThreads.historyFrom`): it starts at the same message turn
  after turn and only grows, until it passes 30 rows and jumps forward to the newest 20.
- Coach models carry one opaque OpenRouter `session_id` per person (`withSessionAffinity`), so
  calls stay with the host that holds the cached prefix.
- `REED_VOICE_CACHE=explicit` also marks the end of the voice's stable prefix (system prompt plus
  history) with a `cache_control` breakpoint; tested to reach OpenRouter intact.

The thinker caches well: its tool schemas (about 3.6k tokens on a plain chat turn, see Tool kits)
are the same from round to round and, with sticky kits, from turn to turn. A kit loaded mid-turn
changes the list once, after the core, so that one call misses the cache from the first kit tool on
(and from the system prompt on, if the provider renders tools first); later rounds hit again. The voice
request is only 2.7k to 3.5k tokens (`pnpm run evals:audit`), and the part before the person block
is about 1.3k. Gemini caches nothing below its minimum prefix, so the voice may show no cache hits
on short conversations whatever we do; it starts to once an anchored history pushes the stable
prefix past that minimum. Compare `cached` for the voice row in `report.md` before and after
`REED_VOICE_CACHE=explicit`.

## Photos

The vision step returns a typed reading (kind, exact text and numbers, description, sensitive).
Earlier photos stay in history as one line; body and injury photos only as "sent a progress photo".
`look_again` asks the vision model a specific question about one of their photos.

## Limits

Every run has one deadline that covers images, thinking, specialists, web search, retries and
the voice (`convex/reedEngineBudget.ts`): 4 minutes for chat, 100 seconds in a workout, 8 for
intake, 8.5 for a background job, all under Convex's 10-minute action limit. A Thinking reply
gets 7 minutes for chat and 160 seconds in a workout (see Fast and Thinking above). The thinker
also has call limits (Fast chat: 14 model calls, 30 tool calls), and each specialist has its own
(10 and 24).

When thinking runs out of time, half-made cards and proposals are dropped, notes and question changes are kept, and
outside a workout the question becomes a background job, so "I'll come back to you" is true.
If a run dies anyway (a deploy, a crash), the expiry scheduled with it fails the reply or job
and tells the person, so nothing stays stuck.

## Running it without the app

```sh
pnpm exec convex run --env-file .env.dev reedEngineDev:converse \
  '{"email":"someone@example.com","message":"How did my week go?"}'
```

The exchange is saved in that person's chat as if they'd typed it. Add `"shared": true` to send
it as intake, and `"replyMode": "thinking"` for a Thinking reply. The result includes the thinker's brief, tool calls, recorded effects, `models`: which models answered the thinker and the voice, whether a backup stepped in (`backupUsed`, `failedCalls`) and whether the turn escalated to Thinking, and `kits`: the tool kits the first call carried and those loaded mid-turn.

`tests/reed-engine-turn.test.ts` runs whole turns offline with scripted models.

## Tracing

PostHog gets timings, models, token counts and errors. Prompts and outputs hold health notes and
private messages, so they are only sent when `REED_TRACE_CONTENT=1` (use it on dev).

## Models

Every model goes through OpenRouter; the table is in [`docs/ai-models.md`](../docs/ai-models.md) and the
defaults in `models/roles.ts`. Every role reads the same five variables with its prefix
(`VOICE`, `THINKER`, `ANALYST`, `RESEARCH`, `MEMORY`, `SUMMARY`, `IMAGE_ANALYSIS`, `HOLDING`,
`PROFILE_INSIGHT`):

| Variable | Values |
| --- | --- |
| `REED_<P>_MODEL` | an OpenRouter id |
| `REED_<P>_REASONING_EFFORT` | `none`, `minimal`, `low`, `medium`, `high`, `max` |
| `REED_<P>_PROVIDER_ORDER` | hosts to try first, comma separated |
| `REED_<P>_PROVIDER_ONLY` | hosts allowed, comma separated |
| `REED_<P>_PROVIDER_SORT` | `throughput`, `latency` or `price` |

Also: `REED_VOICE_THINKING_MODEL` (the Thinking voice, which also backs up the Fast one),
`REED_BACKUP_MODEL` (every backup but vision's and the voice's), `REED_IMAGE_ANALYSIS_BACKUP_MODEL`,
`REED_WEB_SEARCH_MODEL`, `REED_COACHING_MEMORY_MODEL` (older name for the memory model),
`REED_VOICE_CACHE=explicit` and `REED_ENGINE_MODE=single`. Analyst and researcher follow
`REED_THINKER_MODEL` (and its hosts) unless set on their own. Set them on the deployment only when
needed; they apply on the next turn.
