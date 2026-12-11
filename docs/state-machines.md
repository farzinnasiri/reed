# Reed state machines

Audit of the machines the app actually runs. The five issues at the bottom were reachable; the tables describe the machines after those fixes.

A machine is explicit when a stored field is a closed set of statuses. It is implicit when the status is derived from several fields, or when it lives only in the client. Convex serializes two mutations that read and write the same document, so a check-then-write inside one mutation is safe. A claim that commits in one mutation and finishes in a later action is not: the action can be killed by a deploy or a crash after the claim, and the code says so for replies and jobs (`convex/reedEngineBudget.ts`). Those two machines schedule an expiry. Outbound messages and notification intents do not. Their next cron takes a claim older than 11 minutes (`convex/actionLease.ts`), and a completion no-ops unless it still holds that claim. The speaking gate takes no claim: the sweep moves `nextCheckAt` before the thinker runs, so a killed run waits for the next day, and the final gate check and the enqueue share one transaction.

## How to read a table

`→` is a transition the code writes. A guard is the check that must pass first. "Same mutation" means Convex will retry the loser. "Later action" means the claim is already committed before the work runs.

---

## 1. Live session

Stored on `liveSessions`. One active session per profile is the invariant `getActiveSession` enforces with `.unique()` after every create path reads that index (`convex/workout/rows.ts`, `convex/plannedSessions.ts`). Two creates of the same profile conflict and retry.

| Status | Meaning | Required companions |
| --- | --- | --- |
| `active` | The open workout | `endedAt` unset. `activeProcess` is null, rest, or live cardio |
| `ended` | Kept in history | `endedAt` set. `activeProcess` cleared |

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `active` | No active row for this profile | `getOrCreateActiveSession`, `repeatSession`, `startPlannedSession` |
| `active` | `ended` | At least one exercise, and a planned session has at least one log. A running live-cardio clock is written as that log first | `finishSession` |
| `active` | deleted | No exercises, or a planned session with no log and no running live cardio | `finishSession` empty branch |
| `active` | deleted | Asked for and confirmed, sets included. A plan it came from returns to `ready` | `discardSession` |
| `ended` | deleted | Owned, ended, under the size cap | `deleteEndedSession` |

`activeProcess` is a second machine on the same row:

| Process | Meaning |
| --- | --- |
| `null` | No rest and no live tracker |
| `rest` | Timer for `sessionExerciseId`, with `isRunning`, `startedAt`, `remainingSeconds` |
| `live_cardio` | Clock for `sessionExerciseId`, with `isRunning`, `lastResumedAt`, `elapsedSeconds`, `trackedMetrics` |

Rest and live cardio are mutually exclusive because the column holds one value. `removeExercise` clears the process when it points at the removed exercise. `finishLiveCardio` and `finishSession` both write the running live-cardio set, then clear the process. `cancelLiveCardio` clears the tracker and writes nothing. `deleteSet` ends the rest of the set it deletes. The set's duration is capped at the recipe maximum; the session's start and end keep the real span. When the logged sets add up to longer than that span (a match logged afterwards), finishing stores their total as `manualDurationSeconds`. Rest is cleared without writing anything. The set underneath it is already stored, so an uncommitted rest is dropped.

An ended session stays correctable: `updateSet`, `deleteSet` and `addSetToEndedSession` change its sets without moving when it happened or reopening it.

The phone is ahead of the backend while a workout runs. Its changes wait in an outbox on disk and reach the backend in order, each with the device, its place in line and when it was made; `workoutDevices.lastSeq` is the last one applied, so one sent twice counts once. What the screen shows is the backend's row plus the changes not yet applied. Transitions are dated when they were made, not when they arrived. They live in `domains/workout/workout-process.ts`, used on both sides.

The exercise card (`idle | capture | rest | logged | live_tracking`) is derived in `viewLiveWorkout` (`domains/workout/live-workout.ts`). It is not stored. A live-cardio row wins over rest, which wins over capture.

Client navigation (`components/workout/use-workout-navigation.ts`, `workout-surface.tsx`) is a separate machine: `history | active | past-session`, and inside an active session `timeline | exercise`. Back on the exercise page returns to the timeline without touching `activeProcess`. Finish is on the timeline strip and in the session panel, including while a tracker is running.

## 2. Planned session

Stored on `plannedSessions.status`: `ready | started | completed | dismissed | expired`.

`ready` has no `liveSessionId`. `started` has one, and that session is still active. `completed` keeps `liveSessionId` so the card can open the summary. `dismissed` is terminal and hidden. `expired` is terminal: the card still shows (captioned "expired") and cannot be started or revised. `getPlannedSession` returns anything that is not dismissed.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `ready` | Chat plan validated, and an existing row must already be `ready` with the expected revision | `saveChatPlan` |
| `ready` | `dismissed` | Owner | `dismissPlannedSession` |
| `ready` | `expired` | A scheduled plan once the owner's local today is after its `scheduledForAt` day; an unscheduled plan 7 days after its `updatedAt` | `expireStalePlans` (daily cron, 00:20 UTC) |
| `ready` | `started` | Revision matches, no other active session, exercises still valid | `startPlannedSession` |
| `started` | `started` | The linked session is still `active` | `startPlannedSession` short-circuit |
| `started` | `completed` | Finish logged at least one set, and `liveSessionId` still matches. Or a start finds the linked session is not active | `finishSession`, `startPlannedSession` |
| `started` | `ready` | Finish with no performed log, and `liveSessionId` still matches | `finishSession` empty branch |
| `started` or `completed` | `dismissed` | Delete of the session this plan points at | `deleteEndedSession` |

`completed` refuses another start. The card says "in progress" while the linked session is the active one, and "Done" after that. A row left `started` by an older finish is corrected the next time someone starts it.

`dismissPlannedSession` ignores a started plan. A started or expired plan cannot be revised: `prepareChatPlan` requires `ready`. The sweep reads ready rows by `by_status_and_scheduled_for_at_and_updated_at` (scheduled ones already past in UTC, unscheduled ones older than a week), 100 at a time, and decides each scheduled one on its owner's calendar; a plan for today in a western time zone stays `ready` until the next run. A full batch continues itself only while it expired something.

## 3. Training goal (removed)

`trainingTargets` was retired on 2026-12-08. A goal is now the number a journey tracks (`journeys.target`, §9) or a commitment that counts itself (`commitments.rule`, §18). Both are counted from the logs when read, so nothing has to be re-evaluated after a set is logged, edited or deleted. The dev rows were moved with `placeGoal` (`convex/goals.ts`): open outcome goals became journey numbers; open doses became counted commitments (a window over 90 days clipped to start that day); finished ones became resolved commitments.

## 4. Reed reply

Stored on `reedMessages` for `role: assistant` and `source: system`: `status` (`pending | sent | failed`), `attempt`, `replyRecovery` (`retrying | backup`), and while pending a `replyStage` (`reading | looking | writing`; absent = received) with `replyActivity` (the label the person sees). `answersFrom`/`answersThrough` are the createdAt range of the person's messages the reply answers; they stay on a failed reply so a retry answers the same messages. `holdingSentAt` marks the one holding line. `replyMode` (`fast | thinking`; absent on older rows = fast) is how much thought the reply gets, and `replyEscalated` marks a Fast reply whose thinking called `think_harder` and ran as Thinking from then on; both stay after the reply ends. The thread keeps `takenThrough` (the newest person message any reply has taken) and `historyFrom` (where the anchored history window starts). Code: `convex/reedReplies.ts`, `convex/reed.ts`, engine side `reed-engine/turns/reply-progress.ts`.

Invariants:
- At most one `pending` reply per thread (`by_thread_id_and_status`). Sending never waits for Reed: a message sent while a reply is pending is taken into it, or answered by a follow-up.
- A person message is answered by exactly one reply: replies take only messages after `takenThrough` and move it forward in the same mutation.
- Only `pending` accepts a completion for the matching `attempt`; effects commit with the completion or not at all. A late result from an older attempt is discarded.
- `writing` is one-way: after it, nothing is folded in and no holding line is sent.
- A sent or failed reply moves its `createdAt` to where it ended, after its holding line and anything said meanwhile. Holding lines and later bubbles carry `replyOf`. `isThinkingPrelude` (old preludes) relies on real replies having an `attempt` and these rows having `replyOf`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `pending` received, attempt 1 | New message and no pending reply in the thread. `replyMode` from the message (default `fast`). The run starts after `BURST_WINDOW_MS` (1.5 s). Same `clientNonce` returns the existing user row. A pending reply older than every budget is failed first | `startTurn` |
| — | (none) | A reply is already pending: the message waits for it (returns `assistantMessageId: null`). Its `replyMode` is ignored: the running reply keeps its mode | `startTurn` |
| received | `reading` | Same attempt. Takes the contiguous same-surface messages after `takenThrough` (up to 12), sets `answersFrom/Through`, `takenThrough` and `historyFrom`. Nothing to take: `failed` | `beginReply` |
| `reading`/`looking` | `looking` | Same attempt, not writing. A tool started (label from `activityLabel`), or the run began reading photos ("Looking at your photo") | `setReplyActivity` |
| `reading`/`looking` | same | Same attempt, not writing. Takes newer same-surface messages without photos into the reply (`answersThrough`, `takenThrough`) | `steerReply` (take) |
| `reading`/`looking` | `writing` | Same attempt, and nothing new to take (or the engine stopped taking, after two pick-ups) | `steerReply` (finish) |
| `reading`/`looking` | same, `replyEscalated: true` | Same attempt, `replyMode: fast`. The thinker called `think_harder`; the rest of the run uses the Thinking models, limits and deadline. The stage label is the tool's ("Thinking it through") | `escalateReply` |
| `reading`/`looking` | same, plus a sent holding line row | Same attempt, not writing, no holding line yet, 1–160 chars. Sent after ~8 s by the engine | `sendHoldingLine` |
| `pending` | `sent` | Same attempt. First bubble on the reply row, bubbles 2–3 inserted at `completedAt + i` with `replyOf`; card, chips and UI on the last bubble. Then a follow-up reply, in this reply's `replyMode`, for anything after `takenThrough` | `completeAssistantMessage` |
| `pending` | `failed` | Same attempt, or the caller omitted `attempt`. Keeps `answersFrom/Through`; then the same follow-up check | `failAssistantMessage`, `expireAssistantReply`, `pendingReply` (dead) |
| `failed` | `pending` next attempt | No other reply pending in the thread. Answers `answersFrom..answersThrough` again plus anything untaken; moves `createdAt` to now. Keeps `replyMode`, clears `replyEscalated` | `retryAssistantMessage` |
| `pending` | `pending` | Recovery phase only. Does not check `attempt` | `markAssistantRecovery` |

The run's budget depends on its mode (Fast: `chat` 240s, `workout` 100s, `intake` 480s; Thinking: 420s, 160s, 480s), and a Fast run that escalates gets the Thinking budget from then on. Expiry is therefore always scheduled at `burst + Thinking budget + 90s`, and a pending reply counts as dead only after the longest Thinking budget. `markAssistantRecovery` can stamp `replyRecovery` onto a newer pending attempt if the old action is still alive. It does not change `status`.

The app (`domains/reed/reply-flow.ts`) shows the stage as the line beside Reed (received "Reading", reading "Thinking", or "Thinking it through" when the reply is Thinking or escalated, looking the activity, writing "Writing"), never the pending row itself, and shows a reply's later bubbles one at a time. It treats a row with `replyOf` as a later bubble only when its reply is no longer pending and came before it; otherwise it is the holding line.

The history window: `beginReply` keeps `historyFrom` until more than 30 rows lie between it and the batch, then moves it to the 20th newest. The prompt's history therefore starts the same way for several turns in a row and its prefix caches. Replies scheduled before batches existed pass their `userMessageId`, and failed rows from then have no `answersFrom`; both fall back to that one message.

## 5. Engine job

`reedEngineJobs.status`: `queued | running | done | failed`, with `leaseUntil` while running.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `queued` | Open queued+running count is under the cap | `startJob` |
| `queued` | `running` | Claim once. Schedules `expireJob` at `leaseUntil` | `claimJob` |
| `running` | `done` | Still running. Posts one background message | `completeJob` |
| `queued` or `running` | `failed` | Posts one failure message | `failJob`, `expireJob` |
| `running` | `failed` | Lease has passed | `expireJob` |

A completion that loses the race with expiry retries, sees `failed`, and does not post a second message.

## 6. Outbound message and notification intent

Both use the same status set: `pending | sending | sent | failed | skipped | cancelled`.

Outbound (`convex/outboundMessages.ts`), driven by the one-minute cron:

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — or `pending`/`failed`/`skipped`, or `sending` whose claim has expired | `pending` | Same dedupe key. `reedMessageId` and `notificationIntentId` are kept. `sent`, `cancelled`, and a live `sending` row return the existing id | `enqueue` |
| `pending` | `cancelled` | — | `cancel` |
| `pending` or expired `sending` | `skipped` | Expired, or no channel | `claimDue` |
| `pending` or expired `sending` | `sending` | Sets `claimedAt` | `claimDue` |
| `sending` | `sent` | Status is still `sending` and `claimedAt` matches the worker | `markSent` |
| `sending` | `failed` | Same claim check. The `catch` in `sendDue` | `markFailed` |

`sendDue` posts the Reed chat before `markSent`. The insert is idempotent on `outbound:${id}`, and a failed retry does not clear `reedMessageId`, so that retry does not post a second chat. A push that Expo accepted and whose result write then died can be sent again when the claim expires. That duplicate is accepted. A cancelled intent is not revived.

Notification intents follow the same reuse and claim rules, with `lastAttemptAt` as the claim. Quiet-hours deferral and preference skips still apply when an expired claim is taken again. `recordSendResults` and `failIntentSend` no-op unless the intent is `sending` for that `lastAttemptAt`.

**Replying from a notification.** A push about one of Reed's chat messages (`data.reedMessageId`) carries a key that posts one message to that person's chat without a sign-in, because the phone may be locked and the app closed (`convex/notificationReplies.ts`). Only the key's hash is stored, on the intent (`replyKeyHash`); it is written at each send, lasts seven days, and needs the person to still have an enabled device. The message's nonce is `notification:<intent id>`, so a reply sent twice is one message. When the newest message from the person has that nonce, the finished (or failed) reply is enqueued as an intent of kind `answer` and sent at once (`convex/notificationAnswers.ts`): it ignores quiet hours, the daily limit and the minimum gap, and does not count toward them. On iOS the reply is sent by `modules/reed-reply`, which keeps it on the phone until the server has it; the app sends what is left when it opens (`lib/notification-replies.ts`). Android opens the app to send.

Delivery rows are a second machine: `ticket_ok | ticket_error` then, for `ticket_ok` only, `receipt_ok | receipt_error`. Receipt checks do not change the intent.

## 7. Speaking gate and attention budget

Reed speaking first. The rules are pure functions in `reed-engine/speaking-gate.ts`; `convex/speakingGate.ts` stores the state and `convex/speakingGateAgent.ts` (`onTrigger`) runs the thinker. Silence is the default outcome. This replaced the 3/7/10-day `outreachStates` poll, whose table was removed on 2026-12-08.

**Triggers.** `session_ended` (two minutes after `finishSession`); `experiment_ended`, when the daily commitment resolver closes an experiment that ran (§18), scheduled for the first half hour outside their quiet hours so the gate does not block it on the hour; and the hourly `sweep`, which looks at each `speakingBudgets` row once a day (`nextCheckAt`): the first of the month raises `season_boundary` (March, June, September, December) or `fresh_start`; seven days with no activity (chat, ended workout, quick log, onboarding) raises `quiet_week`, at most once per seven days after a quiet-week candidate was thought about. `evidence_recorded` is in the validator for M1 evidence and is not raised yet.

**Gate** (`evaluateGate`), first block wins. The same checks run before the thinker (`admit`, and in `sweep`) and again on its candidate (`recordDecision`), inside the transaction that enqueues, so two triggers cannot both send.

| Reason | Blocks when | Exempt |
| --- | --- | --- |
| `active_workout` | A live session is `active` | — |
| `quiet_hours` | Inside the person's notification quiet hours, else 22:00–07:30 local | `session_ended` |
| `silent_standby` | In standby, except one `fresh_start`/`season_boundary` line once 21 days have passed and none was sent this standby | — |
| `cooldown_active` | `now < cooldownUntil` | — |
| `budget_exhausted` | Sent in the last 7 days ≥ floor(`weeklyAllowance`) adjusted by volume (quiet −1, proactive +1, within 1–4) | — |
| `recent_conversation` | They wrote to Reed in the last 12 hours | `session_ended` |
| `low_value` | The thinker chose silence, or the kind is worth less than the threshold (commitment 3; goal drift, reward, post-workout 2; absence, reflection 1; threshold 1, quiet 2, +1 after an ignored message outside standby) | — |

Volume follows the Check-ins setting (0 quiet, 1 normal, 2 proactive). A sweep trigger held back by quiet hours is looked at again in an hour and is not logged.

**Budget** (`speakingBudgets`, one row per profile, created by `ensureBudget` on profile sync, onboarding and device registration, or by the first trigger):

| Event | Change | Where |
| --- | --- | --- |
| Sent (enqueued) | Appends the delivery time to `sentTimestamps` (last 14 days, at most 16). `cooldownUntil` = delivery + 48 h × 2^`consecutiveIgnored` (max ×4). In standby, sets `standbyPingSentAt` | `recordProactiveSent` in `recordDecision` |
| Replied or acted within 48 h of delivery | `consecutiveIgnored` = 0, `weeklyAllowance` + 0.5 (max 4), standby ends | `recordProactiveOutcome` via `recordUserReply` (`reed.startTurn`) and `recordUserAction` (`finishSession`, `quickLogs.log`) |
| Ignored (no reply or action 48 h after delivery) or dismissed | `consecutiveIgnored` + 1, `weeklyAllowance` − 1 (min 1), `cooldownUntil` ≥ last delivery + 48 h × 2^n. Reaching 2 enters standby (`standby`, `standbyEnteredAt`). An ignored standby line keeps standby with its line spent, so Reed stays silent until they return | `recordProactiveOutcome` via `expireUnansweredCandidates` |
| They write, train or log on their own | Standby ends and `consecutiveIgnored` = 0, with no tally of the silence | `recordUserInitiatedReturn` in the same paths |

Nothing produces `dismissed` yet; it is accepted for an in-app dismissal.

**Candidates** (`speakingCandidates.status`: `evaluated_silent | sent | suppressed_by_gate | failed`). Each row is written once, with the `gateReason` that decided it:

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `suppressed_by_gate` | Gate blocked before the thinker (not quiet hours from the sweep), or blocked the thinker's candidate | `admit`, `sweep`, `recordDecision` |
| — | `evaluated_silent` | The thinker chose not to send, or there was no snapshot | `recordDecision` |
| — | `failed` | The thinker threw | `recordDecision` |
| — | `sent` | Gate allowed; the outbound row is enqueued in the same transaction (source `speaking_gate`; post-workout keeps the `session-feedback:<session>` dedupe key) | `recordDecision` |
| `sent` | `failed` | Its outbound row ended `skipped`, `cancelled` or `failed`. `outcome` is cleared and the budget is not backed off | `expireUnansweredCandidates` |

`outcome` exists only on `sent` rows: `pending`, then `replied` or `acted` (activity within 48 h of the outbound row's `completedAt`) or `ignored` (48 h passed). A delayed message's window starts when it is delivered; one that would land in quiet hours is sent at decision time instead. The log keeps the newest 50 rows per profile and never drops a `pending` one.

## 8. Profile insight

`profileInsights.status`: `active | stale | failed`. One logical row per profile, found with `.first()`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `stale` | First refresh. `generation` starts at 1 | `markStaleForProfile` |
| `active`, `stale`, or `failed` | `stale` | New UTC day, session end, profile edit, or body edit. Bumps `generation` and schedules `generate` with it | `ensureFresh`, `markStale` |
| `stale` or `failed` | `active` | `generation` matches the save | `saveGenerated` |
| `stale` | `failed` | `generation` matches, and the row is still `stale`. A success is not marked failed afterwards | `saveFailed` |

## 9. Coaching memory

`reedCoachingMemoryStates.lastStatus`: `completed | failed`. Not a lock. `reconcileRecentlyChanged` (every 12 hours) and `reconcileProfileNow` can overlap. A result whose evidence is older than `lastSourceThroughAt` does not write. A failure at the same evidence does not replace a completed reflection. Two runs of newer evidence can still land in either order, and a failure does not roll journeys back. Journey status is still whatever the latest accepted reflection wrote.

Reflection reads the conversation and ended sessions since `lastSourceThroughAt`, then writes the consolidated tables below in one mutation (`saveReflection`): the watermark first, then, only if it moved, the person model, journeys and questions (through `applyQuestionDraft`; it never brings back an explanation that was ruled out), then beliefs. Its journey statuses arrive in the older vocabulary (`active | background | dormant | archived`) and are mapped with `journeyStatusFromLegacy`.

The legacy memory tables (`reedMemoryNotes`, `reedCoachMentalModels`, `reedCoachingJourneys`, `reedMemorySummaries`, `reedCoachStates`) were migrated into these on 2026-12-07 and removed on 2026-12-08 after a JSON export. Their history lives on as `beliefs` (summaries, coach states and the old profile insight as `past` beliefs with source `migrated`).

### Beliefs

`beliefs.status`: `active | past | retired | hypothesis | ruled_out`. One row per key. Replaces memory notes with the same rules. `hypothesis` and `ruled_out` belong to a question's explanations (below) and only `applyQuestionDraft` moves them; `writeBelief`, `retireBeliefByKey` and `removeByPerson` leave them alone.

| From | To | Guard |
| --- | --- | --- |
| — or allowed existing | `active` | A belief the person retired stays retired unless the new draft's source is `user` and the writer is the turn. Reflection cannot revive it. A person edit or confirm always applies and sets `editedByPerson` |
| `active` | `past` | `until` before today, a cap eviction of an inferred belief, or an explicit "this used to be true" |
| `active` or `past` | `retired` | Not already retired. Reflection can retire only inferred beliefs it was allowed to touch |

`retiredBy: person` is the sticky case. `retiredBy` is cleared when a belief becomes `active` again. Migrated summaries, coach states and profile insights are `past` beliefs with source `migrated`, found with recall.

### Questions

`questions.status`: `open | closed`. One row per key, written by a turn (`track_question`, saved with the reply by `applyQuestionDraft` in `convex/questions.ts`) or by the person on the Map (`ruleOutExplanation`, `confirmExplanation`, `removeQuestion`, which call `applyQuestionDraft` as the person). Every change runs through `reviseQuestion` (`reed-engine/questions.ts`) and is all or nothing: a change that no longer fits where the question stands is skipped whole.

The person's corrections stick, like `editedByPerson` on beliefs: a question they closed ("this was it") or took off the list has `editedByPerson`, and a turn that tries to reopen it is skipped (Reed opens a new key if it comes back). An explanation they ruled out has `editedByPerson` and `retiredBy: person`; the prompt shows it as "ruled out by them" and `reviseQuestion` refuses any change to it. Taking a question off the list closes it with the conclusion `REMOVED_BY_THEM`; the Map shows no receipt for it, and recall still finds it.

| From | To | Guard |
| --- | --- | --- |
| — | `open` | Has words (`ask`). Fewer than 5 other questions open. `openedOn` is the local day |
| `open` | `open` | Rewords, adds or changes explanations, or rules one out. At most 4 explanations live and 10 in all |
| `open` | `closed` | Has a conclusion. `held`, if given, must be a live explanation |
| `open` | `closed` | The person: "this was it" (held, conclusion in the explanation's words) or "take it off the list". Sets `editedByPerson` |
| `closed` | `open` | `ask` again, with room under the cap, and not closed by the person. Conclusion cleared, `openedOn` reset; explanations keep their states |

Its explanations are beliefs with `questionKey`, keyed `<question>--<explanation>`:

| From | To | Guard |
| --- | --- | --- |
| — | `hypothesis` | New key on an open question, with text and confidence. A key already used by any other belief is never taken over |
| `hypothesis` | `ruled_out` | `ruledOut` reason. Kept, shown under the question, found with recall |
| `ruled_out` | `hypothesis` | Any other change to it brings it back into play |
| `hypothesis` | `active` | The question closes with it as `held`: statement becomes the conclusion, `whatWouldChangeIt` cleared, `questionKey` kept. From then on an ordinary belief |

Untested explanations stay `hypothesis` when a question closes without them, and come back into play if it reopens. "This was it" from the person makes the belief `active` with source `user`, confidence `confident` and `editedByPerson`.

**Experiments.** A commitment with `experiment` (`{ question, explanation, check }`, keys plus what to check at the end) tests one live explanation. `readOpenQuestions` reads them per question (`by_profile_id_and_experiment_question`, newest 10) and shows, on live explanations only: `proposed` and `active` ones (with the counted progress), and resolved ones whose `resolvedAt` is at or after the explanation belief's `updatedAt`. The last is the result still to reckon with: it stays in the thinker's question section, whether or not the speaking gate let Reed bring it up first, until any change to that explanation (Reed's `track_question`, or the person ruling it out) moves `updatedAt` past it. Nothing else stores "reckoned".

`questions.skills` holds the skills a question was worked on with, newest first, at most 3. A turn that changes the question passes the skills read or open in that turn on the draft; `applyQuestionDraft` merges them in front of the ones it had. A skipped change leaves them. A later message that touches the open question opens them again (§11, active context). A question saved without any routes its own words instead.

### Journeys

`journeys.status`: `leading | supporting | seasonal | dormant | not_started | archived`, plus an optional `proposedStatus`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | any | New slug from reflection takes Reed's status. A journey the person adds starts `not_started` unless they pick one | `applyReflectionJourneys`, `createOrUpdateJourney` |
| any | any | Reflection, journey not edited by the person, and the change neither enters nor leaves `leading` | `applyReflectionJourneys` |
| any | same, with `proposedStatus` | Reflection wants a change into or out of `leading`, or any change to a journey the person edited | `applyReflectionJourneys` |
| any | `proposedStatus` | Person confirms. Sets `editedByPerson` | `confirmJourneyProposal` |
| any | same, proposal cleared | Person dismisses, or Reed's next reflection agrees with the current status. Dismiss sets `editedByPerson` | `dismissJourneyProposal`, `applyReflectionJourneys` |
| any | any | Person sets it. Clears the proposal, sets `editedByPerson` | `setJourneyStatus`, `createOrUpdateJourney` |

A reflection older than the stored evidence changes nothing (the `saveReconciliation` guard). A dismissed proposal can come back with the next reflection over new evidence.

A journey can track one number, `journeys.target`: a title, a `once` rule (domains/goals/target-evaluation.ts) and local `startsOn`/optional `endsOn` days. It has no status of its own. `journeyTargetProgress` counts the best qualifying log since `startsOn` (up to `endsOn`) when the Map, the Pulse or Reed's context reads it, and reports `reached` and `ended`. The person sets it (`setJourneyTarget`, counted from their today, replacing any earlier one, sets `editedByPerson`) or clears it (`clearJourneyTarget`). A weekly or total dose is refused there: that is a commitment.

### Person model

At most one `personModels` row per profile, created empty (`summary: ''`, `sourceRevision: 0`) by the first write that needs it (`ensurePersonModel`: a reflection or the person's edit). Reads treat a missing row as an empty picture. Reflection replaces `summary` (and bumps `sourceRevision`) only while `editedByPerson` is unset; any person edit sets it.

## 10. Evidence

`evidence.status`: `active | corrected | removed`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `active` | Saved with the reply that recorded it. The day is today or earlier and within 400 days | `applyTurnEffects` via `insertActivityEvidence` |
| `active` or `corrected` | `corrected` | Owner; a new day must not be in the future | `updateEvidence` |
| `active` or `corrected` | `removed` | Owner | `removeEvidence` |

| — | `active` (kind `probe`) | The person answered an open probe | `answerProbe` via `insertProbeEvidence` |

`active` and `corrected` activity evidence (kind `activity`) counts as active days and load (consistency, weekly load, momentum, the moment's state summary, summaries); `probe` evidence never does. `removed` is terminal and counts for nothing. A reply's `activity_evidence` card lists only evidence saved in that same mutation; with none saved, the card is dropped.

### Probes

`reedProbes.status`: `open | answered | dismissed`. A probe is evidence Reed asked for (`ask_probe`: `camera_markup`, `quick_test`, `choices`, `screenshot_import`, `map_link`).

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `open` | Saved in the mutation that completes the reply that asks (one per reply, keyed by `sourceMessageId`). `choices` needs 2-5 options, `quick_test` a spec. Not from background jobs or a timed-out turn | `applyTurnEffects` via `insertProbeForReply` |
| `open` | `answered` | Owner. Writes `probe` evidence and keeps its id and the answer as `responseSummary` | `answerProbe` |
| `open` | `dismissed` | Owner (Skip, or "Answer in chat"); `responseSummary` is the reason | `dismissProbe` |

`answered` and `dismissed` are terminal; the card collapses to a receipt. A reply's `probe` card points only at the probe saved with it; with none saved, the card is dropped. An answer the card sends also goes to Reed as the person's next message, so the next turn sees it.

## 11. Chapters and threads

Threads: `active | archived`. `getOrCreateActiveThread` keeps a single active thread per profile. This tree never writes `archived` except in tests and dev fixtures. Chat history does not fork a new thread.

Chapters are open while `closedAt` is unset. `currentChapterId` on the thread points at the latest chapter even after it is closed.

| Event | Effect |
| --- | --- |
| Session start | Close the current chapter only if it is still open, then open a chapter bound to that session. An already-closed chapter is not rewritten |
| Session end, including an empty session that is then deleted | Close the current chapter if it is still open. Does not open the next one. `closedBySessionId` can point at a deleted session |
| Message after a gap, or after a closed chapter | Close the open chapter if needed, open a successor. The successor copies `closedByBoundary` onto its own `boundary` |

### Active context and its skills

`reedThreads.activeContext` is the conversation's scratchpad (`reed-engine/active-context.ts`): topic, settled points, things still to ask, the mounted skills and the skills routed once. Each reply writes it whole; an empty one clears it. After 48 h without a reply it is ignored and starts fresh.

A skill is open in a turn's last message for one of four reasons (`planTurnSkills`, `reed-engine/skill-lifecycle.ts`). At most 3 are open, about 3,000 tokens together; the message's matches come first, then mounted skills by how recently they were relevant.

| Reason | Comes in when | Stays after the turn |
| --- | --- | --- |
| `hot` | It is mounted and the last reply was at most an hour ago | Yes, unless the topic changed or the thinker dropped it |
| `routed` | Their words match a route (`agents/skill-route.ts`), at most 2 | Only if the thinker read it, or the router matched it earlier in this hot conversation (`routedOnce`) |
| `question` | The message shares a word with an open question, its explanations or what it ruled out | Yes, while the conversation is hot |
| `commitment` | The message shares a word with an active commitment | Yes, while the conversation is hot |

A skill the thinker reads with `read_skill` is mounted as most recently relevant.

| Event | Effect on mounted skills |
| --- | --- |
| A reply more than an hour after the last | Hot skills are not opened and so not kept; `routedOnce` is forgotten |
| `update_context` with `topicChanged` | Keeps only what the thinker read or this message opened; the scratchpad's lists reset |
| `update_context` with `dropSkills` | Those are unmounted |
| More than 3, or over the token budget | The least recently relevant are dropped |
| A turn that times out | Its `update_context` is abandoned; skills read and opened still count |

Mounted skills saved before 2026-12-10 carry `turnsLeft`; it is no longer written or read, and each thread loses it at its next reply.

## 12. Workout change proposal

`reedSessionActions.status`: `pending | applied | rejected | expired`.

`operation` is `swap` or `add`. Created only in reply to the person, with a workout in progress; a swap needs its exercise unlogged and without a timer. Nothing changes until they confirm, which re-checks inside the same mutation. A swap lasts 5 minutes and is refused once anything in the workout changed (`expectedRevision`); an add lasts two hours and only needs the same workout still in progress. An applied add keeps its new row as `sessionExerciseId`. A second confirm sees a non-pending row and returns it.

`getSessionAction` reports `expired` when `expiresAt` has passed but leaves the stored status `pending` until confirm or reject. That is a display lie, not a second writer. There is no sweeper; an unopened proposal stays `pending`.

## 13. Photos on a message

Attachment: `pending | analyzed | failed`. Analysis row: `analyzed | failed`, created by the first save.

`saveImageAnalysis` overwrites an existing analysis, including `analyzed` → `failed`. The reply's `attempt` is not stored on the photo. A vision call that outlives the reply expiry can write over the retry's reading. The vision deadline is 90s and the reply expiry is the budget plus 90s, so this window is the hung call, not the normal path.

## 14. Prompt versions

`reedPromptVersions.status`: `active | archived`. Publishing archives the previous active row for that key. Readers take the latest `active`.

## 15. Devices

`notificationDevices.enabled` is boolean, with `disableReason` (`device_not_registered | logout | permission_denied | replaced | user_disabled`). Register sets `enabled`. Logout and a rejected token set `enabled` false. The client lifecycle (`lib/push-device-lifecycle.ts`) queues register and disable on one promise chain so a late register cannot undo logout.

## 16. Dictation

Client only, journalled on device (`lib/speech/dictation-session.ts`).

Capture: `idle → starting → recording → finalizing → idle`.

Each clip: `saving → queued → transcribing → ready → delivered`, or `failed` (retryable), `overflow` (then `ready` once the text fits), or `discarded`. Resume moves `transcribing` back to `queued`. `blocked` is derived: not loaded, a save in flight, a storage error, capture not idle, or any clip not `delivered` or `discarded`.

## 17. Onboarding and home

Onboarding steps are a cursor over `buildSteps(draft)` (`components/onboarding/draft.ts`). The draft is memory until the completion mutation. Back and edit retarget the cursor. Skip is allowed only for notes, values, bodymap, sleep, day, week, and rhythm. Nothing is persisted per step, so a killed app loses the draft. That is local, not a stored invalid status.

Home mode (`chat | today`) is chosen once messages and presence have loaded (`use-home-mode.ts`). A send or "Chat history" enters `chat`. Back returns to `today`. A new coach note or an hour of silence, on focus or foreground, can move it to `today` again.

## 18. Commitments

`commitments.status`: `proposed | active | completed | partly | released`. The rules are pure functions in `reed-engine/commitments.ts`; `convex/commitments.ts` stores the rows. A commitment has a finish line, a dose, local `startsOn`/`endsOn` days (at most 90 days), an optional `targetCount`, and `reserveSkips` (0–5, default 2). At most two are `active` per profile. `completed`, `partly` and `released` are terminal and carry `resolutionSummary`, `resolvedAt` and `resolvedBy` (`auto | person`).

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `proposed` | Draft validates (real days, start ≤ end, ≤ 90 days, end not past, start within 90 days) | `createCommitment` |
| — | `active` | Same, after resolving the profile's ended rows, and fewer than two `active` | `createCommitment` |
| — | `proposed` | Reed's `propose_commitment` in a chat reply: same draft rules, fewer than three `proposed` waiting; saved with the reply as its `commitment` card, or the reply says it didn't save | `completeAssistantMessage` → `insertProposedCommitmentForReply` |
| `proposed` | `active` | End date not past, fewer than two `active` (same mutation). `active` again is a no-op | `acceptCommitment` |
| — | `active` | A count rule (daily, weekly or total; never `once`), today to `endsOn` (≤ 90 days), fewer than two `active`. `reserveSkips` 2, or 0 for a total | `createCountedCommitment` |
| `active` | `active` | `completedCount` + delta (1–20); `usedSkips` + 1 only while `usedSkips < reserveSkips`. Both append a dated entry to `log` (newest 120). `recordProgress` refuses a row with a `rule` | `recordProgress`, `useReserveSkip` |
| `active` | `completed` | `completeIfTargetMet` and the target is met (completed + used skips ≥ target with at least one done) | `recordProgress` |
| `active` | `completed` or `partly` | The person says so | `completeCommitment` |
| `proposed` or `active` | `released` | The person lets it go. `released` again is a no-op. A `proposed` one ("Not now") clears `experiment` | `releaseCommitment` |
| `active` | `completed`, `partly` or `released` | Their local today is after `endsOn`. With a target: met → `completed`, some done → `partly`, none → `released`. Without: any done → `completed`, none → `released` | `resolveExpiredForProfile` |
| `proposed` | `released` | Their local today is after `endsOn`. Clears `experiment` (it never ran) | `resolveExpiredForProfile` |

The resolver runs from the daily cron (`resolveExpiredCommitments`, 00:20 UTC). It reads `active` and `proposed` rows by `by_status_and_ends_on` with `endsOn` before the latest local day on Earth (UTC + 14 h), 100 at a time, and resolves each owner's rows on that owner's calendar. A row whose local day has not turned stays `active` until the next run, so a commitment in a western time zone can stay open for most of the day after its end; progress logged then still counts. `createCommitment` and `acceptCommitment` run the same resolver first so an ended commitment never holds a slot. A full batch continues itself only while it resolved something. Summaries are blame-free by construction (`summarizeResolution`). `leverUsed` is stored for Reed to learn from; nothing writes a lever belief automatically.

`experiment` (optional) makes it a test of an open question's explanation (§9, Experiments). It is set from Reed's `propose_commitment` (or `createCommitment`) only while that explanation is live on an open question; otherwise the commitment is saved without it. When the resolver closes an `active` experiment it schedules the `experiment_ended` speaking-gate trigger (§7), at most once per profile per run. A person closing it themselves raises no trigger: they are in the app, and the result waits on the question for the next conversation.

A commitment with a `rule` counts itself (`convex/countedProgress.ts`). While `proposed` or `active`, every read (`listMine`, `getById`, Reed's context, the Pulse) recounts it from the logs over its days: periods hit for a daily or weekly dose (`targetCount` is the number of periods), the running total for a total (`targetCount` is the threshold). Training days include activities they told Reed about (`evidence`). The stored `completedCount` is only the count at creation until it closes: the resolver, `completeCommitment` and `releaseCommitment` count it once more and write that count with the resolution, and it never changes after. Queries take the client's five-minute `now` (AGENTS.md invariant 10).

## 19. What was checked and is not a current bug

- Finishing a planned session that never logged a set puts the plan back to `ready`. It does not dismiss it (`finishSession`).
- Cardio duration goals read `metrics.time` when there is no side or shared duration (`effortDurationSeconds`). `sessionCount` and `trainingDays` both count local days.
- Two `start` calls, or `start` against `startPlannedSession`, both read the active-session index before inserting. Convex retries the second.
- Reply completion and job completion both no-op when the attempt or the lease has moved on.
- A swap confirm and a set log in overlapping mutations serialize on the session row because both patch it through `patchSessionStructure`.

---

## Fixed

These were reachable. The tables above are the behavior now.

1. Finishing a workout writes a running live-cardio set before it decides the session is empty. A plan whose only work is that run is kept and marked `completed`. The finish sheet does not call it a close while the tracker is on screen. Rest is still not settled on finish.
2. Outbound and push claims expire after 11 minutes and are taken again by the same cron. Completion no-ops unless it holds the claim. Enqueue does not insert a second row for `sending`, `sent`, or `cancelled`, and a failed outbound retry keeps `reedMessageId`. A push Expo already accepted can go out twice if the result write died.
3. Profile insight saves apply only for the generation that was scheduled, and only from `stale` or, for a success, `failed`. A reflection older than the stored evidence does not write. A failure at the same evidence does not replace a completed reflection. Two reflections of the same new evidence can still commit in either order.
4. `completeManually` only moves `active` to `completed`. Archive of an archived goal does not rewrite `archivedAt`. The goal card runs one of complete, archive, and recompute at a time, and does not offer recompute for a missed goal or a manual completion. Missed stays missed.
5. A performed plan becomes `completed` and keeps its session id. Start follows that link only while the session is active. A chapter's close is written once. The next session opens a new chapter instead of rewriting it. A plan left `started` by an older build is corrected when someone tries to start it again. The card already says "Done" for that row.
