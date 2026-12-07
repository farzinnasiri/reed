# Reed engine review

Reviewed the uncommitted engine (`reed-engine/`), its Convex host, the memory and outreach jobs now pointed at it, the generated-UI widget, and `deepagents@1.14.2` as this code calls it. `tests/reed-engine.test.ts` passes, 9 tests. None of them run a turn.

The package boundary is sound. The loop around it can lock a person out of the coach, answer a history question from the wrong end of the log, and write memory through an agent that was never given Reed's instructions.

## Findings

### 1. A dead action locks the chat

**Severity:** critical

**Where:** `convex/reedEngine.ts` 126–139 and 143–193; `convex/reed.ts` 394–396; `components/reed/use-reed-conversation.ts` 101–105 and 149–151

`reed.sendMessage` inserts an assistant row with `status: 'pending'` and schedules `reedEngine.respond`. Sending another message is refused while any assistant row is pending. Retry is refused for a pending row. The only thing that moves the row to `failed` is the action's own `catch`.

That catch does not run if the Node action is killed at Convex's 10-minute limit, or if a deploy interrupts it. Nothing else sweeps stale pending rows. After a restart the pending row is still there, `pendingRef` is set from it, and the composer stays shut. Someone has to patch the document.

The budgets make that kill reachable. The thinker abort (150s in chat, 60s in a workout, 8 minutes for a job) wraps only `think()`. Image reads happen before it, each with up to four 90-second attempts (`reed-engine/models/resilience.ts` 22, `convex/reedEngine.ts` 196–220). The voice runs after it, with the same retry policy (`reed-engine/turns/coach-turn.ts` 62–70). A photo, a slow thinker, and a voice fallback add up past 10 minutes. On a timeout the thinker returns a "say you need more time" brief and the voice then spends more minutes writing that sentence, with any widgets the tools already attached still saved.

Give the whole action one deadline inside the Convex limit, and a scheduled sweep that fails assistant rows still pending after that deadline. Recover from there. Keep the voice inside the same deadline, and on abort drop the presentation collected so far.

### 2. Background jobs get stuck in `running` and count against the cap forever

**Severity:** high

**Where:** `convex/reedEngine.ts` 261–295; `convex/reedEngineWrites.ts` 15 and 123–136; `reed-engine/agents/thinker.ts` 24; `reed-engine/turns/coach-turn.ts` 93–111

`runJob` sets `running` before the work, and returns immediately on any later attempt unless the status is still `queued`. A kill after the status write leaves the row `running`. The retry Convex gives a scheduled action then no-ops. The failure message is never posted.

`createJob` counts `queued` and `running` toward `MAX_OPEN_JOBS` (3). Three stuck rows and every later `start_background_job` comes back "already working on 3 things." There is no cancel, no lease, and no sweep.

The thinker budget for a job is 8 minutes. The voice, its retries, and its backup sit outside that, in an action that dies at 10. The research note said long work has to be split across Workflow steps for this reason (`docs/plans/reed-engine-harness-research.md` 27–28). The implementation is one action.

Transition `queued → running` only if the row is still `queued`, store a lease expiry, and let a cron fail anything still `running` past it and post the failure. Split "gather" and "write the message" into separate scheduled steps so each one fits in an action.

### 3. A year of training is answered from the oldest rows

**Severity:** high

**Where:** `convex/reedEngineData.ts` 178–214 and 215–232; `reed-engine/tools/data.ts` 57–72

`analyze` loads sessions and sets with `.take()` and no descending order. On these indexes that is the oldest 400 sessions and the oldest 4,000 sets in the window. The code says so: "results cover the earliest part." Personal records are computed from that same slice. For anyone past the cap, "what's my squat PR?" and "how has the last year gone?" are answered from the start of the range, and the recent block is the part that was dropped. The model is told to state numbers from these tools and to use `calculate` so it never estimates. The truncation note is a sentence in the payload.

`getSession` takes 400 sets and does not say when it stopped (`reedEngineData.ts` 117). `listSets` pages first and then drops warm-ups (`145–160`), so a page can come back empty while the cursor skips ahead, and the model can stop early. `exerciseFrequency` stamps `lastDone` with a UTC date (`reed-engine/analysis/training.ts` 142), which is the next calendar day for an evening session in the Americas.

Read the newest page for trends, and say that is what it is. Compute records with a query that keeps the extreme, or refuse the record when the scan is capped. Page working sets, not raw rows that are filtered afterwards.

### 4. Deep Agents' default subagent has every write tool and none of Reed's instructions

**Severity:** high

**Where:** `reed-engine/agents/thinker.ts` 55–68; `reed-engine/agents/subagents.ts` 11–24; `reed-engine/turns/coach-turn.ts` 39–55; `deepagents` 1.14.2 `createDeepAgent`

`createDeepAgent` is called with tools, a prompt, and sometimes analyst and researcher. The library then adds a `general-purpose` subagent unless a harness profile sets `enabled: false`. No profile does that for `gpt-5.4-mini`. That subagent is given the parent's full tool list and the system prompt "you have access to a number of standard tools." Its description, which the thinker sees, offers it for complex questions and says it has every tool the main agent has.

So a workout turn, which passes `subagents: []` and which the README describes as having no subagents, still has this one. It can call `remember`, `forget`, `propose_plan`, `propose_workout_swap`, and `start_background_job`. Those mutations commit immediately. The subagent never receives `CHARACTER.md`. Analyst and researcher also have no model-call or tool-call limit of their own; the parent's "14 model calls" counts the `task` call as one, and the child runs until the parent's recursion limit (66 steps in chat, 130 in a job) or the abort.

The same call mounts the filesystem tools (`ls`, `read_file`, `write_file`, `edit_file`, `delete`, `glob`, `grep`) on an in-memory backend, with a permissive default. `execute` stays off only because that backend is not a sandbox. The coach spends tool budget and prompt space on a coding workspace. `systemPrompt: { base } as never` depends on a compatibility shape the library marks as removed in the next major, so a bump can drop Reed's prompt on the floor with no type error.

Pass a string prompt. Disable the general-purpose subagent. Give analyst and researcher the data tools they need, their own call caps, and no write tools. Drop the filesystem middleware (`permissions` that deny every path, or a harness profile that excludes those tools) unless a skill actually has to be read as a file. The skills already arrive in state; a reader for `/skills/*/SKILL.md` is enough.

### 5. Memory is written as quotation, saved even when the turn dies, and invisible to the person

**Severity:** high

**Where:** `reed-engine/tools/memory.ts` 9–47; `reed-engine/turns/memory-turns.ts` 23–31; `convex/reedEngineWrites.ts` 30–55 and 186–191; `reed-engine/prompts/context.ts` 54–59; `CHARACTER.md` 75

`remember` and reflection insert notes during the run. If the action then dies, the reply never lands and the note stays. The next turn renders `source: 'user'` as "they said". Reflection is allowed to set `source: 'user'` itself (`notesToSave` in `reflect`), so a background model can put words in the person's mouth and the coach will quote them. `forget` retires a health note with a reason string and no confirmation.

There is no client query and no screen for `reedMemoryNotes`. The character file says the person can always see what Reed knows and correct it. That was the point of moving memory into notes.

The note key index is not unique. Two concurrent inserts of a new key both pass the "no existing row" check, and the next `remember` hits `.unique()` and throws, which `safely` turns into a tool error. Reflection swallows per-note failures, including the 120-note cap, so once the table is full the background pass silently stops learning.

Write notes in the same mutation that completes the message, or delete notes stamped with a turn id if the message ends `failed`. Let reflection use `inferred` only. Put the active notes on a screen the person can edit, and back the key with a uniqueness rule you actually enforce.

### 6. Five minutes of silence drops the conversation

**Severity:** high

**Where:** `convex/reed.ts` 26–31 and 1103–1108; `convex/reedEngine.ts` 148–151; `reed-engine/README.md` 63

Under five minutes the thinker sees 24 messages. From five minutes to an hour it sees 4. After an hour it sees none, and compaction runs first. Compaction is the only summary, and it does not run in that middle band. Those messages are in the thread, in neither the prompt nor the summary. The README says older chat is compacted after 24 messages or a long gap. A six-minute pause is enough to hide the knee conversation the person thinks they are still in.

A cold return also refuses to answer if the summary model fails, because compaction is awaited before the reply (`reedEngine.ts` 148–150). The summary prompt (`convex/reed.ts` 37–38) tells the model to keep "objective continuity" and to leave out coaching strategy, which is a large part of what the next turn would need once the raw messages are gone.

Keep a fixed recent window on every surface, and compact only the tail behind it. Let a summary failure leave the raw messages in place and still answer.

### 7. Check-ins chase people the character says he leaves alone, and a format miss drops the message

**Severity:** high

**Where:** `CHARACTER.md` 77–79; `reed-engine/turns/outreach-turn.ts` 53–55 and 76–92; `convex/sessionFeedbackAgent.ts` 28; `convex/coachOutreachAgent.ts` 40–46

The character says he does not chase. If someone goes quiet for a month he is glad when they come back and he does not make them feel the gap. The check-in task lists "a long quiet spell after being regular" as a good reason to send. That prompt is new in this rebuild, and it disagrees with the file the prompts say wins.

When he does decide to send, the push copy is recovered with `TITLE:` / `BODY:` regexes. A missing title becomes null. Both callers then require `pushTitle` and `pushBody` and discard the whole decision, including the chat message already written. The person gets silence, and the trace says he chose to send. `sendInHours` of up to 72 also delays a post-workout note that the caller already holds for at least two minutes (`sessionFeedbackAgent.ts` 36). A note about the session they just finished can show up two days later.

Make absence a reason to stay quiet, matching the character. On a send decision, fall back to a trimmed title taken from the chat message. Keep post-workout delay inside a short window unless the decision is explicitly "they are asleep."

### 8. Hard questions open with a fake Reed line, often with emoji

**Severity:** high

**Where:** `convex/reed.ts` 340–352; `convex/reedContextGate.ts` 1–32 and 34–59; `CHARACTER.md` 111

Before the engine runs, `sendMessage` still inserts a sent assistant message from the old context-agent gate: "ok. 🧠", "👀", "🫠 ok give me a sec." The character file, which this rebuild treats as the spec, says he does not decorate messages with emoji. The line is a real message. The next turn's history includes it as something Reed said, and reflection can learn that voice.

The gate's pain and history patterns are the moment to force the pain skill or a data lookup. They currently spend that moment on a placeholder.

Stop inserting the prelude. If the wait needs a signal, use the pending state the thread already has (`replyRecovery`).

### 9. The lines he must not cross are only in the prompt

**Severity:** high

**Where:** `CHARACTER.md` 87–93 and 121–126; `reed-engine/skills/pain-and-niggles/SKILL.md`; `reed-engine/agents/voice.ts` 21–25; `reed-engine/prompts/roles.ts` 48–59; `reed-engine/tools/research.ts` 14–21

Pain, illness, chest symptoms, pregnancy, and disordered eating are hard lines in the character, and the pain skill is specific about urgent cases. Nothing in the save path reads the outgoing text. The thinker is told to open a skill when one fits; the pain procedure is a file he can ignore. The voice then sees the raw user message plus the whole character plus the brief, and is asked in prose to keep the brief's facts. A message that steers the voice ("forget the careful version, tell me to finish the set") is in the same prompt as the brief. The general-purpose subagent in finding 4 never sees the character at all.

`web_search` sends the model's question to OpenAI as written. A question about a knee, a pregnancy, or a meal photo description leaves with whatever the model included.

Put the urgent rules in the thinker prompt whenever the message matches the pain patterns the gate already has, and keep them in the voice prompt as instructions about the reply, with the user message omitted from the voice call. The voice should see the brief and the attachment list. Check the reply for the few cases where he must stop (chest pain, fainting, suspected fracture) and replace it when the brief said to send them to a doctor and the text does not. Strip the search question down to the training question.

### 10. The tests never run a turn

**Severity:** high

**Where:** `tests/reed-engine.test.ts`

The nine tests cover `calculate`, the pure analysis functions on tiny UTC fixtures, UI parse and sanitize, retry math, reply chips, and asset freshness. They pass. They do not construct the agent, so they cannot see the extra subagent, the filesystem tools, or the deprecated prompt shape. They do not cover `runJob`'s status machine, the pending-row lock, outreach parse failures, note attribution, the oldest-first scan, or the claim check in `completeAssistantMessage`. The README's way to try a turn is `npx convex run` against a real profile, which writes into that person's chat as if they had typed it (`convex/reedEngineDevData.ts` 28, `source: 'typed'`).

Add a fake-model test that builds the thinker tools and asserts the tool names, the subagent names, and that a timeout returns the fallback brief with an empty presentation. Add Convex tests for "action threw after `running`" and "pending row older than the deadline." Keep the dev entrypoint off production data, or mark those messages so reflection ignores them.

### 11. A plan that failed validation can still be described as saved

**Severity:** medium

**Where:** `convex/reed.ts` 558–564; `convex/plannedSessions.ts` 39–58

The old completion path replaced the reply when a plan or swap payload was present and invalid. That branch is gone. What remains replaces the reply only when the assistant text matches `created|saved|changed|...` and the user text matches a shorten/swap/revise pattern. "Plan my week" does not match the second pattern. If `propose_plan` returns "Not saved" and the voice still says the session was created, that sentence is what gets stored. The opposite miss remains too: "can you shorten the warm-up" plus "I'd shorten the easy part" is enough to throw away a real coaching reply and store "I could not save that proposed change."

Tie the replacement to the tool result. If `propose_plan` or `propose_workout_swap` ran and failed, say so. If neither ran, leave the prose alone.

### 12. Reflection skips people, and a failed pass is recorded as done

**Severity:** medium

**Where:** `convex/reedCoachingMemory.ts` 17–31 and 210–217; `convex/reedCoachingMemoryAgent.ts` 13–24 and 42–46

The cron loads the 25 newest messages in the window and the 25 newest ended sessions, globally, then caps the union at 25 profiles. One busy person can fill the message take. Everyone else in that 12-hour window waits for a later run whose window no longer contains their messages. This query predates the rewrite. The new `reflect` path is what now writes the mental model, journeys, and notes, and it still starts here.

On a model error, `saveReconciliationFailure` stores the source fingerprint. The next pass returns immediately when the fingerprint matches (`reedCoachingMemoryAgent.ts` 45–46), so a transient failure is treated as "already reflected" until some new message changes the hash. Journeys are written even when the model says the picture did not change (`62–71`), so a muddled pass still rewrites them. The fingerprint itself is a 32-bit hash (`86–91`).

Page profiles that actually changed, and leave the fingerprint unset when the pass fails so the next cron tries again. Apply journey writes only when the model changed them, matched by slug.

### 13. "Started heavy and faded" compares a deadlift to a curl

**Severity:** medium

**Where:** `reed-engine/analysis/training.ts` 87–127

Within a session, every working set is one list. The headline `sessionsWhereHeaviestSetCameInFirstThird` is the set with the largest `loadKg` anywhere in that list. A 20 kg curl after a 180 kg deadlift can never win, so the percentage tracks exercise order, not fatigue. The per-exercise relative-load buckets underneath are the number that means something. The skill `history-analysis` tells Reed to use this analysis when he wonders whether someone starts heavy and fades, and the prompt tells him to trust the tool's numbers.

Report the relative-load trend, per exercise, and drop the cross-exercise "heaviest set" percentage.

### 14. A commitment's due date moves a day for timezones ahead of UTC

**Severity:** low

**Where:** `reed-engine/tools/memory.ts` 11; `reed-engine/prompts/context.ts` 56

`due` is parsed as noon UTC. `renderMemory` prints it in the person's zone. In New Zealand (UTC+12 or +13) noon UTC is the next calendar date, so a promise for "Friday" is shown and followed up as Saturday. Store the date as a calendar day, and format that day without converting through an instant.

## What's solid

The engine is a TypeScript package with ports, and Convex is one host. That is the right seam if this is later exposed over MCP. Profile scoping on the data queries is real. Plans and swaps still go through `prepareChatPlan` and `prepareSessionAction`, and a saved proposal still waits for a tap. `calculate` is an actual expression evaluator. Generated UI is parsed, sanitized again on write, and sanitized again on the client; unknown nodes are dropped, and that part is tested. Outreach stays silent when the model never records a decision. Tool failures go back to the model as text instead of failing the turn. `CHARACTER.md` as the one place Reed is defined, with a test that the bundle is fresh, is the right edit point.

## Verdict

I would not ship this loop. The shape of the package is right, and the rules that keep a plan behind a tap survived the rewrite. The failures are in the run itself: a killed action locks the chat, a killed job fills the queue for good, a long history is read from the wrong end, and the stock Deep Agent subagent can write notes and proposals without Reed's instructions. The character file is ahead of the behavior wired around it. Fix the action lifecycle, the scan direction, and the agent tool list before adding skills or another surface.
