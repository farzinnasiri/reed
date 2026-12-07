# Reed state machines

Audit of the machines the app actually runs. The five issues at the bottom were reachable; the tables describe the machines after those fixes.

A machine is explicit when a stored field is a closed set of statuses. It is implicit when the status is derived from several fields, or when it lives only in the client. Convex serializes two mutations that read and write the same document, so a check-then-write inside one mutation is safe. A claim that commits in one mutation and finishes in a later action is not: the action can be killed by a deploy or a crash after the claim, and the code says so for replies and jobs (`convex/reedEngineBudget.ts`). Those two machines schedule an expiry. Outbound messages, notification intents, and outreach reviews do not. Their next cron takes a claim older than 11 minutes (`convex/actionLease.ts`), and a completion no-ops unless it still holds that claim.

## How to read a table

`→` is a transition the code writes. A guard is the check that must pass first. "Same mutation" means Convex will retry the loser. "Later action" means the claim is already committed before the work runs.

---

## 1. Live session

Stored on `liveSessions`. One active session per profile is the invariant `getActiveSession` enforces with `.unique()` after every create path reads that index (`convex/workout/sessions.ts`, `convex/plannedSessions.ts`). Two creates of the same profile conflict and retry.

| Status | Meaning | Required companions |
| --- | --- | --- |
| `active` | The open workout | `endedAt` unset. `activeProcess` is null, rest, or live cardio |
| `ended` | Kept in history | `endedAt` set. `activeProcess` cleared |

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `active` | No active row for this profile | `start`, `getOrCreateActiveSession`, `startPlannedSession` |
| `active` | `ended` | At least one exercise, and a planned session has at least one log. A running live-cardio clock is written as that log first | `finishSession` |
| `active` | deleted | No exercises, or a planned session with no log and no running live cardio | `finishSession` empty branch |
| `ended` | deleted | Owned, ended, under the size cap | `deleteEndedSession` |

`activeProcess` is a second machine on the same row:

| Process | Meaning |
| --- | --- |
| `null` | No rest and no live tracker |
| `rest` | Timer for `sessionExerciseId`, with `isRunning`, `startedAt`, `remainingSeconds` |
| `live_cardio` | Clock for `sessionExerciseId`, with `isRunning`, `lastResumedAt`, `elapsedSeconds`, `trackedMetrics` |

Rest and live cardio are mutually exclusive because the column holds one value. `removeExercise` clears the process when it points at the removed exercise. `finishLiveCardio` and `finishSession` both write the running live-cardio set, then clear the process. The set's duration is capped at the recipe maximum; the session's start and end keep the real span. Rest is cleared without writing anything. The set underneath it is already stored, so an uncommitted rest is dropped.

The exercise card (`idle | capture | rest | logged | live_tracking`) is derived in `buildCurrentLiveSessionState`. It is not stored. A live-cardio row wins over rest, which wins over capture.

Client navigation (`components/workout/use-workout-navigation.ts`, `workout-surface.tsx`) is a separate machine: `history | active | past-session`, and inside an active session `timeline | exercise`. Back on the exercise page returns to the timeline without touching `activeProcess`. Finish is on the timeline strip and in the session panel, including while a tracker is running.

## 2. Planned session

Stored on `plannedSessions.status`: `ready | started | completed | dismissed`.

`ready` has no `liveSessionId`. `started` has one, and that session is still active. `completed` keeps `liveSessionId` so the card can open the summary. `dismissed` is terminal and hidden. `getPlannedSession` returns anything that is not dismissed.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `ready` | Chat plan validated, and an existing row must already be `ready` with the expected revision | `saveChatPlan` |
| `ready` | `dismissed` | Owner | `dismissPlannedSession` |
| `ready` | `started` | Revision matches, no other active session, exercises still valid | `startPlannedSession` |
| `started` | `started` | The linked session is still `active` | `startPlannedSession` short-circuit |
| `started` | `completed` | Finish logged at least one set, and `liveSessionId` still matches. Or a start finds the linked session is not active | `finishSession`, `startPlannedSession` |
| `started` | `ready` | Finish with no performed log, and `liveSessionId` still matches | `finishSession` empty branch |
| `started` or `completed` | `dismissed` | Delete of the session this plan points at | `deleteEndedSession` |

`completed` refuses another start. The card says "in progress" while the linked session is the active one, and "Done" after that. A row left `started` by an older finish is corrected the next time someone starts it.

`dismissPlannedSession` ignores a started plan. A started plan cannot be revised: `prepareChatPlan` requires `ready`.

## 3. Training goal

Stored on `trainingTargets.status`: `active | completed | missed | archived`.

The timestamps (`completedAt`, `missedAt`, `archivedAt`) and `completionSource` (`verified | manual`) are a second record of the same fact. They are not always cleared together.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `active` | Input validates. Evaluation may move it before the mutation returns | `create` |
| `active` | `completed` | Logs meet the threshold, or the person marks it. `completeManually` no-ops for every other status | `evaluateTarget`, `completeManually` |
| `active` | `missed` | Not complete and `now` is past the effective end | `evaluateTarget` |
| `completed` (verified) | `active` | Cited logs are gone and the window is still open | `refreshAfterSessionDeleted` |
| `completed` (verified) | `missed` | Cited logs are gone and the window has closed | same |
| `completed` (manual) | — | Evaluation returns the row unchanged | `evaluateTarget` |
| `missed` | — | Evaluation returns the row unchanged. The card does not offer Recompute | `recompute` |
| any except `archived` | `archived` | Already archived is a no-op and does not move `archivedAt` | `archive` |

Visible lists select by `status`, not by `archivedAt`. `completeManually` will not turn an archived row into `completed`, which is what used to put it back on the list.

## 4. Reed reply

Stored on `reedMessages` for `role: assistant` and `source: system`: `pending | sent | failed`, plus optional `attempt` and `replyRecovery` (`retrying | backup`).

Invariant: only `pending` accepts a completion for the matching `attempt`. A late result from an older attempt is discarded. User messages are inserted as `sent`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `pending` attempt 1 | New turn. Same `clientNonce` returns the existing user row and does not start another assistant | `startTurn` |
| `pending` | `sent` | Same attempt, still pending. Effects commit in this mutation or not at all | `completeAssistantMessage` |
| `pending` | `failed` | Same attempt, or the caller omitted `attempt` | `failAssistantMessage`, `expireAssistantReply` |
| `failed` | `pending` next attempt | Clears comparison, widgets, and recovery | `retryAssistantMessage` |
| `pending` | `pending` | Recovery phase only. Does not check `attempt` | `markAssistantRecovery` |

Expiry is scheduled at `budget + 90s` (`chat` 240s, `workout` 100s, `intake` 480s). That is the pattern the delivery machines are missing. `markAssistantRecovery` can stamp `replyRecovery` onto a newer pending attempt if the old action is still alive. It does not change `status`.

Comparison replies (`pending | sent | failed` per model) live on the same row. `finish` and `expire` check the attempt and the candidate's own status. They are allowed to land after the primary reply is already `sent`. That is intentional.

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

Delivery rows are a second machine: `ticket_ok | ticket_error` then, for `ticket_ok` only, `receipt_ok | receipt_error`. Receipt checks do not change the intent.

## 7. Outreach review

`outreachStates.status`: `active | processing | paused`.

| From | To | Guard | Where |
| --- | --- | --- | --- |
| — | `active` | One row per profile | `ensureScheduled` |
| `paused` | `paused` | `ensureScheduled` returns without writing | — |
| `processing`, lease live | `processing` | Profile save, device register, and onboarding leave it | `ensureScheduled` |
| `processing`, lease expired | `active` | Clears `claimedAt`. If `nextReviewAt` is still in the future, pulls it back to now | `ensureScheduled` |
| `active` and due, or `processing` with an expired lease | `processing` | Sets `claimedAt`. Does not move `nextReviewAt` | `claimDue` |
| `processing` | `active` | `claimedAt` matches. Success sets `nextReviewAt` to now plus the check-in interval (3, 7, or 10 days). Failure leaves `nextReviewAt` where it was, so the next hourly pass retries | `markCompleted`, `markFailed` |

`paused` is in the schema and is never written by this tree.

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

Journeys (`active | background | dormant | archived`) are written from the reflection output with no transition table. Any status may replace any status, including `archived` back to `active`.

Memory notes (`active | past | retired`):

| From | To | Guard |
| --- | --- | --- |
| — or allowed existing | `active` | A note the person retired stays retired unless the new draft's source is `user` and the writer is the turn. Reflection cannot revive it |
| `active` | `past` | `until` before today, a cap eviction of an inferred note, or an explicit "this used to be true" |
| `active` or `past` | `retired` | Not already retired. Reflection can retire only inferred notes it was allowed to touch |

`retiredBy: person` is the sticky case. `retiredBy` is cleared when a note becomes `active` again.

## 10. Chapters and threads

Threads: `active | archived`. `getOrCreateActiveThread` keeps a single active thread per profile. This tree never writes `archived` except in tests and dev fixtures. Chat history does not fork a new thread.

Chapters are open while `closedAt` is unset. `currentChapterId` on the thread points at the latest chapter even after it is closed.

| Event | Effect |
| --- | --- |
| Session start | Close the current chapter only if it is still open, then open a chapter bound to that session. An already-closed chapter is not rewritten |
| Session end, including an empty session that is then deleted | Close the current chapter if it is still open. Does not open the next one. `closedBySessionId` can point at a deleted session |
| Message after a gap, or after a closed chapter | Close the open chapter if needed, open a successor. The successor copies `closedByBoundary` onto its own `boundary` |

## 11. Session swap proposal

`reedSessionActions.status`: `pending | applied | rejected | expired`.

Created only when the actor flag is on, the person asked to swap, the exercise is unlogged, and `expectedRevision` matches `structureRevision`. Confirm re-checks inside the same mutation, then swaps and bumps the revision. A second confirm sees a non-pending row and returns it.

`getSessionAction` reports `expired` when `expiresAt` has passed but leaves the stored status `pending` until confirm or reject. That is a display lie, not a second writer. There is no sweeper; an unopened proposal stays `pending`.

## 12. Photos on a message

Attachment: `pending | analyzed | failed`. Analysis row: `analyzed | failed`, created by the first save.

`saveImageAnalysis` overwrites an existing analysis, including `analyzed` → `failed`. The reply's `attempt` is not stored on the photo. A vision call that outlives the reply expiry can write over the retry's reading. The vision deadline is 90s and the reply expiry is the budget plus 90s, so this window is the hung call, not the normal path.

## 13. Prompt versions

`reedPromptVersions.status`: `active | archived`. Publishing archives the previous active row for that key. Readers take the latest `active`.

## 14. Devices

`notificationDevices.enabled` is boolean, with `disableReason` (`device_not_registered | logout | permission_denied | replaced | user_disabled`). Register sets `enabled`. Logout and a rejected token set `enabled` false. The client lifecycle (`lib/push-device-lifecycle.ts`) queues register and disable on one promise chain so a late register cannot undo logout.

## 15. Dictation

Client only, journalled on device (`lib/speech/dictation-session.ts`).

Capture: `idle → starting → recording → finalizing → idle`.

Each clip: `saving → queued → transcribing → ready → delivered`, or `failed` (retryable), `overflow` (then `ready` once the text fits), or `discarded`. Resume moves `transcribing` back to `queued`. `blocked` is derived: not loaded, a save in flight, a storage error, capture not idle, or any clip not `delivered` or `discarded`.

## 16. Onboarding and home

Onboarding steps are a cursor over `buildSteps(draft)` (`components/onboarding/draft.ts`). The draft is memory until the completion mutation. Back and edit retarget the cursor. Skip is allowed only for notes, values, bodymap, sleep, day, week, and rhythm. Nothing is persisted per step, so a killed app loses the draft. That is local, not a stored invalid status.

Home mode (`chat | today`) is chosen once messages and presence have loaded (`use-home-mode.ts`). A send or "Chat history" enters `chat`. Back returns to `today`. A new coach note or an hour of silence, on focus or foreground, can move it to `today` again.

## 17. What was checked and is not a current bug

- Finishing a planned session that never logged a set puts the plan back to `ready`. It does not dismiss it (`finishSession`).
- Cardio duration goals read `metrics.time` when there is no side or shared duration (`effortDurationSeconds`). `sessionCount` and `trainingDays` both count local days.
- Two `start` calls, or `start` against `startPlannedSession`, both read the active-session index before inserting. Convex retries the second.
- Reply completion and job completion both no-op when the attempt or the lease has moved on.
- A swap confirm and a set log in overlapping mutations serialize on the session row because both patch it through `patchSessionStructure`.

---

## Fixed

These were reachable. The tables above are the behavior now.

1. Finishing a workout writes a running live-cardio set before it decides the session is empty. A plan whose only work is that run is kept and marked `completed`. The finish sheet does not call it a close while the tracker is on screen. Rest is still not settled on finish.
2. Outbound, push, and outreach claims expire after 11 minutes and are taken again by the same cron. Completion no-ops unless it holds the claim. Enqueue does not insert a second row for `sending`, `sent`, or `cancelled`, and a failed outbound retry keeps `reedMessageId`. A push Expo already accepted can go out twice if the result write died. `paused` is still never written.
3. Profile insight saves apply only for the generation that was scheduled, and only from `stale` or, for a success, `failed`. A reflection older than the stored evidence does not write. A failure at the same evidence does not replace a completed reflection. Two reflections of the same new evidence can still commit in either order.
4. `completeManually` only moves `active` to `completed`. Archive of an archived goal does not rewrite `archivedAt`. The goal card runs one of complete, archive, and recompute at a time, and does not offer recompute for a missed goal or a manual completion. Missed stays missed.
5. A performed plan becomes `completed` and keeps its session id. Start follows that link only while the session is active. A chapter's close is written once. The next session opens a new chapter instead of rewriting it. A plan left `started` by an older build is corrected when someone tries to start it again. The card already says "Done" for that row.
