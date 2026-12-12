# AGENTS.md

## Expo CLI and agent CLI

Read [docs/EXPO-AGENT.md](docs/EXPO-AGENT.md) for the agent workflow.
Expo CLI is the underlying SDK development tool; `@expo/agent-cli` adds
structured status/plans, package skills, local docs and runtime automation.
For agent work use the pinned Make entrypoints: `make agent-status`,
`make agent-plan PLATFORM=ios`, `make agent-start`, and
`make agent ARGS="help workflow"`. Refresh setup with `make agent-setup`
and dependency skills with `make agent-skills`.
The existing `make expo-dev`, `make expo-go`, `make dev`, checks and release
commands retain their roles. Follow this project's Make commands and environment,
build and delivery rules when using the generic Expo reference below.
`agent-start` only starts Metro for an installed client using EAS development
settings; it does not compile native code. `agent-plan` only reports a plan.
Do not execute `dev` or `smoke` plans that build, install tooling or start paid
EAS sessions without the corresponding explicit request. Runtime commands may
require a CLI-bound supported device; report that limitation rather than
starting a build to satisfy it.

The role of this file is to describe common mistakes and confusion points that agents might encounter as they work in the project. If you ever encounter something in the project that surprises you, please alert the developer working with you and indicate that this is the case in the agent MD file to help prevent future agents from having the same issue.

## Expo development workflow

Read [README.md](README.md) for the working flow and [docs/ios-testing.md](docs/ios-testing.md) for Reed's Apple setup. [docs/expo-development-template.md](docs/expo-development-template.md) contains reusable project fragments; its placeholder identifiers must never replace Reed's registered identities.

1. Default to `make expo-dev` for daily native work. It serves JavaScript through Metro to the installed **Reed Development** client on iOS or Android. `make dev` remains the browser workflow. Use `make expo-go` only for an explicitly chosen preview whose SDK and native modules are supported; Expo Go does not establish native SSO, notification or release readiness.
2. Build the development client once with `make ios-dev-client` or `make android-dev-client`, then reuse it. JavaScript, styles and worklet changes normally need Fast Refresh or reload. Changes to native dependencies, SDK, plugins, permissions, entitlements, schemes, icons or native config need a new EAS build and reinstall. Cache clearing is `make expo-dev-clean`, not a native rebuild.
3. For a standalone dev-backend Android app, use `make android-arm-dev`. For the iOS internal beta, use `make ios-testflight`; check it with `make ios-testflight-status`. Neither standalone path needs Metro or supports Fast Refresh. JavaScript-only changes reach them over the air with `make ios-update MESSAGE=...` (channels `testflight`, `android-dev`; see [docs/ota-updates.md](docs/ota-updates.md)); an update reaches only builds with the same native fingerprint. Native compilation stays on EAS; do not run `expo run:*`, local EAS builds, Xcode builds or install SDKs/emulators unless explicitly requested.
4. Keep build type, distribution, app identity and backend separate. `developmentClient: true` enables development tools. EAS `distribution: internal` is direct installation; TestFlight internal testing uses `distribution: store`. Reed's TestFlight Release binary deliberately uses EAS `development` and the permanent `com.oooflabs.reed` identity. `REED_APP_VARIANT` controls identity, not the backend. A public production release is separate authorized work.
5. Canonical native launch and development-client build commands use saved EAS `development` settings with `EXPO_NO_DOTENV=1`. They do not switch environments with `ENV=prod`. The owner runs `make eas-env-sync ENV=dev` on setup or public-config changes; agents never inspect local env files. Restart Metro after changing those settings. Keep auth, API URLs and backend issuer aligned. Native builds do not deploy backend functions.
6. Do not set `CI=1` on the local Metro server: Expo disables file watching and Fast Refresh in that mode. Use `EXPO_NO_DOTENV` to prevent local env loading. Keep the phone and server reachable; Portless applies to web only. `make ios-metro` aliases `make expo-dev`; the older `expo`/`expo-clean` targets retain the original local-env launcher for compatibility.
7. Validate behavior at the right level. Fast Refresh can preserve state; verify cold launch, sign-in, permissions and background/resume on the device and standalone beta. Browser tests and compiler tests cannot establish physical-device behavior. Preserve the worklet-boundary and native Skia-context regression checks when touching those paths.
8. Track delivery states separately: EAS build finished, upload finished, Apple processing finished, intended group/tester access, then device installation. A queued upload is pending. Retry a failed upload with its explicit successful build ID; do not rebuild a valid binary for an account/upload-only issue. Do not expand tester access or submit public/external review without authorization.
9. Confirm permanent bundle/package IDs before first registration, then preserve them. Development and store identities remain separate so both apps can coexist. Copy command/profile structure to other projects, replacing their own IDs, schemes, EAS project, Apple team/app IDs and private-key path. Never copy credentials or an existing app's registered identity.


## Where things are

- **Product:** `CONTEXT.md` (domain language), `DESIGN-PRINCIPLES.md` (read before product/UX discussion), `DESIGN.md` (tokens, motion, widgets; read before UI work; `prototypes/redesign/home.html` is its interactive mockup), `SOUL.md` (who Reed is; prepended to every engine prompt).
- **Direction:** `docs/plan.md` is the current plan. `docs/vision/opus.md` and `docs/vision/gemini.md` are two independent product visions it draws from. `docs/archive/` is history, not a plan.
- **AI engine:** `reed-engine/` (thinker, voice, tools, memory turns), hosted by `convex/reedEngine*.ts`; skills in `reed-skills/`; models in `docs/ai-models.md`. `docs/reed-behaviours.md` maps each coaching behaviour we want to the part of the harness that produces it and the evals that measure it; read it before adding a prompt line.
- **State machines:** `docs/state-machines.md` documents every status field and its legal transitions. Update it when you change one.
- **Issues/PRDs:** markdown under `.scratch/<feature-slug>/` (only `.md` files are tracked). See `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md`.
- Skills `/to-issues`, `/triage`, `/tdd` and `/diagnose` exist for those jobs; they do not auto-trigger.

## Invariants

1. Backend is Convex only. No Express, Fastify, Next.js API routes or separate Node API. Do not bypass Convex auth context; no `ConvexHttpClient` without token wiring.
2. All real app content is auth-gated. Unauthenticated users see only auth or config shells.
3. Expo is the only client, including the static web export on Vercel. Use `EXPO_PUBLIC_*` variables; `NEXT_PUBLIC_*` values configure nothing.
4. Android is the primary target; every screen must work at phone width.
5. Tokens (colour, type, radius, spacing) live in `design/system.ts` and are documented in `DESIGN.md`; add a token there first. Content surfaces are solid and dark; floating chrome may use subtle dark liquid glass via `GlassSurface` (`components/ui/glass-surface.tsx`, `expo-glass-effect`) with a calm dark fallback. No blur, shadows or light theme.
6. Motion lives in `design/motion.ts`, haptics in `design/haptics.ts`, sounds in `design/sounds.ts`. No per-screen springs or easing, raw `LayoutAnimation`, direct `expo-haptics` or sound calls in UI. Voice recording keeps its own `expo-audio` path.
7. Less chrome: no eyebrow + big title + subtitle formula, no pills or cards around every row. Containers only when they mean something.
8. One visible scene per level in `SignedInShell` and `WorkoutSurface`; no hand-rolled overlapping full-screen transitions.
9. An empty workout is never kept: zero exercises is deleted; a planned session with no logs is deleted and its plan returns to `ready`; an ad-hoc session with exercises but no sets is saved (it shows in history).
10. Time-dependent Convex queries (`home.getPulse`, `home.getTodayCards`, consistency, `reed.getPresence`) take a `now` rounded down to five minutes by the client (`components/home/use-five-minute-now.ts`). Never pass `Date.now()` or read the clock inside the query.
11. No orphan code, no speculative stored fields, no unbounded `collect()` scans on growing tables, validators at least as strict as runtime checks. API contract changes are called out.
12. Never read or commit env files (`.env*`); ask the owner. `convex/_generated/` stays out of git. `.kilo/`, Playwright output and scratch binaries are ignored.

## Traps (things that look wrong or will bite you)

### Bottom sheets (gorhom)
- A config with `duration` is treated as timing and ignores springs: `components/ui/reed-sheet.tsx` passes a plain damping/stiffness spring (`SHEET_SPRING`, `SHEET_EXIT_SPRING`).
- Open/close state lives in `components/ui/reed-sheet-lifecycle.ts` (tested in `tests/glass-and-sheets.test.ts`). It exists because of three gorhom behaviours: `dismiss()` after `onDismiss` leaves the modal stuck in DISMISSING (a later `present()` renders nothing); `present()` waits a frame, so a close in that frame is silently dropped and the sheet opens anyway; and `dismiss()` is a forced close that ignores a reopen and then reports `onDismiss`. `ReedSheet` therefore closes with `close()` (interruptible), holds an early close until the sheet shows, and replays a reopen instead of reporting a dismissal. Never call gorhom's `dismiss`/`close` directly; go through the ref or `open`. The scrim uses the same path (`pressBehavior="none"` plus a press layer). The permission presenter still queues its own early cancel; leave it.
- A closing animation can finish after the sheet reopened: check the current open state before unmounting in that callback.
- Start sheet content with `ReedSheetHeader`/`ReedSheetCloseButton` (`components/ui/reed-sheet-header.tsx`). Tests that mock `@/components/ui/reed-sheet` must mock `reed-sheet-header` too (see `tests/speech-notes.test.ts`).
- `expo-glass-effect` is a native module: a development client built before it was added has no `ExpoGlassEffect`, and importing it on iOS throws at load. `GlassSurface` requires it lazily on iOS inside a try; never import it at the top of a file. A rebuilt dev client is needed to see real glass.
- Its list hook crashes on web with more than two style entries: flatten content-container styles. Its web `BottomSheetView` is absolutely positioned; fixed sheets need an explicit viewport-derived height.
- `BottomSheetTextInput` throws on web blur: use `ReedSheetTextInput` (a test enforces it). Use `bareInputStyle` from `components/ui/focus.ts` for bare inputs (`outlineWidth: 0` does nothing on web).
- A sheet must not change height while open (re-layout mid-animation looks broken). Use one height and fade content, or several resting heights laid out at the tallest.
- The session strip and the home Pulse share one morph (`design/use-strip-morph.ts`) that also drives the stage recede. Anything else opening over a live session waits for the panel to close first; the duration editor is mounted beside the panel in `WorkoutSurface`, not inside it.
- The provider's portal host name is generated, so a plain `<Portal>` to `root` renders nothing; message actions use the `reed-message-actions` host. Keep the conversation/draft provider above `BottomSheetModalProvider`, and pass workout visibility and the mascot bridge into sheet content explicitly.

### The mascot portal
Reed is drawn once in a portal and placed by whichever "slot" claimed him.
- Slots release only the placement they made (`owner`); a new slot lays out before the old one's cleanup.
- Gate a route's mascot by route activity and clear its anchor on unmount, or a second mascot stays on screen.
- The portal does not inherit the stage recede; `SessionMascotProvider` passes it in.
- Today's hero is centered inside a flexible area. RN Web only reports resizes, so opening a card can move the hero without firing its own layout event. Derive the offset from the area and content heights plus the top inset. Avoid `measureInWindow` here because it reads animated positions back in and shakes.
- Decorative portal hosts use `style.pointerEvents: "none"` (RN Web drops `box-none` as a style value). Keep dock bounds narrow; an empty full-width row blocks taps on web.
- Breathing integrates frame deltas into `breathPhase`; never compute it from wall-clock time times a period (`tests/mascot-breath-continuity.test.ts`).
- The workout bridge maps drafting's `focused` to `watching` only when `presence.state !== 'thinking'`.

### Worklets and Skia
- Put worklet helpers above the worklets that call them (initialization order breaks on web).
- A nested `SharedValue.modify` callback needs an explicit `'worklet'` (`tests/mascot-worklet.test.ts`). The glow's pause-effect modifier too.
- Native Skia Canvas children cannot read React context: read `useReedTheme` above the Canvas and pass the palette in (`tests/native-glow-theme.test.ts`).

### React Native Web
- Ignores `maintainVisibleContentPosition`; the thread preserves its own row anchor while older pages load. Oversized SVG glows must be clipped or a hidden navigator scrolls sideways.
- `router.setParams({ x: undefined })` leaves the param; clear one-shot params with `router.replace`.
- No checked/selected ARIA from `accessibilityState`; the web `HapticPressable` supplies it. iPhone web haptics need a real tap on a native switch input; never a programmatic click.
- Number inputs keep a wide intrinsic size: constrain their width and keep the column's `minWidth: 0`.
- Nested Reanimated `layout` transitions scale text on web; `ExpandableWidget` measures and clips height instead.
- Previews can stop delivering animation frames while visible; measure rAF delivery before "fixing" a frozen animation. Thread positioning must not wait on `requestAnimationFrame`.
- Use `style.pointerEvents` and `boxShadow`, not the deprecated props.

### Chat thread and composer
- `FlatList.scrollToEnd()` uses the last item and footer: put mascot/composer clearance in `ListFooterComponent`. Only real drag/wheel/touch/keyboard intent stops following new rows; use the thread's `scrollToEnd` handle for Latest.
- History is one paginated subscription; chapters are visual, not separate lists. All loaded pages get reaction updates.
- iOS Fabric `TextInput` grows by intrinsic height with min/max bounds; Return is `submitBehavior="newline"`, `blurOnSubmit=false`. Don't restore an empty `InputAccessoryView`.
- Give the editor wrapper one owner for opacity. A Reanimated opacity of 1 overrides a static 0 even when the static style is last, exposing the editor behind the resting draft preview.
- Keyboard progress owns the composer's dismissal; extinguish the halo on blur before the frame changes. Drafts rest as a one-line preview.
- `fontVariant: ['tabular-nums']` does nothing on Android with Figtree: live numbers also need a fixed-width container.
- A reply's row moves: a sent or failed reply's `createdAt` jumps to where it ended (after its holding line and anything sent meanwhile), so key assistant rows by server id, never by position. At most one reply is pending per thread; `sendMessage` returns `assistantMessageId: null` when the message joined a running reply. Never block sending on a pending reply.
- `replyOf` means two things: a row *before* its reply's final `createdAt` is the holding line (an ordinary message); one *after* is a later bubble. `domains/reed/reply-flow.ts` (`markBubbles`) is the one place that tells them apart; later bubbles are paced client-side and get no haptic of their own.
- The presence line is the server's stage (`replyStage`/`replyActivity`), not authored copy; only recovery lines rotate.

### Workouts and data
- `listEndedSummaries` pages by `startedAt`; only the newest page is live. `useWorkoutHistory` dedupes by id and drops deleted ids.
- Active-session date edits use `recordedStartedAt`; finishing shifts session, set `loggedAt` and exercise `addedAt` together. Historical date edits shift the same evidence.
- Sports live in `domains/workout/sports-catalog.ts`. After changing that list, or teaching `mapCatalogRecipeKey` a new measurement, run `catalogAdditions:apply` on the deployment; it is safe to repeat.
- The metric wheel moves in steps, but a typed value can sit between two (22 kg on a 2.5 kg wheel): show and keep the real value, not the wheel's nearest.
- A workout can be deleted while one of its screens is open (discard): a live query about it returns null rather than throwing, or the screen crashes.
- Personal records need a strict value improvement; timestamps only break ties for evidence.
- Logging works without signal. Every change to a running workout goes through `dispatch` (`components/workout/workout-session-runtime.tsx`), never `useMutation`: `WorkoutOutbox` applies it on the phone (`applyWorkoutOp`), keeps it on disk and sends it in order with `sync`, which the server applies once (`convex/workout/sync.ts`). The reducer and the mutation in `convex/workout/live.ts` must do the same thing; a new change needs both plus a line in `convex/workout-sync.test.ts`. A row the phone made is known by `clientId` (`local-…`) everywhere until it syncs, so `session.sessionId` can be null and a timeline id may not be a row id: use `serverExerciseId` for queries.
- The exercise picker is local: `ExerciseCatalogProvider` keeps the shared list on the phone (a day old at most) and `searchExercises` (`domains/workout/exercise-search.ts`) searches it. Raise the number in its storage key when the shape of an exercise changes.
- A counted exercise (`count`, `count_time` recipes) stores its number under its own unit: `{ laps: 5, rpe: 7 }`. Recipe functions that list or check fields take the exercise's `countUnit`; pass it, or they expect a key called `count`.
- Reed's plans and workout changes go through `prescribe` (`convex/reedExercises.ts`), which starts from last time's numbers and answers in words Reed can act on; the proposal schemas are shared with the tools (`reed-engine/proposals.ts`). An exercise made in the same reply exists only as a draft until the reply is saved: pass the drafts to every check.
- `exerciseCatalog` rows with `ownerId` are one person's own. Anything that reads the catalog for a person filters with `canUseExercise`.
- Convex allows one `paginate()` per function. Deployed Convex prefix-matches only the final full-text search term (`convex-test` matches all).
- Catalog images use the original Storage asset with its white canvas; don't strip backgrounds. Session projections resolve URLs through catalog reads.
- Hevy imports group sessions by shared start/end time; an exercise can appear twice in one session. Keep missing measurements absent.
- `getRecordHighlights` looks back five years; journey snapshot records use 365 days from profile creation.
- `getForSession` returns `null` (not ended/not found) vs `undefined` (loading); the insights sheet shows both.
- Profile edits merge one field via `onboarding.updateField`; never resubmit a stale onboarding snapshot. App readiness needs `onboardingVersion === 2` and the completion timestamp.
- Goals are `journeys.target` (one number) and `commitments.rule` (a daily, weekly or total dose), counted from logs whenever they are read (`convex/countedProgress.ts`). Nothing stores progress to refresh after a set is logged, edited or deleted; a closed commitment keeps the count it closed with. A journey number counts from the day it was set, so an earlier best does not count. Weekly periods start on the local Monday of the start week, so a commitment started midweek has a short first week. Seeds create goals through `placeGoal` (`convex/goals.ts`). `trainingTargets` and the Goals page are gone.

### Convex
- `convex/_generated/` exists only after `pnpm exec convex codegen` or `convex dev` against a deployment. A fresh worktree has no env file, so codegen fails ("No CONVEX_DEPLOYMENT set"); copy `_generated/` from a checkout whose `convex/` modules match, and say so.
- A fresh worktree also lacks the gitignored `expo-env.d.ts` (`/// <reference types="expo/types" />`, written by `expo start`). Without it `pnpm run typecheck` fails on web-only types (`touchAction` styles, `hovered` on `PressableStateCallbackType`). Copy it from the main checkout; don't cast around it.
- `pnpm run convex:codegen` uploads for analysis but does not publish functions. Sync backend changes with `pnpm run convex:dev --once --env-file .env.dev` before QA.
- Removing a schema field needs widen, migrate, narrow: dev data may still hold the old field.
- A table removed from the schema leaves an empty shell on the deployment; the CLI cannot drop it, only the dashboard can.
- `@convex-dev/migrations` dry runs log whole documents (including message text); summarize, don't paste.
- `convex-test` omits `contentType` from stored blobs; tests must supply it. The root `tsconfig` excludes `convex/` (generated types); codegen typechecks it.
- `convex-test` pins `Date.now()` per transaction and, like a deployment, never reads at or before the last commit: under frozen fake timers a handler sees `NOW + 1` once two transactions have committed at `NOW`, and `vi.setSystemTime` to an earlier time is ignored inside handlers. Set the clock before the fixture runs, and move it forward for the action a test asserts the time of.

### Auth (Clerk)
- Clerk sign-in can succeed while Convex stays unauthenticated unless the instance has a `convex` JWT template and `CLERK_JWT_ISSUER_DOMAIN` matches. Wait for `useConvexAuth().isAuthenticated` before profile mutations.
- `@clerk/expo` v4's `useSSO` activates the session itself; don't copy examples that call `setActive`. Web uses `signIn.sso` with full-page redirects (mobile browsers block the popup).
- Login persistence is `session_settings` (30-day inactivity, rolling); `session.lifetime` is the 60-second token. Existing sessions keep their old expiry.
- Convex signs out for a moment whenever `fetchAccessToken` changes identity, and drops every query result. `lib/convex-clerk-auth.ts` keeps it stable and waits for a token instead of returning null; `useViewerSession` keeps the app mounted while offline. Don't go back to `convex/react-clerk`: unlocking the phone would rebuild the app and lose the rest timer.
- Six old dev profiles hold legacy auth ids with no Clerk user; preserve their data.

### AI engine
- Chat path: `reed.sendMessage` → `reedEngine.respond` → `reed-engine/turns/coach-turn.ts` (thinker, then voice).
- Models: see `docs/ai-models.md`. Everything goes through OpenRouter; the voice is Gemini 4 Hydrogen in Fast replies and Gemini 4 Neon in Thinking ones, each the other's backup (forbid em dashes in both), the rest GPT-6.1 Terra. Replies can be content blocks: read them with `textOf`.
- Fast and Thinking: the composer's switch sends `replyMode` with `reed.sendMessage`; the reply row keeps it (`replyMode`, `replyEscalated`). A Fast turn's thinker can call `think_harder` (`reed-engine/agents/escalation.ts`), which moves the rest of that turn to the Thinking models, limits and deadline. The reply's expiry always waits for the Thinking budget, since a Fast reply may escalate.
- The thinker's tools come in kits (`reed-engine/agents/tool-kits.ts`, engine README "Tool kits"): every model call carries the core plus the kits chosen in code for the moment (surface, photos, open skills, cues in their message and Reed's last one, kits used in the last three turns via `ActiveContext.kits`), and `load_tools` loads the rest mid-turn. The agent is built with every tool; `toolKitMiddleware` only filters `request.tools`, so a hidden tool that gets called still runs. A tool you add belongs to the core only if most turns need it; otherwise put it in a kit (and its cue). Keep the core's order stable: it is the cached prefix. A test that expects a kit tool in `boundTools[0]` needs a message that routes its kit.
- A thinker round is about six LangGraph steps (each middleware hook is a node), so the agent's `recursionLimit` must sit well above `modelCalls * 6`. At `modelCalls * 4 + 10` it overflowed around round 11 and failed the reply instead of ending at the round cap (`tests/reed-engine-turn.test.ts`, "a long turn with someone watching"). LangChain's call-limit middlewares read their options on every call, which is how escalation raises them mid-run.
- Talk to Reed without the app: `pnpm exec convex run reedEngineDev:converse '{"email":"...","message":"..."}'`. It writes to that person's chat and memory.
- Evals: `pnpm run evals` runs the real coach turn against the John and Alex snapshots offline (convex-test, no deployment) and writes `evals/runs/<time>-<label>/`; `--dry-run` needs no key, live runs need `OPENROUTER_API_KEY` in the environment. Compare runs with `pnpm run evals:diff <a> <b>`. See `evals/README.md`.
- `patches/convex-test@0.0.76.patch` makes convex-test rank full-text search like Convex (BM25); stock convex-test returns matches unranked, so `.take(1)` on a search picks the wrong row. Resolve an exercise name with `findExercise` (ranks exact name, alias, spelling, then what the person logs), never a bare search hit.
- Skills open in the last message, never the system prompt (`reed-engine/skill-lifecycle.ts`): hot ones stay while the conversation is hot (last reply at most an hour ago), the router (`agents/skill-route.ts`) opens up to two per message as a hint, and a message touching an open question or active commitment brings that situation's skills (`questions.skills`, newest first). At most 3, about 3,000 tokens. A routed skill stays only if the thinker reads it or the router matches it again while hot. `mountedSkills[].turnsLeft` on old threads is legacy and ignored. Skill renames: one line in `SKILL` in `skill-route.ts`; stored question skills with an old name are skipped (the question's own words are routed instead).
- Memory lives in `beliefs`, `questions`, `journeys`, `personModels`, `evidence` and `commitments` (`docs/state-machines.md` §9, §10, §18). Write it only through `convex/beliefs.ts`, `questions.ts`, `journeys.ts`, `personModels.ts`, `evidence.ts` and `commitments.ts`. A profile may have no `personModels` row yet: reads treat that as an empty picture and writes create it with `ensurePersonModel`. Questions Reed works out over weeks live in `questions` (`convex/questions.ts`, rules in `reed-engine/questions.ts`); their explanations are beliefs with `questionKey` and status `hypothesis` or `ruled_out`, keyed `<question>--<explanation>`. Those two statuses are not notes: every reader of "notes" queries `active` only, and `writeBelief`/`retireBeliefByKey`/`removeByPerson` skip them. Only `track_question` moves them, through `reviseQuestion` in both the tool and the save. Don't confuse questions with the scratchpad's `openQuestions` (`update_context`: things still to ask in this conversation, gone after 48 h). Open questions are in the thinker's person section but not the voice's (`renderPerson(context, { questions: false })`). The engine still says "notes"; they are beliefs. `reedJournalEntries` (Reed's daily journal), `reedJourneySnapshots` (the deterministic training profile computed from logs), `profileInsights` (the profile page's text) and `coachingAgreements` (Settings dials with consent) are live features, not legacy memory.

### Native platform
- Expo audio mode is global. Every sound cue sets it: quiet cues mix with music and obey the silent switch; the rest alarm (`alarm: true`) rings over it and ducks music. Cues are suppressed while recording. Android rest-alert channels are versioned because installed channel sounds can't change.
- Replying from a notification does not go through sign-in: each push about a Reed message carries a key good for one message (`convex/notificationReplies.ts`; only its hash is stored). It is the one deliberate exception to invariant 1; don't widen what a key can do. iOS may not start JavaScript when the app was closed, so the reply is sent in Swift (`modules/reed-reply`); JavaScript there only sends what could not go. Use `userInfo["body"]` for a push's data in Swift: Expo nests it.
- Microphone permission is requested only from a Dictate action via `ensureMicrophonePermissionAsync` (`lib/app-permissions.ts`). `AppPermissionProvider` owns explanations.
- Dictation is on-device only (`modules/reed-speech`: Apple `SpeechAnalyzer`, Android on-device `SpeechRecognizer`). Web has none: gate every dictation entry point with `isDictationSupported()` (`lib/speech/dictation-support.ts`), and never touch `expo-audio` permissions on web (its status check can prompt). Never add a cloud transcription path.
- ImagePicker's camera needs write-storage below API 29 only (`plugins/with-picker-permissions.cjs`). Don't set `microphonePermission: false`: it blocks dictation's `RECORD_AUDIO`.
- Android gives no touches to a child outside its parent's bounds: the dock container is as tall as Reed with `pointerEvents: 'box-none'`; pages keep `DOCK_HEIGHT` clear.
- Reed targets Expo SDK 58; keep Expo Go aligned and align React Native, Reanimated and Worklets together with `pnpm exec expo install --fix`. `expo-localization` needs its explicit plugin entry in `app.config.ts`.
- Node 25 can expose a broken `localStorage` during web SSR; `metro.config.cjs` removes only that object.
- Body GLBs go through `art/body-3d/export_assets.py` (it fixes alpha mode, normals and the picking map). The shipped body is `assets/body-3d/v3.4/compressed/`; fix regions in the Blender build scripts and re-export, never with runtime maps.

### Native builds and delivery
- "Development backend build" (`make android-arm-dev`, a normal app on Convex dev) is not "development client" (`make android-dev-client`, for Metro). Use the former when asked for an Android build on dev.
- Android variants: `android-arm-dev` → `Reed Dev` (`com.farzinnasiri.reed.dev`); `android-arm-prod` → `Reed` (`com.farzinnasiri.reed`); `android-dev-client` → `Reed Development` (`com.farzinnasiri.reed.development`).
- iOS `testflight` uses store signing, Release, the EAS `development` environment and identity `com.oooflabs.reed`. Never promote it to the App Store. `distribution: internal` is ad hoc, not TestFlight.
- EAS CLI 25.2.0: first-time capability sync with an ASC key can fail; register capabilities with `asc` and use `EXPO_NO_CAPABILITY_SYNC=1` for that one run. iOS profiles set `SHARP_IGNORE_GLOBAL_LIBVIPS=1` and Node 24.22.0. `env:exec` runs with `--non-interactive` so Metro keeps its QR code.
- A new iOS target (the `com.oooflabs.reed.workout` Live Activity was the first) needs its App Group and capabilities set in the Developer portal: the API key can switch `APP_GROUPS` on but cannot create a group or assign it, and Time Sensitive Notifications isn't in the API at all. Non-interactive `eas build` then still won't make the target's first provisioning profile ("Credentials are not set up"): run `credentials:configure-build --platform ios --profile testflight` once in a terminal with the `EXPO_ASC_*` key variables set, accepting the defaults.
- Don't run `integrations:convex:connect`: it provisions a new backend and can overwrite `EXPO_PUBLIC_CONVEX_URL`. The "Not connected" badge on Expo is harmless.
- Vercel labels every `main` build production, and Clerk has no production instance yet, so `REED_APP_VARIANT=production` stays off for `reed-web.vercel.app`. Cloud installs need a deployment-scoped `CONVEX_DEPLOY_KEY`.
- Don't download SDKs or emulators or run local native builds unless asked.

### Tests
- Quote the recursive glob in pnpm scripts (`"tests/**/*.test.ts"`), or the shell drops root tests.
- Onboarding files are excluded by the default ESLint config; lint them with `--no-ignore`.

## Commands, accounts and checks

- Package manager: pnpm 12.16.1 (`make install`). Add Expo packages with `pnpm exec expo install`. Common tasks are in the `Makefile`.
- Browser: `make dev`, then `https://reed.localhost` (Portless; never hard-code its internal port). Native: `make expo-dev` with the installed development client.
- Before finishing: `pnpm run typecheck`, `pnpm run lint`, `pnpm test`, `pnpm run test:convex`, and `pnpm run convex:codegen` for backend changes.
- Observability: product analytics through `lib/analytics.ts`; client operational events through `lib/client-observability.ts` (one wide event per operation, no personal text); LLM traces go to PostHog through `reed-engine/tracing/tracer.ts` (content only with `REED_TRACE_CONTENT=1` on dev).
- **Test accounts** (development only, sign in, never create): `reed-design+clerk_test@example.com` (onboarded, for UI review; password under `design` in `/Users/farzin/.config/reed/generic-test-account.json`) and `reed-generic+clerk_test@example.com`, the seeded persona John (`devSeed:seedAdversarialAthlete`, generator `convex/devSeedAthlete.ts`; top-level `password` in the same file). Clerk test code `424242`. Re-seeding John wipes his chat and memory. Never copy credentials into reports or handoffs; ask the owner if they stop working.
- The owner's own account lives on the development deployment (production is not configured). Any schema change must migrate his data.

## Working style

This is a young product with one user, the owner. Breaking changes are fine when they simplify; migrate existing data. Say when something looks fragile or when there is a better approach, and propose it. If something here surprises you, tell the owner and add it to the traps above.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`pnpm exec convex ai-files install`.

<!-- convex-ai-end -->

## Package manager

Use pnpm 12.16.1, pinned in `package.json`. Run `make install` to install the
locked dependencies with `pnpm install --frozen-lockfile`. Commit `pnpm-lock.yaml`
when changing dependencies. Keep each package root independent; pnpm shares package
contents through its global store. Do not commit `node_modules` or create npm/yarn
lockfiles. Dependency build permissions live in `pnpm-workspace.yaml`.
Add Expo/native packages with `pnpm exec expo install` to preserve SDK compatibility.

<!-- BEGIN EXPO AGENT CLI MANAGED BLOCK -->
<!-- Generated by `npx @expo/agent-cli agents:setup`. Everything inside the markers is overwritten on the next run. -->

## Expo project

- Project: reed
- SDK: 58.0.14
- Native: CNG (no native directories; they are generated by `npx expo prebuild`)
- Expo Go: not compatible (7 reasons; needs a development build, run `npx @expo/agent-cli status --json` for the details)
- Dev client: `expo-dev-client` is installed

## Commands

For the operations listed below, use `@expo/agent-cli` in place of the equivalent commands elsewhere in this file or in loaded skills. Package installation still uses Expo’s SDK-compatible version resolution. Use `bunx` instead of `npx` when `bun.lock` is present.

Most commands take `--json` for a machine-readable report.

- `npx @expo/agent-cli status` — where the project is right now, and what would happen next: which sources changed since the last build, whether an update can ship over the air, and whether EAS already has a build for this fingerprint
- `npx @expo/agent-cli status --json` — the same report as one object, with the raw project probe under `probe`
- `npx @expo/agent-cli status --assert js-only` — a gate on what a change costs: exit 20 when it costs more than the class named, 22 when nothing could be measured, 0 otherwise
- `npx @expo/agent-cli dev --ios` — get the app onto that platform's device: it prints the plan, then runs it. The platform flag (--ios, --android, --web) is required; add --plan to print the steps without running them
- `npx @expo/agent-cli start` — `expo start` and nothing else: a dev server no planning may touch
- `npx @expo/agent-cli install <pkg>` — install a package and report what it changes natively
- `npx @expo/agent-cli install --fix` — fix incompatible package versions using Expo's SDK-compatible version resolution
- `npx @expo/agent-cli lint` — run the project's Expo lint command
- `npx @expo/agent-cli doctor` — diagnose dependency and configuration issues with expo-doctor
- `npx @expo/agent-cli typecheck` — run the TypeScript compiler of this project as a gate: exit 20 with the diagnostics, exit 0 when there are none. A bundle that builds and an app that does not throw do not cover this.
- `npx @expo/agent-cli runtime:eval <js>` — evaluate JavaScript in the running app
- `npx @expo/agent-cli runtime:errors` — collect the runtime errors of the running app
- `npx @expo/agent-cli navigate <route>` — open a route as a deep link on a device
- `npx @expo/agent-cli runtime:tree` — what is on the screen of the running app, by testID
- `npx @expo/agent-cli runtime:tap <testID>` — tap an element; `--verify` reports what changed
- `npx @expo/agent-cli runtime:type <text> --testID <id>` — type into an input
- `npx @expo/agent-cli skills:list` — the agent skills the installed packages ship
- `npx @expo/agent-cli new <dir>` / `npx @expo/agent-cli deploy` — create a project headlessly / deploy web and native
- `npx @expo/agent-cli smoke --ios` — the whole gate in one command: the dev server bundles, the app is up, and nothing threw

## Expo docs

The full Expo docs for this project’s SDK can be local Markdown files.
- `npx @expo/agent-cli docs:sync` downloads them and prints two directories: all docs, and this SDK’s API reference. Grep those directories.
- `npx @expo/agent-cli docs:search <query>` returns ranked pages with file paths and line numbers.
Links in the docs point to `https://docs.expo.dev/<path>.md`. To read one locally, open `<path>.md` in the docs directory that `docs:sync` printed.
Prefer the local docs over web fetches of docs.expo.dev.

## Devices

Run `npx @expo/agent-cli dev` before `navigate`, `runtime:reload` or `runtime:stop`, or they refuse with `NO_BOUND_DEVICE` and name the command. Never boot, shut down or delete a simulator named `agent-cli …` yourself, and never kill an emulator instance started with `-read-only`; it may be bound to another worktree.

## Expo skills

For Expo or EAS work, start with the `expo-overview` skill when it is available in your agent’s skill list. It routes your goal to the relevant Expo or EAS skill. Then read any matching package skills listed below for guidance specific to the installed packages.

<!-- BEGIN EXPO PACKAGE SKILLS -->
## Package skills

Before using or modifying a package listed below, read its relevant skill for package-specific guidance. Each link for a row opens the same skill.

| Package | Skill | Read |
| --- | --- | --- |
| dotenv | dotenv | [.agents/skills/dotenv/SKILL.md](.agents/skills/dotenv/SKILL.md), [.claude/skills/dotenv/SKILL.md](.claude/skills/dotenv/SKILL.md) |
| dotenv | dotenvx | [.agents/skills/dotenvx/SKILL.md](.agents/skills/dotenvx/SKILL.md), [.claude/skills/dotenvx/SKILL.md](.claude/skills/dotenvx/SKILL.md) |

Run `npx @expo/agent-cli skills:sync` after changing dependencies to refresh this index. Run `npx @expo/agent-cli skills:list` to see available package skills.
<!-- END EXPO PACKAGE SKILLS -->

Commands end with a `Suggested next:` section — suggested follow-up commands, not required steps. Run one only when it serves your current goal.
<!-- END EXPO AGENT CLI MANAGED BLOCK -->
