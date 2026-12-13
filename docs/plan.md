# Reed: the plan

Written 2026-12-07. This is the current plan. It draws on two independent visions (`docs/vision/opus.md`, `docs/vision/gemini.md`), the owner's decisions, and what was measured in the code and on the dev deployment that day. When this plan and the code disagree, the code is the truth about today and this file is the intent; update the file when the intent changes.

## The product

**Reed is a coach who keeps the whole thread of one person's movement life, across every sport and season, and does the remembering, noticing and re-planning so the person only has to move.**

It is not a tracker, a plan generator, a dashboard, a streak app or a chatbot with a gym log attached. The conversation is the interface. Widgets appear in the conversation when they beat prose. The workout logger is the one place where precise capture matters, and there Reed stays quiet unless something is worth a line.

The first user is the owner: bursty, multi-sport (wakeboarding, salsa, snowboarding, calisthenics and handstand, some gym), a bit ADHD, no watch, logging is the first habit to die, challenges with a finish line work for him. Building for him is building for the hardest case. Traits like his belong in what Reed learns about a person, never hard-coded into prompts.

## What the owner has decided

1. **Use what data there is.** Reed works from whatever evidence exists and draws the logical conclusion. More data is not automatically better. More sources (watches, Health, Strava) come later through one evidence record.
2. **Say "I don't know" and go get it.** When evidence is inconclusive, Reed says so and asks for the cheapest thing that would settle it, through a widget: "show me your handstand line" opens the camera, the person shoots, marks it up, sends. Extrapolate that to quick tests, choices, screenshots.
3. **Read between the lines.** Reed notices a shift in focus (gym to wakeboarding season) without being told. That is the magic. Unconfirmed shifts are offered as hypotheses the person can confirm or correct in one tap.
4. **The journey map is visible** to the person.
5. **Collaborative cadence**, like Dots, Grok's companion or Claude Duet: Reed thinks, reacts, sometimes sends one message and sometimes two or three; sometimes brief, sometimes elaborate.
6. **The discipline layer matters and should be built**: bounded challenges, commitments that actually wake Reed up, learning what moves this person, an anti-entropy layer so nothing turns into a guilt graveyard, backing off when ignored.
7. **Active context, not compaction**: skills and history slices are loaded when relevant, kept for a few turns, and dropped.
8. **Voice model: Gemini 4 Neon at low thinking**, told never to use em dashes. Done on 2026-12-07.
9. **Consent and coaching-control edge cases are not a priority** while the owner is the only user.
10. **Keep the design system and rethink home** (updated 2026-12-13). Home is one conversation. Open on Reed’s question or resume the active exchange. Earlier messages reveals history. Keep one composer, a quiet workout entry and direct links from the coach note to the log. Reed leads as a coach, then as a friend and teacher. Progress can bring the selected view into a question by explicit request. Preserve the workout logger, swipe card and timer. See [the home study](../prototypes/coach/DIRECTION.md) and [the interaction spec](../DESIGN.md#the-home-screen).
11. **Breaking changes are fine.** Re-architect, delete, change schemas. Migrate the owner's data and the test accounts.

## Where Reed is today (measured 2026-12-07)

- **Code:** about 65k lines of TypeScript plus 10k of tests. Typecheck, lint, 344 unit tests and 94 Convex tests pass. Everything is committed on `main`.
- **Engine:** `reed.sendMessage` → `reedEngine.respond` → `reed-engine/turns/coach-turn.ts`. A thinker (GPT-6.1 Terra, medium, with data, memory, skill and action tools) writes a brief; a voice (Gemini 4 Hydrogen, low; Gemini 4 Neon when the reply runs as Thinking) writes one message. Both get the full 3,100-word `SOUL.md`. All models go through OpenRouter.
- **Two real turns as John** (the seeded test persona) after the switch: 18.8 s on the GLM backup and **33.6 s** on Terra + Gemini. Replies were sound but long and padded with safety caveats. In one turn the thinker quoted numbers without calling a data tool; in another it never looked at the workout notes that held the answer.
- **Keys:** the dev OpenAI key has **no credits** (so dictation transcription, which only OpenAI offers, fails) and the dev Google key is **invalid**. OpenRouter works and carries every model now. Before that, every "Terra" role had been silently running on the GLM backup.
- **Memory is spread over nine tables** that overlap: `reedMemorySummaries`, `reedCoachStates`, `reedCoachMentalModels`, `reedCoachingJourneys`, `reedMemoryNotes`, `reedJournalEntries`, `reedCoachingMemoryStates`, `reedJourneySnapshots`, `profileInsights`. Some hold the owner's real history from the summer (wakeboarding, the pull-up regression, the restart plan). That history must survive any consolidation.
- **Intent is spread too:** `trainingTargets` (goals, which can sit `missed` forever; retired in M3.6), `plannedSessions` (can sit `ready` forever; they expire now), memory notes of kind `commitment` with a `dueOn` that nothing wakes up for, and `coachingAgreements` (tone dials).
- **Proactivity is a poll:** outreach runs on a 3/7/10-day cadence, and `SOUL.md` says "he doesn't chase people".
- **Non-gym activity** exists only as quick-log presets or sentences in notes; load, consistency and goals don't see a wakeboarding day.
- **Frontend:** the AGENTS.md traps show where the bugs come from. Seven are about gorhom bottom sheets, seven about the hand-placed mascot portal, several about thread scroll anchoring on web and the composer and keyboard on iOS. These are structural causes, not one-off bugs.
- **No evals.** Nothing tells us whether a prompt or model change made Reed smarter or dumber. `.scratch/reed-red-team/john.md` has 53 manual probes against John's data with answers, never run.

## How we work

- **Evals gate every prompt and model change.** No prompt rewrite or model swap ships without running the eval set before and after.
- **Move complexity into the system; remove what is redundant.** One concept per idea (one evidence record, one place for intent). Prefer deleting a concept over adding a setting.
- **Phone is the truth for UX.** Browser and unit tests check mechanics; the owner checks feel on iPhone and Android. Every frontend change lists what to check on the phone.
- **Small vertical slices.** Each milestone ends with something the owner uses daily.

## The model we are moving to

Six concepts, taken from where the two visions agree:

| Concept | What it is | Replaces today |
| --- | --- | --- |
| **Evidence** | Anything that happened or was observed, with source, time and confidence: a logged set, a wakeboarding afternoon from chat, a photo, a screenshot, an import. Append-only, correctable. | quick-log presets as a separate idea, sentences-in-notes for sports, assessments |
| **Session** | Evidence with structure: the workout logger the owner likes. Kept as is. | (kept) |
| **Journey** | A long-running thread: wakeboarding, handstand, body composition, salsa. Status inferred (leading, supporting, seasonal, dormant). Holds the current limiter and the number that tracks it. Visible as the Map. | `trainingTargets`, `reedCoachingJourneys`, `reedJourneySnapshots` |
| **Belief** | What Reed thinks, with confidence and the evidence for it. "Grip is the wakeboarding limiter." "Gym is support work this season." Inspectable and correctable. | mental models, coach states, summaries, profile insight, most memory notes |
| **Commitment** | A bounded promise: finish line, dose, end date, a few reserve skips, at most two active. Resolves itself (finished / partly / released). Challenges are commitments. | `plannedSessions` as persistent objects, `commitment` notes, open-ended goals |
| **Person** | Values, what moves them, how to talk to them, constraints and injuries. Beliefs that change slowly and are always loaded. Editable in plain words. | `coachingAgreements` dials, onboarding answers as the source of truth |

Chapters (compressed summaries of a season) are how Reed remembers a year without rereading it; today's `reedJournalEntries` and chat chapters are the seed of that.

Refused: streaks, points and badges, readiness scores, persistent multi-week programs, standalone reminders, tags and folders, a dashboard tab.

## Milestones

### M0: ground truth — **Done (2026-12-07)**

1. **Eval harness** (`evals/`): offline replay against John (fixed seed bugs in `convex/devSeedAthlete.ts`, BM25 `convex-test` patch) and Alex snapshots, 28 core cases, hard checks + LLM judge (`openai/gpt-6.1-terra`), readable transcripts + `pnpm run evals:diff`.
2. **Baseline** recorded in `evals/baselines/2026-12-07-sentinel.{json,md}` (`john-a02`, `a03`, `a08`, `a10`, `b13`, `alex-03`, `alex-04`): 2/7 all hard checks (32/38), 4/7 judge pass, p50 22.1 s / p95 63.7 s, `$0.0469`/engine turn.
3. **In-app "Off" flag** (`reedEvalFlags`, `components/reed/message-off-flag.tsx`, `pnpm run evals:pull`) saves the turn + correction note as a flagged eval case.
4. **Keys & dictation:** moved dictation entirely on-device (Apple `SpeechAnalyzer` on iOS, on-device `SpeechRecognizer` on Android 13+), hid dictation on web, removed `/speech/transcribe` and OpenAI speech. `OPENAI_API_KEY` is no longer required anywhere.

### M1: Reed notices — **Landed (2026-12-07)**

1. **Memory consolidation** (`convex/evidence.ts`, `beliefs.ts`, `journeys.ts`, `personModels.ts`, `memoryConsolidation.ts`): migrated all 9 dev profiles (62 beliefs, 18 journeys, 0 failures) while preserving the owner's summer history. Fixed `findExercise` ranking, `userNotes` in app timeline, `coverage` metadata on clamped ranges, and `bodyweight_trend` min/max/outlier reporting.
2. **Activity from conversation** (`record_activity` tool + `ActivityEvidenceCard` inline widget): non-gym sports count in weekly load, consistency, momentum, and training summary, and are one-tap editable/removable.
3. **The Map** (`app/(app)/map.tsx`, `components/home/map-page-surface.tsx`): calm view of journeys (leading, supporting, seasonal, dormant) with one-line beliefs, focus-shift proposals, and one-tap editing, opened from Home beside History.
4. **Prompt rework & single-agent benchmark:** shrunk `SOUL.md` (~3,100 → ~750 words, dropped citations), tightened `WORD_BUDGET.chat` (400 → 220), added single-question & anti-overgeneralization rules. Benchmarked `REED_ENGINE_MODE=single` (`evals/baselines/2026-12-07-m1-single-agent.md`): hard checks jumped 28.6% → 85.7% (37/38), but single-agent Gemini 4 Neon cost +44% more (`$0.0676` vs `$0.0469`/turn) and reasoned worse on multi-step data queries than Terra, so `split` remains default with `REED_ENGINE_MODE=single` kept as an opt-in flag. *(Next eval checkpoint: re-run sentinel on default `split` + shrunk prompts + `bodyweight_trend` fix once OpenRouter budget is topped up.)*
5. **Latency budget:** single-agent experiment showed serial tool calls (not just voice handoff) dominate latency; next step (streaming first line / visible progress) stays tracked alongside M2 / Frontend reliability.
6. **Speaking gate with attention budget** (`reed-engine/speaking-gate.ts`, `convex/speakingGate*.ts`): event-driven candidate evaluation + shrinking weekly allowance when ignored, replacing the 3/7/10-day outreach poll.

Measure: weekly belief audit by the owner (at least 80% right), proactive messages answered or rated useful (at least 50%), zero invented numbers in evals.

### M2: Reed asks — **Landed (2026-12-08)**

1. **Fixed widget catalogue & receipt collapse** (`convex/reedProbes.ts`, `convex/reedWidgets.ts`, `reed-engine/tools/presentation.ts`, `components/reed/widgets/probe-card.tsx`): `ask_probe` tool with typed schemas for `camera_markup` (opens camera/library + existing `ReedImageEditor`), `quick_test` (built-in stopwatch for timed holds, numeric input for max reps/numbers), `choices`, `screenshot_import`, and `map_link`, plus `show_widget('map')`. Removed `show_ui` and `reedUiPrompt()` from live turns (~940 input tokens saved per turn; `GeneratedUi` remains for historical messages). Completed/dismissed probes collapse to a one-line receipt and write `kind: 'probe'` rows to `evidence`.
2. **"I don't know" behaviour** (`reed-engine/prompts/roles.ts`, `reed-skills/working-out-why/SKILL.md`): when logs cannot settle what limits a skill or movement, Reed names what is missing and attaches the cheapest probe via `ask_probe`.
3. **Active context** (`reed-engine/active-context.ts`, `reedThreads.activeContext`, `update_context` tool): skills read via `read_skill` (or brought by an open question or commitment the message touches) stay mounted while the conversation is hot (gap at most an hour), drop on cool-down, topic change or `dropSkills`, at most 3 and about 3,000 tokens (`reed-engine/skill-lifecycle.ts`). They render with the settled points/open questions before `# Right now` without breaking system-prompt prefix caching. Carried across multi-turn evals.

Measure: probe completion rate (at least 60%), how often a probe changed the recommendation, whether the stalled handstand moves within six weeks.

### M3: commitments that don't rot — **Done (2026-12-08), including M3.6**

The bet: a system for the system keeps a bursty person in rhythm.

1. **Commitments** (`reed-engine/commitments.ts`, `convex/commitments.ts`, `convex/crons.ts`): bounded promises with finish line, dose, end date (≤90 days), reserve skips (0–5, default 2), at most two active, and timezone-aware daily auto-resolution (`completed` / `partly` / `released` with calm, blame-free summaries). Surfaced inline in chat (`CommitmentCard`) and on The Map (`map-page-surface.tsx`).
2. **WOOP & fresh starts** (`reed-skills/commitments-and-challenges/SKILL.md`, `propose_commitment` tool): 2–3 message WOOP (`wish`, `outcome`, `obstacle`, `ifThen`) and fresh-start framing at natural landmarks; active commitments and their if-then plans render in Reed's prompt context.
3. **Lever beliefs & pull-back agreement** (`SOUL.md`, `beliefs` `lever` scope): `SOUL.md` rewritten so Reed asks once how to pull the person back if they vanish, follows that agreement (staying quiet if none was set), and learns which levers (`deadline`, `challenge`, `fresh_start`, `accountability`, `quiet`) work.
4. **Proof card** (`components/reed/widgets/commitment-card.tsx`): completed and partly-completed commitments flip straight into a calm Proof Card; released ones collapse to a one-line receipt.
5. **M3.6 — Done (2026-12-08):** `trainingTargets` is retired. An outcome goal is the number a journey tracks (`journeys.target`, shown on The Map); a weekly, daily or total goal is a commitment that counts itself from the logs (`commitments.rule`, no +1). The Goals page folded into The Map ("Track a number" on a journey, "Count something from your logs" under commitments). Dev rows were exported and moved with `placeGoal`. Planned sessions stay, and a `ready` plan now expires after its day (`expired`, daily cron).
   - Follow-up, eval-gated: the `remember` tool's `due` field (a commitment-kind note with a day nothing wakes up for) should become a commitment or go. Change it only with an eval run showing Reed still keeps promises.

Measure: active weeks per month across all sports, zero silently abandoned commitments, time to return after a lapse.

### Frontend reliability (parallel to M1–M3, with phone QA)

Fix the classes of bugs, not instances. In order:

1. **Sheets.** Seven traps come from `@gorhom/bottom-sheet`. Evaluate a native sheet (Expo Router `formSheet` presentation, or `@expo/ui`'s bottom sheet on SDK 58) for the simple sheets, keeping gorhom only where a sheet must host complex scrolling content. Goal: delete the guards that exist only to work around it.
2. **The mascot.** Reed is drawn once in a portal and positioned by measured "slots" across screens, which produced seven traps (double mascots, stale anchors, shaking). Prototype rendering the mascot inside each owner (home hero, dock, workout header) with a shared animation state, and transitioning between owners with a shared-element-style handoff. Keep the portal only if that fails on the phone.
3. **Thread scrolling.** Replace the hand-kept web anchoring with an inverted list or a list library that maintains position (verify FlashList v2 on SDK 58 for web support) so loading older pages never jumps.
4. **Reply latency UX.** Folded into the Conversation feel track below.
5. **Short phone QA script — Done (2026-12-08):** [docs/phone-qa.md](phone-qa.md) covers cold start, sign-in, Home/Map, chat/probes/activity evidence/commitments, on-device dictation, camera markup, workout logger, rest timer, and background/resume.

### Conversation feel (2026-12-08, backend and UI landed; phone QA and A/B evals pending)

Goal: a chat turn feels like texting a person who is on it, without changing who Reed is. Gemini 4 Neon stays the voice; no token streaming.

- **The turn is a state machine** (`docs/state-machines.md` §4): received → reading → looking → writing → sent | failed, one pending reply per thread. A burst of messages gets one reply; messages sent while Reed thinks steer that reply; ones sent while he writes get a follow-up. Sending never waits.
- **Honest progress:** the line beside Reed is the stage and the running tool's own words. After about 8 s, one holding line as a real message. Replies can be two or three bubbles, paced like typing.
- **Cheaper, faster turns:** fewer thinker rounds (routed skills, repeated reads answered with a pointer, trimmed schemas), background writing on DeepSeek Flash, per-person OpenRouter sessions and an anchored history so prompts cache.

Latency budget (chat), measured by `pnpm run evals` phases:

| Moment | Target |
| --- | --- |
| Sign of life (message shows, mascot hops) | immediate |
| First stage line | ≤ 2 s |
| First message from Reed (reply or holding line) | ≤ 10 s |
| Full reply | p50 ≤ 15 s, p95 ≤ 40 s |

Next: live evals before and after (`docs/ai-models.md`, "Candidates to A/B": voice at minimal reasoning, thinker on DeepSeek Flash on fast hosts, voice explicit caching), then phone QA of the chat (double texting, bubbles, holding line, Retry).

## Smaller cleanups worth doing

- ~~Clear leftover dev tables~~ Done 2026-12-08 with the legacy memory tables (see M3.6).
- `getRangeOfMotionWorkMultiplier` always returns 1: decide the rule or remove the field.
- The red-team file's known seed mistakes (2 Jan outlier, pull-ups 8 → 14 with nothing between) should be fixed in `convex/devSeedAthlete.ts` before John becomes an eval fixture.
- `DESIGN.md` is 14,000 words; split the token reference from the narrative so agents read what they need.

## Open questions for the owner

1. Nutrition: does Reed stay movement-first with a weight trend, or does the next cut need real nutrition awareness?
2. What should Reed do when you vanish for three weeks: stay silent, pitch one challenge, or call you out? (This becomes your first lever belief.)
3. MCP access for other assistants: read-only beliefs and commitments with scopes you grant, after M1. Agreed?
