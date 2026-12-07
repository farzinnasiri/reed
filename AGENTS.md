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
3. For a standalone dev-backend Android app, use `make android-arm-dev`. For the iOS internal beta, use `make ios-testflight`; check it with `make ios-testflight-status`. Neither standalone path needs Metro or supports Fast Refresh. EAS Update is not configured. Native compilation stays on EAS; do not run `expo run:*`, local EAS builds, Xcode builds or install SDKs/emulators unless explicitly requested.
4. Keep build type, distribution, app identity and backend separate. `developmentClient: true` enables development tools. EAS `distribution: internal` is direct installation; TestFlight internal testing uses `distribution: store`. Reed's TestFlight Release binary deliberately uses EAS `development` and the permanent `com.oooflabs.reed` identity. `REED_APP_VARIANT` controls identity, not the backend. A public production release is separate authorized work.
5. Canonical native launch and development-client build commands use saved EAS `development` settings with `EXPO_NO_DOTENV=1`. They do not switch environments with `ENV=prod`. The owner runs `make eas-env-sync ENV=dev` on setup or public-config changes; agents never inspect local env files. Restart Metro after changing those settings. Keep auth, API URLs and backend issuer aligned. Native builds do not deploy backend functions.
6. Do not set `CI=1` on the local Metro server: Expo disables file watching and Fast Refresh in that mode. Use `EXPO_NO_DOTENV` to prevent local env loading. Keep the phone and server reachable; Portless applies to web only. `make ios-metro` aliases `make expo-dev`; the older `expo`/`expo-clean` targets retain the original local-env launcher for compatibility.
7. Validate behavior at the right level. Fast Refresh can preserve state; verify cold launch, sign-in, permissions and background/resume on the device and standalone beta. Browser tests and compiler tests cannot establish physical-device behavior. Preserve the worklet-boundary and native Skia-context regression checks when touching those paths.
8. Track delivery states separately: EAS build finished, upload finished, Apple processing finished, intended group/tester access, then device installation. A queued upload is pending. Retry a failed upload with its explicit successful build ID; do not rebuild a valid binary for an account/upload-only issue. Do not expand tester access or submit public/external review without authorization.
9. Confirm permanent bundle/package IDs before first registration, then preserve them. Development and store identities remain separate so both apps can coexist. Copy command/profile structure to other projects, replacing their own IDs, schemes, EAS project, Apple team/app IDs and private-key path. Never copy credentials or an existing app's registered identity.

## Agent skills

### Issue tracker

Issues and PRDs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repo: `CONTEXT.md` at the repo root. This repo has no ADRs. See `docs/agents/domain.md`.

### Product docs

- **Design principles:** `DESIGN-PRINCIPLES.md` at the repo root. Read before any product/UX/design discussion.
- **Product context:** `CONTEXT.md`. The April 2026 roadmap is archived at `docs/archive/ROADMAP.md` and is not a current plan.

### When to invoke skills

These skills do not auto-trigger. Use them explicitly when the situation matches.

| Skill | Invoke when... |
|:------|:---------------|
| `/to-issues` | You have a PRD or plan and want it broken into vertical-slice implementation issues under `.scratch/`. |
| `/triage` | A new issue or bug report arrives and you want it moved through the state machine (`needs-triage` → `ready-for-agent` / `ready-for-human`). |
| `/tdd` | You want to build a feature or fix a bug test-first (red-green-refactor). |
| `/diagnose` | Something is broken, throwing, or slow and the cause is not obvious. |

## Surprise Notes

1. Convex generated files under `convex/_generated/` do not exist until `pnpm exec convex dev` or `pnpm exec convex codegen` runs against a configured deployment. Avoid assuming those files are present in a fresh clone.
2 . GitHub CLI auth may be invalid in some local sessions even if an account appears configured. Verify `gh auth status` before planning repo creation or push steps.
3. Reed now uses Clerk for Expo auth. The older Better Auth server-side Google credentials and Convex site callback are obsolete. Clerk browser SSO uses `expo-auth-session`, the app scheme callback, and a Clerk allowlisted redirect URL.
4. When removing a field from an existing Convex table schema, dev deployment data may still contain legacy documents and block `convex codegen`/deploy with schema validation errors. Use a widen-migrate-narrow cleanup step rather than assuming local dev data is empty.
5. `@gorhom/bottom-sheet` treats any animation config that has a `duration` as timing and ignores springs. `components/ui/reed-sheet.tsx` therefore passes a plain `damping`/`stiffness` config (`SHEET_SPRING`) equivalent to the duration-based `reedSprings.sheet`; never give a gorhom config a `duration`.
6. The approved interaction prototype replaces the static home glow with one field of three radial gradients and a send wave. The mascot keeps its own small halo. Workout has no glow. Do not add glass, blur, background dots, unrelated hero gradients or header aura pulses.
7. Expo is the only product client, including the Vercel web build. Use `EXPO_PUBLIC_*` variables for its Clerk and Convex configuration; retired `NEXT_PUBLIC_*` values do not configure it. Clerk keys and the Convex JWT issuer must refer to the same instance.
8. Clerk sign-in can succeed while Convex remains unauthenticated if the Clerk instance lacks a JWT template named `convex` with audience `convex`, or if the deployment's `CLERK_JWT_ISSUER_DOMAIN` does not match that instance. Wait for `useConvexAuth().isAuthenticated` before calling Convex profile mutations.
9. Reed uses `@clerk/expo` v4's experimental `useSSO`, which finalizes and activates a completed session internally. Older Clerk `useSSO` examples that manually call `setActive` describe a different hook and must not be copied into this flow.
10. The development Convex deployment no longer has Better Auth records or credentials, but six older Reed profiles still hold legacy auth IDs with no matching Clerk user. Preserve their app data; migrate ownership only after confirming the correct Clerk identity.
11. `reed.getPresence` needs a stable five-minute `now` argument because the server cannot push "an hour has passed". Its `wouldStartNewChapter` uses the server-configured chapter gap and session boundaries; home consumes that same result on open and foreground. Do not restore a separate client cold-conversation threshold.
12. On web, `router.setParams({ x: undefined })` leaves the param in the URL and router state. One-shot params (`pulse`, `you`, workout `intent`/`session`) are cleared with `router.replace` there (see `app/(app)/(tabs)/reed.tsx`).
13. `fontVariant: ['tabular-nums']` is set on the `display` and `stat` tokens, but Figtree has no tabular figures on Android. Live numbers (timers, steppers) also need a fixed-width container so they do not jitter; tabular digits were verified on web only.
14. Time-dependent Convex queries (`home.getPulse`, `home.getTodayCards`, consistency) take a `now` argument that the client rounds down to five minutes (`components/home/use-five-minute-now.ts`). A stable value keeps the subscription cached; it refreshes on the bucket boundary and on foreground. Do not pass `Date.now()`, and do not read the clock inside those queries.
15. React Native Web ignores `maintainVisibleContentPosition`. The Reed thread preserves its measured row anchor while older pages and their widgets load. Oversized home SVG glows must also be clipped: otherwise a hidden navigator can scroll sideways when the browser focuses a control, clipping the Pulse and dock.

16. Calling gorhom modal `dismiss()` again after `onDismiss` leaves its internal status as DISMISSING and prevents later `present()` calls from rendering. `ReedSheet` guards repeated dismissals; keep that guard when changing the shared sheet.

17. In the installed Convex CLI, `pnpm run convex:codegen` bundles and uploads functions for code analysis before generating bindings, but does not make new public functions callable on the app's development deployment. Sync backend changes with `pnpm run convex:dev --once --env-file .env.dev` before browser QA. Do not mistake codegen's upload message for a published backend change.
18. `FlatList.scrollToEnd()` uses the last item and measured footer, rather than content-container bottom padding. Put the chat's mascot/composer clearance in `ListFooterComponent`; otherwise jumping to latest can leave the final reply beneath the presence fade.

Essential thread positioning must not wait for `requestAnimationFrame`: T3 previews can suspend that clock while still reporting the page as visible. On web, the latest row's commit reads the list's live scroll host before ResizeObserver catches up; placement is immediate and row entrances supply motion. Keep the automatic scroll guard until its measured target is reached on native. Only actual drag/wheel/touch/keyboard intent opts out of following: focus, anchoring and layout can emit scroll events too. Use the thread's controlled `scrollToEnd` handle for Latest; RN Web does not emit native drag callbacks.

19. The worklet compiler captures helper functions during module initialization. Put worklet helpers above the worklets that call them: a lower function declaration can become an initialization-order error in the Expo web runtime even when TypeScript passes.

20. `@convex-dev/migrations` dry runs log whole before/after documents, including message content. Capture and summarize migration status rather than copying those diffs into QA reports or handoffs.

21. Personal-record selection uses timestamps to choose evidence for equal values. Record detection must separately require a strict value improvement; timestamp tie-breaking must not turn an equal set into a new PR.

22. Convex allows only one `paginate()` call in each query/mutation invocation. Picker filters can produce short pages; return the cursor and let the client load the next page. Do not refill a filtered page with a server-side pagination loop. The add-exercise and goal pickers keep requesting pages until the visible list reaches a page or the cursor is done. One match must not stop that fill.

23. The Add exercise sheet's closing animation can finish after it has reopened. Check the current open state before unmounting in that callback; otherwise the sheet can have `isOpen=true` while no modal is mounted.

24. Gorhom's installed list hook spreads style arrays into `StyleSheet.compose`, which crashes on web with more than two entries. Flatten content-container styles before passing them. Its web `BottomSheetView` is absolutely positioned; fixed conversation sheets need an explicit viewport-derived content height. Percentage heights include the animated overflow padding and push the footer below the viewport.

25. A portal drawing stays visible when its source route freezes. Gate the workout mascot portal by the owner's route activity and clear its measured anchor when the workout header unmounts; otherwise a second mascot remains over the home Pulse after leaving a session.

26. T3 browser previews can stop delivering animation frames even while `document.visibilityState` is `visible`. If Reanimated content freezes mid-reveal, measure requestAnimationFrame delivery before changing app code. Starting a preview recording restored frame delivery in the onboarding audit.

27. React Native Web drops `box-none` when passed as a CSS style value. Decorative portal hosts must use `style.pointerEvents: "none"`; an empty full-screen host can otherwise block every control beneath it.

28. Quote the recursive test glob in pnpm scripts. With nested test directories present, shell expansion of `tests/**/*.test.ts` can select only nested tests and silently omit the root regression suite. `pnpm test` passes the quoted glob to the test runner.

29. Body GLBs must go through `art/body-3d/export_assets.py`. Blender can export the vertex-alpha highlight material as `MASK`; the script normalizes it to `BLEND`, transfers continuous-body normals to patch borders, and generates the picking map from final exported triangles. Reordering triangles afterward invalidates that map. Hide inactive highlight nodes at runtime, and apply all morph weights to the hidden patches too. Patch correspondence uses exact authored offset positions; exported custom normals can be quantized at borders and must not be used to infer source vertex IDs. The shipped body is `assets/body-3d/v3.4/compressed/`. Older GLBs, previews, and Blender files were removed. Smaller standalone files do not establish APK savings when the package already compresses assets.

30. Reed history uses the existing thread-wide paginated subscription. Chapters are visual moments, not separate lists: keep the thread mounted across chapter changes and load older pages near the top. All loaded pages receive reaction updates; do not restore chapter resets or row-local historical reaction caches.

31. Every model goes through OpenRouter (`OPENROUTER_API_KEY`). The voice is `google/gemini-4-neon` at low reasoning; every other role is `openai/gpt-6.1-terra`; GLM 5.3 Flash is the backup (vision falls back to Gemini Flash-Lite, which takes images). Gemini 4 Neon writes em dashes unless told not to: keep the voice prompt's rule and the `cleanReply` replacement. `OPENAI_API_KEY` is only for dictation transcription. Choose models with the role environment variables; keep them unset to use the defaults. Replies can be content blocks, so read them with `textOf`. See `docs/ai-models.md`.

32. The installed gorhom `BottomSheetModalProvider` uses a generated portal host name, so a plain `<Portal>` targeting the default `root` host renders nothing. Message actions use their dedicated `reed-message-actions` host in the authenticated shell; keep it inside the shared portal provider.

33. Reed now targets Expo SDK 58. Keep Expo Go and the project SDK aligned, and use `pnpm exec expo install --fix` to align React Native, Reanimated and Worklets together. `expo-localization` needs an explicit plugin entry in the dynamic `app.config.ts`; Expo cannot insert it automatically. Browser QA does not require Android tooling. Do not download SDKs, emulators or Gradle artifacts or run native builds on this machine unless explicitly requested.

34. The workout mascot bridge maps drafting's `focused` expression to `watching`. Keep that mapping gated by `presence.state !== 'thinking'`; the pending-reply loop also uses `focused` as an activity glyph and should pass through unchanged.

35. Node 25 can expose a `localStorage` object without `getItem` when no storage file is configured. Expo notifications then logs an SSR registration error even though browser storage works. `metro.config.cjs` removes only that unusable server object before rendering; do not replace browser storage or add notification registration to server rendering.

36. Body v3.1 adds authored biceps/triceps discomfort patches and triangle runs; the v3.0 map groups upper arms under shoulder. Its female back band is a baked coverage texture, not a cast shadow. Fix these in `art/body-3d/build_bodies.py` and regenerate from `art/body-3d/reed-bodies-v3.4.blend` with the exporter, rather than adding runtime maps, cloned patches or shader overrides. Use an explicit versioned output path. The older GLBs and blends are no longer in the tree.

37. The v3.2 torso/arm region fix separates the authored selection mask from the conservative deformation mask. Using the latter for classification put inner-arm and forearm islands into torso pain/muscle patches. Rebuild and export rather than hiding those islands at runtime. Onboarding files are excluded by the default ESLint config; lint touched files with `--no-ignore` as well.

38. Body v3.3 was a topology-preserving refinement of the v3.2 meshes. `build_bodies.py` does not reproduce that silhouette. Refine actual appearance endpoints and reconstruct the combined corrective, rather than smoothing the corrective's stored coordinates as if they were an independent body. The current source file is `art/body-3d/reed-bodies-v3.4.blend`.

39. Body v3.4 partitions the saved v3.3 source with `partition_regions.py`; it does not rebuild or sculpt the bodies. Broad thigh/calf/hip/wrist catchments previously wrapped unrelated anatomy. Front/back leg, lateral hip/glute/groin and forearm/wrist/hand labels now have independent authored patches. A valid surface raycast must win before anchor snapping; checking nearby anchors first can turn an abdomen hit into a hip or elbow selection.

40. Onboarding is the live signup flow; the You sheet uses focused editors instead of replaying that flow. Profile saves use `onboarding.updateField` to merge only the edited field into current answers and preserve newer measurements; do not resubmit a stale full onboarding snapshot. App readiness requires both `profiles.onboardingVersion === 2` and the completion timestamp. Canonical answers live in `trainingProfiles.onboarding`; the development schema and all 9 profiles now use only the current answers. Do not synthesize old gym goals, an exact birthday, equipment or measured body-fat values from onboarding answers. The owner-confirmed cleanup removed legacy payloads and temporary migration endpoints. Optional coach notes use the existing authenticated speech endpoint with actor `onboarding_notes`; never log their content.

41. gorhom's `BottomSheetTextInput` calls `TextInput.State.currentlyFocusedInput`, which react-native-web lacks, so it throws when it loses focus on web. Inside any sheet use `ReedSheetTextInput` (`components/ui/reed-sheet-input.tsx`); a test rejects the raw input. For a bare input inside a field that draws its own shape, add `bareInputStyle` from `components/ui/focus.ts` (the web-only `outlineStyle: 'none'`; `outlineWidth: 0` does nothing).

42. A sheet must not change height while open. Swapping `snapPoints` (or any fixed fraction) re-lays out its content at once while the sheet is still animating, which is the "buggy resize" the profile sheet had. Keep one height and fade the content (`FadeIn`), or give the sheet several resting heights (`heightFraction` array and `snapIndex`) so content is laid out once at the tallest.

43. Siblings need distinct React keys even when they are different components: the You sheet's header and its content pane both used the section name and React rendered the header twice. Prefix them (`header-…`, `pane-…`).

44. The workout mascot is drawn in a portal above the screen, so it does not inherit the stage recede. `SessionMascotProvider` reads the recede and passes it in; without that the header mascot floats over the scrim whenever any sheet opens.

45. `getForSession` (past session insights) returns `null` for a session that is not ended or not found, and `undefined` while loading. The insights sheet shows both states; do not render it only when the data exists, or the three dots do nothing.

46. The separate Next.js `web/` client is retired. Root Expo is the sole product client and exports static HTML for Vercel. Cloud installation needs a deployment-scoped `CONVEX_DEPLOY_KEY` for ignored bindings; a preview-project key cannot run `convex codegen`. A web export with `REED_APP_VARIANT=production` rejects development Clerk keys. Vercel labels every `main` build as production, and Reed's Clerk app has no production instance yet, so that switch stays off for `reed-web.vercel.app`. Use `signIn.sso` with full-page redirects on web; Expo `useSSO` opens its popup after an API request, which mobile browsers can block. The `.web` callback finalizes or transfers Clerk resources and preserves Device Trust verification. Keep native callbacks intact for the rotating token nonce.

47. Nested Reanimated `layout` transitions on the Today stack and widget disclosure can scale text and icons severely on web during expansion. `ExpandableWidget` measures and clips the panel height instead; keep its ancestor layouts free of scaling transitions. Collapsed panels stay mounted and inert on web to preserve drafts without exposing hidden controls.

48. The session strip and the home Pulse share one morph (`design/use-strip-morph.ts`). It writes the stage recede from the same `progress` value, so anything else that opens over a live session (the notes sheet, the duration sheet) fights it for the stage: the panel closes first and the notes sheet opens `reedSprings.morph.duration` later. The duration editor is mounted beside the panel in WorkoutSurface; its opening timestamp is captured after the panel closes. Do not mount the open editor inside the panel, which unmounts after closing.

49. Reed's slot in the session (`SessionMascotSlot`) is owned by whichever screen mounted last. A new slot lays out before the old one's cleanup runs, so a plain "clear on unmount" erased the new screen's place and Reed vanished after Finish and Back. Slots release only the placement they made (`owner`). Keep that when adding a slot.

50. Finishing an ad-hoc session that has exercises but no logged sets saves it as an ended session with 0 sets. A session with no exercises is deleted. Finishing a planned session that logged nothing deletes it and puts the plan back to `ready`; it does not dismiss the plan. QA that finishes an ad-hoc unlogged session leaves a row in history. Sessions offers confirmed deletion through the swipe action or native assistive action; only delete disposable QA records.

51. The Reed dock is taller than its buttons. On Android a child outside its parent's bounds gets no touches, so the dock container is as tall as Reed (88) with `pointerEvents: 'box-none'`, and only a band at its bottom is canvas. A page keeps `DOCK_HEIGHT` clear, not the container's height; Reed overlaps the page by design.

52. `listEndedSummaries` pages by `startedAt` cursor and the Sessions list accumulates pages. Only the newest page is a live query, so the list starts over when you come back from a session (edits to durations show). Sessions can repeat across pages when one ended in between; `useWorkoutHistory` dedupes by id and filters successfully deleted IDs from every cached page.

53. The timeline's sets carry `loggedAt` (the finish sheet and recap judge a forgotten session by the last set). History rows use `presentation` (upper, lower, full, cardio). Push/pull/legs `workSplit` stays on session insights (`summary.distribution.workSplit`); do not put it back on the ended-session summary until a screen reads it. `loggedAt` needs `pnpm run convex:dev --once --env-file .env.dev` on a deployment before the app can use it.

54. React Native Web does not map `accessibilityState` into checked/selected DOM attributes; the web `HapticPressable` supplies explicit ARIA state. Web haptics must bypass Expo’s imperative web fallback: iPhone feedback requires the actual user to tap a native `input[type=checkbox][switch]` (iOS 18+), never a programmatic hidden-input click. The shared `HapticPressable` limits that enhancement to compatible controls and guards dragged/canceled actions. Browser automation verifies mechanics, not physical haptics; validate feel and scroll behavior on real iPhones and Androids. Native Android uses the installed Expo haptics view-feedback API and requires a binary with that module version.

55. Expo audio mode is global and voice recording changes it. iOS forbids `playsInSilentMode: false` while `allowsRecording` remains true. Sound effects must restore `allowsRecording: false`, `playsInSilentMode: false` and `mixWithOthers` for each cue, and the shared sound policy suppresses cues while recording. Do not reuse the rest alert for everyday saves or add a notification fallback when browser audio is locked. Android rest notification channels are versioned because installed channel sounds cannot be changed in place; replacement notification assets need a rebuilt native binary.

56. A dock mascot slot can move when the viewport changes without changing its own dimensions, so its `onLayout` alone does not refresh the portal anchor. Keep viewport dimensions in the slot's measurement effect and retain the owner-scoped release guard.

57. Convex's full-text index returns candidates; the picker then requires every query token to match across names and metadata. Do not restore whole-phrase filtering, which drops reordered, abbreviated and mixed muscle/name queries. Derived body-area names may be missing from imported `searchText`, so body-area-only searches use the supported catalog index. `convex-test` supports prefixes on every search term, while deployed Convex enables prefixes only on the final term; verify actual picker queries in the browser too.

58. React Native Web number inputs retain a wide intrinsic size even inside a flex column. Workout metric editors explicitly constrain their width and preserve the value height; otherwise focusing an input scrolls the card horizontally and makes all its labels appear misaligned. Keep the column's `minWidth: 0`, bounded editors and shared bare-input focus style.

59. Exercise catalog `imageUrl` uses the original optimized Storage asset (`imageStorageId`), with its authored white canvas. Compact previews fit the full pose and equipment inside a white circle; the enlarged guide retains the original canvas. Do not remove image backgrounds or prefer cutouts. Session projections reuse catalog reads to resolve URLs; do not copy image storage IDs onto session records or add one client query per row.

60. The mascot-only exercise dock must stay within the mascot's width plus its gutters. Its empty full-width row intercepts lower card actions on web even when the dock style says `pointerEvents: 'box-none'`. Keep its bounds narrow rather than placing invisible hit areas over rest choices.

61. Hevy CSV imports group sessions by their shared start/end times, but an exercise can appear twice within one session with `set_index` restarting at zero. Preserve those exercise blocks separately. Imported session exercises snapshot their historical recipe: a single exported side measurement uses an aggregate recipe rather than inventing left/right results. Keep missing RPE and other measurements absent; `summarizeMetrics` already supports incomplete historical metrics.

62. `trainingKnowledge.getRecordHighlights` uses a five-year activity lookback, while journey snapshot records use 365 days and clamp to the profile's creation time. Importing older workouts does not expand the snapshot's evidence window. Verify record calculations through Training Knowledge as well as rebuilding the coaching snapshot.

63. Clerk login persistence is configured under `session_settings`, not `session.lifetime`, which is the short-lived access-token lifetime. Reed's current development instance uses a 30-day inactivity timeout with maximum lifetime disabled for rolling sessions; tokens remain 60 seconds. Changing the policy leaves existing sessions' old `expire_at` values intact, so verify a fresh sign-in rather than assuming old sessions received the new lifetime. Carry this policy over when configuring the production Clerk instance.

64. The iOS `testflight` profile uses store signing and Release compilation with the EAS `development` environment for the initial private beta. `REED_APP_VARIANT=production` selects its permanent app identity, not the backend. Confirm the identifier before first Apple registration, and do not promote this development-backed binary to the App Store. EAS's `distribution: internal` means ad hoc device installation, not TestFlight internal testing. The custom app-config loader must honor `EXPO_NO_DOTENV` so local files cannot override the EAS settings used by the iOS commands. See `docs/ios-testing.md`.

65. First-time iOS signing with EAS CLI 25.2.0 and an ASC API key can fail capability sync with `Unexpected or invalid value at data.relationships.bundleIdCapabilities...attributes`. Register the required push and Apple sign-in capabilities through `asc`, including `APPLE_ID_AUTH_APP_CONSENT` with `PRIMARY_APP_CONSENT`, verify them, then use `EXPO_NO_CAPABILITY_SYNC=1` for that setup invocation. Do not disable capability sync globally or remove required entitlements. The EAS key-management menu can also require Apple Account login even when supplying an existing key; the submit profile supports the existing `.p8` directly through `EXPO_ASC_API_KEY_PATH`.

66. The initial EAS iOS worker's global libvips made `sharp` attempt a source build and fail for missing `node-addon-api`. iOS profiles use `SHARP_IGNORE_GLOBAL_LIBVIPS=1` to select the packaged binaries. They pin Node 24.22.0 because `html2canvas-pro` requires Node 24+, while the worker initially defaulted to Node 22. These settings are scoped to iOS and do not require local native compilation.

67. Reanimated runs a `useDerivedValue` updater once on JavaScript before installing its UI mapper. A nested `SharedValue.modify` callback can therefore cross to UI as a remote function even though the outer updater is automatically compiled. Mark the modifier explicitly with `'worklet'`; web-only animation tests do not exercise this boundary. `tests/mascot-worklet.test.ts` checks the actual mascot updater with the installed Worklets compiler.

68. Native Skia Canvas children render in a separate React root and cannot read the app's theme context. Read `useReedTheme` above the Canvas and pass its current palette into drawing components, including the send wave. Keep the glow's pause-effect modifier explicitly marked `'worklet'`, since that effect runs on JavaScript when presence or reduced motion stops animation. `tests/native-glow-theme.test.ts` exercises the isolated drawing tree with two palettes.

69. EAS CLI 25.2.0's default `env:exec` mode pipes child output and can suppress Metro's terminal QR code. The native launch scripts use EAS's `--non-interactive` option, which inherits terminal streams for the child. This preserves Metro's interactive controls when run in a terminal and does not set `CI=1` or disable Fast Refresh.

70. Expo's Connections page can show Convex as "Not connected" while Reed already uses its existing deployment through EAS public settings and `ConvexProviderWithClerk`. In EAS CLI 25.2.0, `integrations:convex:connect` provisions a new Convex project/deployment, writes local env configuration and can replace `EXPO_PUBLIC_CONVEX_URL` across development, preview and production. It has no existing-deployment selection flag. Do not run it to fix that dashboard badge or replace Reed's backend. Verify the saved EAS URLs separately; see [Expo's integration guide](https://docs.expo.dev/guides/using-convex/).

71. In SDK 58, `expo-audio`'s web `getRecordingPermissionsAsync` can fall back to `getUserMedia` and prompt. Use `ensureMicrophonePermissionAsync` from `lib/app-permissions.ts` only for a Dictate action; its web status check uses the browser Permissions API without that fallback. Startup, foreground refresh, push registration and alert scheduling never request access. `AppPermissionProvider` owns the explanations above onboarding and feature sheets.

72. Expo ImagePicker's camera launcher still requires write-storage access on Android below API 29. Reed requests it only for that legacy camera path and `plugins/with-picker-permissions.cjs` caps its manifest declaration at API 28. System photo/file pickers need no broad library/storage request, including when Photos access is denied or limited. Do not set ImagePicker's `microphonePermission` to false: its plugin would block dictation's Android `RECORD_AUDIO` too. The native permission changes require a new EAS binary.

73. A gorhom permission explanation can become stuck in DISMISSING when Cancel/Back arrives while its opening detent is still being measured, especially over another sheet. The permission presenter queues early cancellation until `onSnapIndexChange` reports the opening settled, keeps a separate host beside the feature-provider tree, and keys callbacks by request so a late dismissal cannot resolve a newer request. Preserve these guards when changing `AppPermissionProvider`.

74. The current chat path is `reed.sendMessage` → `reedEngine.respond` → `reed-engine/turns/coach-turn.ts`. The former `reedAgent`, `reedReplyModel` and context graph files are removed. Thinker and voice are stages of this one engine. The temporary reply comparison was removed on 2026-11-14, including its schema fields; do not restore it as a voice fan-out.

75. Active-session date edits use `recordedStartedAt` while `startedAt` continues to drive the live capture clock. Finishing shifts the session, set `loggedAt` values and exercise `addedAt` values together. Historical date edits use the same evidence shift; moving only the session row leaves training days and records on the wrong date.

76. `convex-test` 0.0.60's `storage.store` fixture omits `contentType` from `_storage`, even when the Blob has a type. Storage-validation tests must supply the metadata a real upload creates. Under pnpm's strict dependency layout, the existing Convex tests also reference `vite/client` without a direct Vite dependency; codegen's full typecheck reports that missing type even when the test runner passes.

77. In RN 0.88's Fabric iOS TextInput, `onContentSizeChange` is emitted from `updateLayoutMetrics`; a fixed native input and parent height can prevent wrapped text from triggering the relayout needed to grow. The composer uses intrinsic native height with min/max bounds instead. Keep Return as `submitBehavior="newline"` and `blurOnSubmit=false`; do not insert newlines manually on keypress. RN's `InputAccessoryView` wraps even a zero-height child in `SafeAreaView`, so an empty accessory is not reliably zero-height. Avoid restoring that workaround to hide platform keyboard controls.

78. Today’s mascot anchor is the sum of local `onLayout` offsets through stack → hero area → hero content → slot. Do not restore `measureInWindow` plus scroll offsets there: during native keyboard/layout animations that reads presentation positions back into the moving mascot, causing retargeting and shake. Software keyboard progress owns dismissal size/position; a separate focus tween must not hold it small or resume after the keyboard hides. Extinguish the composer halo on native blur before its frame changes.

79. Mascot breathing integrates frame deltas into `breathPhase`. Do not compute `sin(epochTime * speed / interpolatedPeriod)`: changing the expression’s breathing period reinterprets years of wall-clock time and causes rapid body/glyph vibration during an otherwise smooth morph (notably upright eyes → idle line). Preserve phase across expression and tempo changes; see `tests/mascot-breath-continuity.test.ts`.

## Keep These Invariants

Portal context note: gorhom's portal renders content at its host. Keep the shared Reed conversation/draft provider above `BottomSheetModalProvider`. Pass workout visibility and the mascot controller bridge explicitly into session-sheet content; feature contexts beneath the navigator do not automatically survive that portal.

1. Backend is Convex-only. Do not add Express, Fastify, Next.js API routes, or any separate Node API runtime path.
2. All real app content should remain auth-gated. Unauthenticated users may see auth-shell or config-shell states, but not product pages.
3. Do not bypass Convex auth context in backend functions.
4. Do not create/use `ConvexHttpClient` flows without token wiring.
5. Keep UI/UX responsive and mobile-safe, with Android as the primary target.
6. Do not move legacy prototype code back into the active Expo app by accident.
7. Design philosophy: less is more, always elegant, every element intentional. Avoid repetitive page-chrome formulas such as eyebrow + oversized title + subtitle unless the user explicitly asks for them.
8. Do not wrap every control or list row in pills/cards by default; use minimal chrome and add containers only when they carry clear UX meaning.
9. Do not persist an empty workout. Zero exercises is deleted. A planned session with no activity logs is deleted and its plan returns to `ready`. An ad-hoc session with exercises and no sets is saved.
10. Colour, type, radius and spacing tokens are single-source-of-truth in `design/system.ts`, documented in `DESIGN.md` (add a token there first). Do not hardcode per-screen colours, radii or font names. Surfaces are solid and dark only: no glass, blur, shadows or light theme.
11. Motion tokens and interaction primitives are single-source-of-truth in `design/motion.ts` (haptics in `design/haptics.ts`, sound cues in `design/sounds.ts`). Do not add per-screen springs, custom easing curves, raw `LayoutAnimation.configureNext`, direct `expo-haptics` calls or sound playback in UI, or ad hoc press-feedback patterns. Voice recording retains its dedicated `expo-audio` path.
12. Do not hand-roll overlapping full-screen scene transitions in `SignedInShell` or `WorkoutSurface`. Keep one visible scene per level unless a real navigator/scene system replaces it.

## 20/80 Guardrails

1. No orphan code: routes, mutations, and components must be wired to a live call path in the same change.
2. No unbounded scans on growth tables: avoid `collect()` + JS filtering when an index/search-index path exists.
3. Keep ownership local: feature-internal state stays in the feature component (for example, sheet filters/search stay in the sheet).
4. Keep interfaces small: if a component exceeds roughly `12 props`, split/group before adding more.
5. No speculative persisted fields: every new stored field must be read by shipped behavior in the same PR.
6. Validator/runtime parity: validators must be at least as strict as runtime guards.
7. API contract changes need explicit callout and approval (especially default-result behavior).
8. Never commit local scratch/planning artifacts (for example `.kilo/`).

## Operational Rules

1. Prefer `pnpm` scripts for install, Expo, and Convex workflows.
2. Never commit secrets or env files (`.env`, `.env.local`, `.env.convex.local`), never read them, only ask the user.
3. Keep `convex/_generated/` out of git; it is deployment-generated state.
4. **Frontend / design work:** Read `DESIGN.md` before implementing or modifying any UI component, screen layout, animation, or colour. It is the single source of truth for tokens, shapes, motion, widgets and component contracts; `prototypes/redesign/home.html` is its interactive mockup.
5. Android build variants are intentionally distinct:
   - `make android-arm-dev` builds the installable dev-backend APK. It uses `.env.dev`/EAS `development`, is named `Reed Dev`, and uses package `com.farzinnasiri.reed.dev`.
   - `make android-arm-prod` builds the installable production APK. It uses `.env.prod`/EAS `production`, is named `Reed`, and uses package `com.farzinnasiri.reed`.
   - `make android-dev-client` builds the Expo development-client APK using saved EAS `development` settings, is named `Reed Development`, and uses package `com.farzinnasiri.reed.development`. Sync public settings separately with `make eas-env-sync ENV=dev` when needed.
   - If the user asks for an Android build that points to the development backend, use `make android-arm-dev`, not `make android-dev-client`, unless they explicitly ask for an Expo development client.

### Disposable development test account

For local browser QA, use the existing test account at `https://reed.localhost` and choose **Sign in**, not Create account.

- Email: `reed-design+clerk_test@example.com`
- Clerk development test email code: `424242`, when email verification or client-trust verification is requested.

This is a disposable development-only account, not a production or personal account. Onboarding was completed for UI review. Reuse its session when available; do not recreate the account or bypass authentication. Its password is the `design` object in `/Users/farzin/.config/reed/generic-test-account.json` (mode 0600). Passwords are not stored in the repo. If credentials stop working, ask the user rather than changing auth configuration. Never copy credentials into reports, screenshots, logs, or handoff documents.

For data-rich development QA, sign in as `reed-generic+clerk_test@example.com`. Its password is the top-level `password` in that same local file. Use the Clerk test code `424242` if prompted. This account is now the seeded persona John (`devSeed:seedAdversarialAthlete`, generator in `convex/devSeedAthlete.ts`): a synthetic multi-sport year whose last phase runs up to the day before the seed. The former `farzin2@gmail.com` history is gone. Re-seeding wipes John's Reed conversation and memory. The legacy Better Auth identity was removed from the development deployment; do not recreate or migrate it again.

### Local development with Portless

- For Reed's browser build, run `make dev` and open `https://reed.localhost`; the Makefile runs Expo Web through Portless.
- Use that named URL as the canonical origin for browser QA; do not select, expose, or hard-code the internal localhost port assigned by Portless.
- Native development uses `make expo-dev` with the installed development client, or the optional `make expo-go` preview. Portless is for the browser-facing local server and does not replace Metro's device connection workflow.
- Keep `make dev` running while testing. Run the web script without Portless only when specifically diagnosing Portless itself.

## Observability

1. Product analytics belong in `lib/analytics.ts`; do not call PostHog directly from feature UI unless extending that wrapper.
2. Frontend operational/debug telemetry belongs in `lib/client-observability.ts` as one safe wide event per user operation, with stable `exception.slug` values and no raw messages, image URIs, tokens, emails, names, prompts, or health text.
3. Backend AI/LLM tracing belongs in `convex/langfuseTracing.ts`; keep Langfuse setup centralized and pass compact model/input/output metadata from Convex actions.
4. For future backend operational monitoring, add a small `convex/observability.ts` wide-event wrapper before instrumenting individual functions; keep product analytics, operational telemetry, and Langfuse traces separate.

## Known Confusion Points

1. The root TypeScript config excludes `convex/` because Convex auth plumbing references generated types that are only available after codegen. Do not treat this as permission to ignore backend correctness; run Convex codegen before finalizing backend work.
2. The auth shell uses Clerk email/password with email-code verification in the current development instance. Test users can also need a client-trust email code after password sign-in.
3. Clerk browser SSO for Google uses the Expo app scheme callback (`reed-dev://sso-callback`, `reed-development://sso-callback`, or `reed://sso-callback` by variant). Google redirects to Clerk first; Convex validates Clerk's resulting JWT and does not host the OAuth callback.
4. React Native Web in this project warns on deprecated `pointerEvents` props and `shadow*` style props. Use `style.pointerEvents` and `boxShadow` on web-facing style helpers instead of emitting legacy paths.
5. "Development backend build" and "Expo development build/client" are not the same thing. The former is a normal installable app pointed at Convex dev (`android-arm-dev`); the latter is a dev-client for local Expo development (`android-dev-client`).

## Required Validation Before Finalizing

1. `pnpm install`
2. `pnpm run typecheck`
3. `pnpm run doctor`
4. `pnpm run convex:codegen` after Convex deployment/env is configured

Checkout the makefile for common tasks

## Development Phase and Collaboration

This project is still greenfield and actively evolving. Default to minimal-diff changes; do broader re-architecture only when explicitly requested or required to remove a blocker.

Strict collaboration rule:
1. If something looks messy, fragile, or suboptimal, tell the developer explicitly.
2. If you see a materially better approach, propose it before or alongside implementation.
3. Do not silently continue with questionable code just to ship quickly; actively ask questions and seek clarification.
4. Treat this as collaborative engineering: surface tradeoffs, risks, and alternatives, then align with the developer.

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
