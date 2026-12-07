# Contextual permissions handoff

Implemented on 2026-10-22. No commits, pushes, backend deployment, native builds, local native tools, dependency changes or env-file reads were performed. The existing dirty checkout was preserved. Speech recording/transcription and the notes/composer implementation remain the dictation agent's responsibility.

## Behavior and entry points

| Entry point | Current behavior |
| --- | --- |
| Launch, sign-in, onboarding completion | No camera, microphone, Photos or notification requests. The root mounts the explanation provider without requesting anything. |
| Dictate in chat, onboarding notes or workout notes | `ensureMicrophonePermissionAsync(): Promise<boolean>` checks current access and requests only microphone access when the user starts dictation. The dictation agent has integrated this export into `lib/speech/audio-recording.ts`. False means canceled, denied or unavailable and should return quietly to typing. |
| Take photo in chat/session conversation | Checks camera access immediately before camera launch. Camera is independent of Photos and microphone. Android below API 29 additionally requires legacy write access for Expo's camera launcher; this is the only storage request. |
| Photo library | Opens the system photo picker directly with images only and editing disabled. No read-library permission check or request. Previous denied/limited library access does not gate selection. |
| Choose files | Opens DocumentPicker and copies selected images to the app cache. No broad file permission. |
| First rest timer | Runs without requesting access. Shows an optional Enable rest alerts action when notifications are unavailable through permission denial. The explanation says what background alerts do and that the timer still works in Reed. |
| Enable rest alerts | Explicitly requests notifications. A new grant refreshes the running timer's scheduled alert without changing its deadline. |
| You / Preferences / Coach updates | Explicitly enabling requests notification access. A canceled/denied attempt does not enable the account preference. Disabling retains existing device/account behavior. |
| Push registration, token rotation, foreground | Checks existing notification access only. Already-authorized devices retain registration. Revoked access disables that installation; returning from Settings rechecks without prompting. |
| Scheduling, restoring or immediately showing alerts | Checks current access only. No permission UI or OS requests in these paths, including background work. Existing channel sounds, cancellation and foreground handler behavior are preserved. |
| Decorative device motion | Existing native glow checks availability and existing permission only. It never requests motion access. |

The current onboarding has no camera/photo caller. Its body reference images are bundled artwork. Notes use the shared dictation entry point. App-private audio files and selected-image cache files do not require broad media/storage access. There is no external-storage directory request or all-files-access flow.

## Permission rules

- The initial camera/microphone/alerts action opens the OS prompt directly. Feature context and iOS purpose strings explain the purpose. There is no repeated first-use preprompt or launch-time permission funnel.
- A rejected OS request receives one concise Reed explanation with the usable alternative. It does not immediately open Settings or request again.
- A later explicit attempt can show a retry rationale on Android when `canAskAgain` is true. Continue requests once; cancellation, Back, Escape, drag or backdrop returns false.
- When the OS cannot ask again, the explicit feature attempt offers Open settings and a way to continue without the feature. Browser microphone denial explains browser site settings instead of linking to native app settings.
- Settings return never automatically records, captures a photo or requests again. Foreground reads refresh previously used capabilities and notification consumers. The user starts capture again explicitly.
- Requests share only in-flight work. They serialize across capabilities and deduplicate concurrent calls for the same capability. No granted/denied result is kept as a permanent process-level permission cache.
- Browser microphone status uses `navigator.permissions.query`. The installed Expo Audio web status getter can call `getUserMedia` as a fallback, so it is deliberately avoided. Browsers without that query attempt access only on the explicit Dictate action.
- Web photo, camera capture and file inputs are opened within the menu tap. The menu no longer waits for an animation before opening them, preserving mobile browser user activation.

## Implementation paths

- `lib/app-permissions.ts`: microphone/camera adapters, safe browser query and Android legacy camera write-only exception.
- `lib/permission-coordinator.ts`: serialized requests, fresh checks and denial/retry/blocked policy.
- `lib/permission-prompts.ts`: shared explanation content and presenter registration.
- `lib/permission-runtime.ts`: shared coordinator and change notifications.
- `components/ui/app-permission-provider.tsx`, `app/_layout.tsx`: one independent ReedSheet host beside the application/provider tree, above onboarding and existing feature sheets. No proactive requests. Early cancellation waits for the opening detent to settle, then explanations wait for `onDismiss` before resolving. Request-specific keys/callbacks prevent a late dismissal from resolving a newer request. Web dialog semantics, focus, Tab containment and capture-phase Escape preserve the source sheet beneath the explanation.
- `lib/background-alerts.ts`: separates read-only notification access from explicit requests; creates an Android channel before the runtime prompt; accepts existing iOS authorized, provisional and ephemeral access.
- `lib/push-notifications.ts`, `lib/push-device-lifecycle.ts`, `lib/push-device-provider.tsx`: passive registration versus explicit opt-in, foreground refresh and preserved serialized logout/device writes.
- `lib/use-permission-revision.ts`, `lib/use-scheduled-alert.ts`: refresh scheduled alerts on notification changes/foreground, with existing cancellation and generation guards.
- `components/reed/use-reed-attachments.ts`, `components/reed/composer-menu.tsx`: camera gating, permissionless pickers, picker concurrency/cancellation/error handling and web tap timing. Existing composer layout was preserved.
- `components/home/you-sheet.tsx`: Coach updates requests access only on enabling, preserves preferences on cancellation and removes Android-only recovery wording.
- `components/workout/rest-alert-opt-in.tsx`, `workout-exercise-rest-view.tsx`, `workout-timeline-page.tsx`: optional rest-alert action beside the running timer. `workout-surface.tsx` no longer reports missing notification permission as a timeline error.
- `components/workout/use-rest-background-alerts.ts`, `workout-rest-effects.tsx`, `workout-session-runtime.tsx`: removes the automatic permission request and clears the previous denial flag after a successful schedule.
- `app.config.ts`, `plugins/with-picker-permissions.cjs`: native purpose strings and minimal media declarations. `AGENTS.md` records the SDK exceptions.

## Native configuration and existing binaries

The microphone purpose string is `Reed records your voice to turn spoken notes into editable text.` Camera explains training photos the user chooses to attach. The ImagePicker and Audio plugins use the same microphone purpose string; ImagePicker must not set microphonePermission=false because that blocks RECORD_AUDIO globally on Android.

iOS Photos usage description is disabled because the current images-only PHPicker flow does not request library access. Android READ_EXTERNAL_STORAGE, READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_AUDIO and READ_MEDIA_VISUAL_USER_SELECTED are blocked. WRITE_EXTERNAL_STORAGE remains only through API 28, with an explicit manifest merger override. The installed Expo camera source still requires it below Android 10. Modern Android camera/photo/file use does not request storage access.

These native configuration changes require later authorized EAS client and standalone builds/reinstallation. JavaScript changes can run in an existing development client, but its existing Info.plist/manifest does not change through Metro. Native config introspection is not a compiled or merged binary inspection. No build or deployment was started.

The existing SCHEDULE_EXACT_ALARM declaration is unchanged. Reed does not request exact-alarm special access. Notification delivery may be approximate under platform scheduling/power restrictions. Individual Android notification channels, iOS alert/sound presentation settings and remote APNs/FCM delivery still need device checks; global permission alone cannot establish audible delivery.

Development-client local-network access belongs to Metro/dev-client setup, not Reed's feature permission flow. Use a standalone binary when checking that normal app launch presents no feature permission prompts.

## Validation

- Focused suite passed **40 tests**:
  `npx tsx --test --test-timeout=15000 tests/app-permissions.test.ts tests/permission-integration.test.ts tests/frontend-lifecycle.test.ts tests/push-device-lifecycle.test.ts tests/sounds.test.ts tests/workout-rest-cues.test.ts`.
- New tests execute the production permission adapters, notification registration/scheduling functions, attachment hook and explanation provider. They cover no startup/mount request, separate capability calls, first denial, retry cancel/continue, blocked Settings/cancel, browser Settings guidance, revocation, read-only resume, concurrency, legacy write-only camera access, picker cancel/error, provisional authorization and dismissal before focus recovery. The provider test mocks gorhom's lifecycle; the live browser checks below exercise the actual shared sheet.
- Existing rest cancellation, sound replacement, deadline, foreground cue and logout serialization checks pass. The only change to the existing `tests/frontend-lifecycle.test.ts` rest tests is the React Native AppState mock required by foreground invalidation. The dictation agent's speech tests were preserved.
- `npm run typecheck` passed after the concurrent speech edits settled.
- ESLint passed with zero warnings on touched source files, new permission tests and the config plugin.
- `EXPO_NO_DOTENV=1 npx expo config --type introspect --json` passed. The inspected config has the expected microphone/camera strings, no Photos purpose string, explicit media-read removals and WRITE_EXTERNAL_STORAGE maxSdkVersion 28. Only selected permission fields were reported; no env files were read.
- `EXPO_NO_DOTENV=1 npx expo-doctor` passed 19/20 checks. Its only failure is existing patch-version drift in 16 Expo packages, including expo 58.0.14 versus 58.0.17 and expo-audio 58.0.9 versus 58.0.10. No dependencies were changed for this task.
- Scoped `git diff --check` passed. The checkout-wide check reports an unrelated new blank line at EOF in `convex/coachOutreachAgent.ts`; that file was not edited here.
- Live Chromium at `https://reed.localhost` used the existing disposable design account. A cold reload with getUserMedia instrumentation recorded zero startup calls and zero permission sheets. Injected browser permission denial displayed one real Reed explanation; Keep typing closed it and the composer accepted focus/text. Repeated opening and Escape recovery were checked. Browser denial injection checks app behavior, not an actual iOS/Android system alert.
- Nested profile-notes QA reproduced a gorhom dismissal race when canceling during opening. After the fix, three immediate open/close cycles over that source sheet passed, using Keep typing, Escape and Keep typing. Each showed one explanation, retained the source editor and accepted edits afterward. QA restored the previous note and canceled editing; nothing was saved. The regression test covers early cancellation and a stale dismissal from a previous request.
- T3 preview inspection timed out twice with `Preview automation snapshot timed out after 15000ms.` The installed Playwright CLI fallback worked. Concurrent Fast Refresh briefly reset feature context; full reload restored it. Use cold reload when reviewing this dirty checkout.

No physical-device permission tests, store submission or reviewer certification were performed. No authenticated server transcription or notification delivery claim is made by this handoff.

### Continuation verification

Resumed the existing implementation after the interrupted run on 2026-10-22. No permission source changes were needed. The same 40 focused tests, `npm run typecheck`, scoped `git diff --check` and ESLint on all permission-owned source/config/test files passed again. ESLint used `--no-ignore --max-warnings 0`.

T3 preview snapshots again timed out twice with `Preview automation snapshot timed out after 15000ms.` The existing Playwright QA session had an outstanding file chooser from the interrupted run. Resolving that stale chooser with the bundled favicon produced a DOM removal error. A full reload cleared it, and the subsequent microphone checks completed with zero browser errors. No attachment or message was sent.

Fresh browser assertions instrumented `getUserMedia` before cold reload. Startup made zero microphone requests and showed no permission explanation. An explicit voice action made exactly one request and showed the denial explanation. Keep typing closed it, the composer accepted text, and the temporary draft was cleared. A second explicit attempt reopened one explanation; Escape closed it and the composer accepted focus. With browser permission status set to denied, another explicit attempt showed browser site-settings guidance, offered no native Settings button and made no microphone request. These are injected browser-state checks, not physical OS permission tests. The QA browser session was closed afterward to remove its injected permission overrides.

## Physical-device matrix still required

Run these checks on a newly built iOS development client and standalone TestFlight binary, Android 13+ and Android 10–12. Include Android 7–9 if Reed continues supporting its SDK minimum. Repeat with VoiceOver/TalkBack, large text and Reduce Motion.

| Scenario | Expected result | Status |
| --- | --- | --- |
| Fresh install, cold launch, sign-in, full onboarding, foreground return | No camera, Photos, microphone or notification request until the matching feature is used. Declining optional features never blocks app readiness. | Pending devices |
| First Dictate from chat, onboarding notes and workout notes | One microphone OS request, correct purpose string; granting starts only that requested capture. No storage/Photos/notification prompt. | Pending devices |
| Microphone deny, retry, Android one-time grant/auto-reset, Settings revoke | Text remains usable. Android retry rationale can be canceled. Blocked recovery offers Settings only on another explicit attempt. No request loop on resume. | Pending devices |
| Source sheet already open, then permission explanation | One explanation over the notes/profile sheet. Back/cancel closes only the explanation. Typing and draft remain available afterward; reopen works. | Pending devices |
| Camera first use, deny, blocked, no camera hardware, system cancel | Correct camera prompt/recovery and no empty attachment. Photos/Files remain alternatives. No microphone prompt. | Pending devices |
| Android API 24–28 camera | Legacy write-only access requested only here. Denial/blocked recovery works; gallery/file selection remains available without it. | Pending legacy device |
| Photos access denied, limited or revoked | Images-only system picker still opens and returns the chosen asset. Cancel is harmless. No broad library prompt or request to expand limited access. | Pending devices |
| Files and app-private dictation journal | System picker grants only selected files; cache/read/retry/delete works without broad storage permission. | Pending devices |
| First running rest, paused/restored rest, screen navigation | No permission prompt from scheduling. Timer and foreground cue work without notifications. Optional action appears when denied. | Pending devices |
| Enable rest alerts / Coach updates on Android 13+ and iOS | Channel exists before Android runtime request. A denial leaves feature optional. Grant preserves token registration and schedules the remaining rest deadline once. | Pending devices |
| Notifications already allowed/provisional, then revoked or re-enabled in Settings | Passive registration/scheduling remain functional; foreground rechecks current access. No automatic OS prompt or capture. Verify iOS quiet delivery and Android channel-specific settings separately. | Pending devices |
| Locked/background timer, silent mode, DND, battery restrictions | Verify actual delivery/timing/sound separately from permission state. Foreground cues do not duplicate background sound. | Pending devices |
| Notification opt-out/sign-out during in-flight registration | No late device re-enable; cold launch and future sign-in respect existing backend/device behavior. | Pending devices |

## Sources

- [Expo SDK 58 ImagePicker](https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/): images-only system picker, camera permission, web user activation, library/video distinction and config options. Installed native source was also read to confirm the pre-Android-10 camera write requirement.
- [Expo SDK 58 Audio](https://docs.expo.dev/versions/v58.0.0/sdk/audio/): recording permission API and native configuration. Installed `expo-audio/src/AudioModule.web.ts` confirms the status-getter fallback that may prompt.
- [Expo SDK 58 Notifications](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/): non-prompting permission reads, Android channel ordering, iOS authorization states and approximate/exact-alarm behavior.
- [Expo SDK 58 DocumentPicker](https://docs.expo.dev/versions/v58.0.0/sdk/document-picker/) and [FileSystem](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/): selected-file handoff and app cache/private files.
- [Apple HIG Privacy](https://developer.apple.com/design/human-interface-guidelines/privacy/): in-context requests, meaningful purpose strings and avoiding unnecessary pre-alert UI. Apple's single-button pre-alert guidance is one reason the initial feature action opens the OS request directly instead of adding a two-button iOS preprompt.
- [Apple App Review Guidelines 5.1.1](https://developer.apple.com/app-store/review/guidelines/#privacy): data minimization, permission respect and system pickers. Store privacy disclosures and any AI/transcription consent remain release-owner work; OS permission alone is not that consent.
- [Android runtime permission guidance](https://developer.android.com/training/permissions/requesting): contextual requests, cancellable rationale, feature alternatives, permanent denial and fresh checks before access.
- [Android photo picker](https://developer.android.com/training/data-storage/shared/photo-picker): selected media access and document-picker fallback without a broad media permission.
- [Android notification runtime permission](https://developer.android.com/develop/ui/compose/notifications/notification-permission): Android 13+ opt-in and system-dialog dismissal behavior.
