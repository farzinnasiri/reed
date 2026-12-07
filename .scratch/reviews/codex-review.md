# Reed engine review

Reviewed on 2026-10-12 against `HEAD` `1be2510`, including the untracked engine and host files. Findings are ranked by importance. The working tree changed during the review; references below reflect the files inspected before writing this report.

The useful foundations are real: the engine has plain host ports, profile ownership remains enforced in the data and proposal paths, plan targets reuse existing business validation, and generated UI has a small, bounded component catalog. Keeping the thinker separate from the voice is a reasonable product choice. The problems below concern what happens across those boundaries, especially when work fails or overlaps.

## 1. Background jobs can exceed the action deadline and permanently consume their slots

Severity: high. Where: [thinker.ts:23-24](/Users/farzin/MyProjects/reed/reed-engine/agents/thinker.ts:23), [resilience.ts:22-62](/Users/farzin/MyProjects/reed/reed-engine/models/resilience.ts:22), [reedEngine.ts:261-298](/Users/farzin/MyProjects/reed/convex/reedEngine.ts:261), [reedEngineWrites.ts:123-134](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:123).

The eight-minute budget covers only thinking. Voice then gets three primary attempts and one backup, each allowing 90 seconds, so the job can require over 14 minutes inside the documented ten-minute Convex action limit. A platform termination cannot be repaired by this action's `catch`; the job stays `running`, and three such jobs exhaust the person's allowance permanently. The advertised 60-second workout budget likewise excludes voice, image analysis and compaction.

Use one deadline for the complete operation, reserving time for voice and persistence. Give running jobs an expiring claim and recovery path; use durable continuation only for work that genuinely needs to exceed the action limit.

## 2. Failed replies leave saved plans behind, and retries can duplicate them

Severity: high. Where: [reedEngineWrites.ts:90-119](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:90), [coach-turn.ts:49-70](/Users/farzin/MyProjects/reed/reed-engine/turns/coach-turn.ts:49), [reed.ts:669-687](/Users/farzin/MyProjects/reed/convex/reed.ts:669).

Proposal tools commit immediately, before voice generation and message completion. If voice fails, a new plan remains ready or an existing plan remains revised, but its reply has no card; retrying the same turn can save another plan because proposal creation has no turn-level idempotency. I reproduced two ready plans for the same assistant message while that message remained failed and had no widget. Previously, plan persistence and reply completion shared a transaction.

Keep proposals as validated drafts until reply completion, or give them a durable, idempotent identity tied to the turn and reattach the saved result on retry. Also reject writes from failed or completed attempts.

## 3. Existing telemetry configuration now enables unredacted coaching traces

Severity: high. Where: [tracer.ts:25-44](/Users/farzin/MyProjects/reed/reed-engine/tracing/tracer.ts:25), [reedEngine.ts:278](/Users/farzin/MyProjects/reed/convex/reedEngine.ts:278), [resilience.ts:107-111](/Users/farzin/MyProjects/reed/reed-engine/models/resilience.ts:107).

Merely having `POSTHOG_PROJECT_TOKEN`, already used for operational events, now captures model inputs, outputs and tool state with privacy mode off by default. The installed callback records the full prompt, including health notes, private mental models and conversation text, against the profile ID. The new job log also prints the private brief directly, bypassing trace privacy mode; truncating provider error messages to 200 characters is not redaction.

Default to content-free traces and explicitly opt into sensitive-content debugging with a defined retention/access policy. Remove brief logging and use safe error metadata regardless of the tracing setting.

## 4. Background reflection can undo a user's correction or forget request

Severity: high. Where: [reedEngineWrites.ts:35-60](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:35), [reedEngineWrites.ts:173-193](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:173), [reedCoachingMemoryAgent.ts:51-70](/Users/farzin/MyProjects/reed/convex/reedCoachingMemoryAgent.ts:51).

A reflection reads memory, spends time calling a model, then overwrites notes without checking whether newer evidence changed them. `writeNote` unconditionally sets `status: 'active'` and removes the retirement reason. I reproduced a retired health note becoming active again when an older reflection finished; the same race can restore an old injury or overwrite the person's preferred coaching style.

Carry the read revision or evidence watermark into note writes and reject stale changes. Preserve explicit user corrections and retirement tombstones so background inference cannot silently reverse them.

## 5. The supposedly disabled subagents include a generic agent with write tools

Severity: high. Where: [thinker.ts:55-68](/Users/farzin/MyProjects/reed/reed-engine/agents/thinker.ts:55), [coach-turn.ts:39-55](/Users/farzin/MyProjects/reed/reed-engine/turns/coach-turn.ts:39).

In installed Deep Agents 1.14.2, `subagents: []` still adds `general-purpose`. I verified that the resulting model request exposes `task` with that agent available, and its prompt does not contain the parent's Reed character/context. It inherits the supplied tools, including note writes and background-job creation on chat/workout turns, so an unintended generic assistant can make coaching decisions and writes even in the supposedly delegation-free workout flow.

Explicitly disable the default general-purpose agent through the supported middleware/profile configuration. Assert the effective tool and subagent inventory for each surface instead of assuming an empty configuration array removes framework defaults.

## 6. Model and tool budgets do not cover delegated work

Severity: high. Where: [thinker.ts:64-67](/Users/farzin/MyProjects/reed/reed-engine/agents/thinker.ts:64), [subagents.ts:20-23](/Users/farzin/MyProjects/reed/reed-engine/agents/subagents.ts:20), [subagents.ts:39-41](/Users/farzin/MyProjects/reed/reed-engine/agents/subagents.ts:39).

The limit middleware belongs to the parent graph; the specialist agents receive only resilience middleware. A mocked run with a two-model-call, one-tool-call limit successfully made five model calls and three tool calls through one analyst delegation. The returned `toolCalls` recorded only `task`, so the engine's own turn telemetry also understated the work. Retries and the model inside `web_search` need accounting too.

Share a per-turn budget across parent, specialists, retries and nested model tools, with explicit output-token limits. Count work at invocation time rather than reconstructing only parent calls from the final transcript.

## 7. Timeout handling promises a follow-up that nobody will perform

Severity: high. Where: [thinker.ts:85-97](/Users/farzin/MyProjects/reed/reed-engine/agents/thinker.ts:85), [coach-turn.ts:62-73](/Users/farzin/MyProjects/reed/reed-engine/turns/coach-turn.ts:62), [coach-turn.ts:104-113](/Users/farzin/MyProjects/reed/reed-engine/turns/coach-turn.ts:104), [reedEngine.ts:287](/Users/farzin/MyProjects/reed/convex/reedEngine.ts:287).

On timeout, the brief explicitly tells voice to say Reed will investigate and come back, but neither turn function schedules a continuation. A background job can therefore time out, post another promise and be marked `done`. This is a failure of the core coaching contract, even when every network request and database write succeeds.

Propagate an explicit incomplete outcome to the host. Promise a later result only after a continuation was actually scheduled; otherwise provide an honest timeout response without a future commitment.

## 8. Account deletion leaves the new health notes and job briefs behind

Severity: high. Where: [schema.ts:390-424](/Users/farzin/MyProjects/reed/convex/schema.ts:390), [profiles.ts:403-424](/Users/farzin/MyProjects/reed/convex/profiles.ts:403), [you-sheet.tsx:115-120](/Users/farzin/MyProjects/reed/components/home/you-sheet.tsx:115).

The shipped permanent-delete action removes the profile and several profile tables, but never deletes `reedMemoryNotes` or `reedEngineJobs`, and does not cancel running engine work. These new records can contain injuries, personal observations and research briefs after the person deletes their account. The deletion path was already incomplete for older coaching data; this change extends that existing hole to additional sensitive stores.

Include the new tables and outstanding jobs in account erasure, and prevent in-flight actions from recreating data after deletion. Add a deletion test containing active/retired notes and queued/running jobs.

## 9. Generated answers can be silently discarded while the UI says they were sent

Severity: medium. Where: [generated-ui.tsx:54-60](/Users/farzin/MyProjects/reed/components/reed/widgets/generated-ui.tsx:54), [generated-ui.tsx:84-90](/Users/farzin/MyProjects/reed/components/reed/widgets/generated-ui.tsx:84), [registry.tsx:21](/Users/farzin/MyProjects/reed/components/reed/widgets/registry.tsx:21), [use-reed-conversation.ts:149-161](/Users/farzin/MyProjects/reed/components/reed/use-reed-conversation.ts:149).

Choices and scales mark themselves chosen/sent before calling a `void` callback, with no pending-turn guard. The actual send path returns `false` while a reply is pending. Tapping an older widget, or answering a second control while the first answer is processing, can therefore consume the control without sending any message.

Expose conversation availability and the send result to generated controls. Mark an answer sent only after the send path accepts it, and leave rejected answers usable.

## 10. Generated UI is missing from the next turn's conversation

Severity: medium. Where: [generated-ui.tsx:60](/Users/farzin/MyProjects/reed/components/reed/widgets/generated-ui.tsx:60), [reedEngine.ts:163](/Users/farzin/MyProjects/reed/convex/reedEngine.ts:163), [reedEngineData.ts:293](/Users/farzin/MyProjects/reed/convex/reedEngineData.ts:293), [presentation.ts:122-126](/Users/farzin/MyProjects/reed/reed-engine/tools/presentation.ts:122).

The app sends only a choice label such as "Yes" or "Dull ache", while both history adapters discard the generated question/UI. The voice attachment description even omits a Choices node's prompt. If the question was in the card rather than repeated in prose, or the person answers an older card, Reed has no reliable way to know what they answered; the same omission loses chart values when the person asks about "that number".

Keep a compact semantic description of generated content in conversation history. Tie an answer to its source message/control, or at minimum send its question together with the selected answer.

## 11. Pagination truncation removes the cursor needed to continue

Severity: medium. Where: [data.ts:13-17](/Users/farzin/MyProjects/reed/reed-engine/tools/data.ts:13), [reedEngineData.ts:147-161](/Users/farzin/MyProjects/reed/convex/reedEngineData.ts:147).

`toolOutput` slices serialized JSON at 14,000 characters, but `nextCursor` comes after the rows. A realistic 100-set page in a local reproduction serialized to 22,470 characters and lost its cursor. Worse, simply preserving the original page cursor would skip the rows removed from that page, so this undermines the promised ability to inspect long histories completely.

Size pages so every returned row and its cursor fit the tool budget, or keep the full page in an accessible scratch artifact and return a bounded reference. Never truncate a paginated envelope as arbitrary text.

## 12. Exercise-filtered analyses include unrelated sessions

Severity: medium. Where: [reedEngineData.ts:178-214](/Users/farzin/MyProjects/reed/convex/reedEngineData.ts:178).

The exercise constraint filters activity logs but not `sessionRows`; session timing, consistency and weekly session/minute counts then use all workouts while labeling the result with the requested exercise. With one squat session at 10:00 and one unrelated session at 18:00, a local `session_times` request for Squat reported two sessions and a typical start of 14:00. These deterministic-looking numbers can produce incorrect coaching conclusions.

Use a consistent exercise-specific cohort for supported metrics. For metrics without a meaningful exercise filter, reject that combination or explicitly return whole-training results without the exercise label.

## 13. Historical messages lose their dates before either model sees them

Severity: medium. Where: [thinker.ts:46-52](/Users/farzin/MyProjects/reed/reed-engine/agents/thinker.ts:46).

The engine carries `ConversationMessage.at`, but `toLangChainHistory` drops it. "My knee hurts today" from October 1 and October 12 produces identical history content, and a single `lastMessageAt` cannot recover the dates of earlier turns. The previous adapter included a local timestamp on each message; losing it is especially harmful for old symptoms, relative-date commitments and background reviews.

Render each historical message's local date/time or an equivalent explicit timestamp. Keep relative statements anchored to when the person made them.

## 14. Reflection silently deletes commitment due dates

Severity: medium. Where: [memory-turns.ts:23-30](/Users/farzin/MyProjects/reed/reed-engine/turns/memory-turns.ts:23), [reedEngineWrites.ts:41](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:41), [reedEngineWrites.ts:169-188](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:169).

Interactive `remember` can save `dueAt`, but reflection's note schema cannot return it. Re-saving an existing commitment through reflection therefore patches `dueAt: undefined`, deleting its date. I reproduced this with a dated running commitment and an otherwise unchanged note.

Preserve optional fields when an update omits them, and support explicit due-date changes/removal in reflection. Distinguish "not supplied" from "clear this field".

## 15. Saving a commitment does not arrange a timely check-in

Severity: medium. Where: [memory.ts:10-21](/Users/farzin/MyProjects/reed/reed-engine/tools/memory.ts:10), [reedEngineWrites.ts:30-54](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:30), [outreachState.ts:4-5](/Users/farzin/MyProjects/reed/convex/outreachState.ts:4), [outreachState.ts:51-57](/Users/farzin/MyProjects/reed/convex/outreachState.ts:51).

The new skills instruct Reed to save commitments and follow up, and outreach now supports `commitment_follow_up`, but saving a due date does not advance the next review or schedule anything. After a review, a profile is normally not eligible again for seven days, so "I'll train tomorrow" may not be considered until next week. The hourly cron does not make individual profiles hourly candidates.

Use the earliest outstanding commitment to schedule or advance that person's next review, respecting their outreach preferences. Keep completion/dismissal explicit so an old commitment does not cause repeated prompting.

## 16. Renaming a coaching journey creates a second active journey

Severity: medium. Where: [memory-turns.ts:16-22](/Users/farzin/MyProjects/reed/reed-engine/turns/memory-turns.ts:16), [reedEngineWrites.ts:184](/Users/farzin/MyProjects/reed/convex/reedEngineWrites.ts:184), [reedCoachingMemory.ts:161-183](/Users/farzin/MyProjects/reed/convex/reedCoachingMemory.ts:161).

Reflection no longer returns the existing journey slug; the host regenerates identity from the model's current title and upserts by that value. I reproduced "Running comeback" becoming "Return to running" and leaving both records active. Omitted journeys are not retired, so ordinary wording changes accumulate stale goals and eventually displace relevant ones from bounded retrieval.

Pass stable journey keys through the engine and require updates to reuse them. Treat renaming, creation and retirement as distinct operations.

## 17. Reactions on older messages no longer inform coaching

Severity: medium. Where: [reed.ts:491-498](/Users/farzin/MyProjects/reed/convex/reed.ts:491), [reedEngine.ts:155-167](/Users/farzin/MyProjects/reed/convex/reedEngine.ts:155).

`loadAssistantContext` still explicitly fetches fresh reactions on messages outside the recent-history window, but the new host discards `recentReactionSignals`. The previous engine included them. A person can reject an older piece of advice and receive another turn that never sees that feedback, weakening the claimed adaptation to how they want to be coached.

Carry those fresh feedback signals into the turn with the message they refer to. Test a reaction to a compacted message, not only reactions already present in recent history.

## 18. The tests do not exercise the replacement engine's defining behavior

Severity: medium. Where: [reed-engine.test.ts:1-96](/Users/farzin/MyProjects/reed/tests/reed-engine.test.ts:1), [planned-sessions.test.ts:392-434](/Users/farzin/MyProjects/reed/tests/planned-sessions.test.ts:392).

The added engine tests cover arithmetic, UI parsing, backoff helpers and asset freshness; none invokes `think`, `runCoachTurn`, `runBackgroundJob`, `runOutreachTurn` or `reflect`. The changed invalid-proposal test checks rejection at the tool mutation but no longer follows that rejection through final reply completion. Consequently all checked-in tests passed while the mocked integration runs above exposed broken budgets, duplicate writes and memory regressions; they also provide no evidence that the rebuilt coach pushes, disagrees or handles pain as intended.

Add a small offline suite with scripted model/tool responses covering complete turns and failure boundaries. Separately review a compact set of realistic coaching conversations for safety, disagreement, multi-sport tradeoffs and memory correction; a large evaluation platform is unnecessary.

## Validation

- Passed `npm run typecheck`, the engine's standalone TypeScript check, and the Convex TypeScript check using existing generated bindings.
- Passed all 57 tests in the offline Convex suite and the full `tests/**/*.test.ts` suite. The `npm test` wrapper hit the sandbox's IPC-socket restriction, so the same suite ran successfully with `node --import tsx --test --test-reporter=dot 'tests/**/*.test.ts'`.
- Ran disposable in-memory reproductions through existing handlers and mocked model transport. These verified delegation behavior, budget overrun, duplicate proposals, stale note resurrection, due-date deletion, journey duplication, cursor loss, exercise-filter leakage and timestamp loss. No real models or deployments were contacted.
- No install, code generation, deployment, live Convex calls or browser/native QA. No secret or env files were read. Only this review file was written by the reviewer.

## Overall verdict

I would not ship this version. The package boundary is worth keeping, but the core currently loses user intent, misaccounts for agent work and makes promises it cannot reliably finish. Fix execution budgets, transactional/idempotent writes, memory precedence and privacy first; then prove the coaching behavior with a few complete conversations before expanding the UI or adding MCP.
