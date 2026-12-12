# iOS development and TestFlight

All native compilation runs on EAS. These commands do not run Xcode or compile on the local machine.

## Development on an iPhone

The `development` profile builds **Reed Development**, bundle identifier `com.oooflabs.reed.development`, scheme `reed-development`. It includes `expo-dev-client`, uses the EAS `development` environment, and installs directly through EAS with ad hoc signing.

Register the iPhone once:

```sh
make ios-device-register
```

Open the registration link on the iPhone and complete device registration. Include that device when EAS creates the provisioning profile. New Apple memberships can take 24–72 hours to process a device before it can be provisioned.

Build the client in the cloud and install it from the resulting EAS link:

```sh
make ios-dev-client
```

On the iPhone, enable **Settings → Privacy & Security → Developer Mode**, restart, then confirm **Turn On** and enter the passcode. This is a one-time requirement for this direct-installed development client; the TestFlight app does not need it. Start Metro with the same public configuration as the cloud build:

```sh
make expo-dev
```

Open Reed Development and connect to Metro using its QR code or URL. This shared command serves both iOS and Android development clients; `make ios-metro` remains an alias. Keep the phone and computer on a network where they can reach each other, or, away from that network (cell data, another Wi-Fi), start `make expo-dev-tunnel` instead: it serves Metro at a public `https://….on.expo.app` address through Expo's own tunnel (no ngrok), printed as "Waiting on exp+…://…". In Reed Development choose **Enter URL manually** and paste the `https://` part. It is slower than the local network, and bundled images load from the computer over it, so one may fail to appear the first time (reload). Keep the computer awake while testing (`caffeinate -is make expo-dev-tunnel`). JavaScript and UI changes use Fast Refresh. Native dependency, SDK, entitlement, and native configuration changes require another cloud build. This client does not go through TestFlight. See the [main workflow](../README.md#daily-development-and-when-to-rebuild) and [reusable template](expo-development-template.md).

The owner's iPhone was registered with Apple and included in an active ad hoc profile during initial setup. The development build can reuse that profile for the same phone. A new phone needs registration and an updated profile.

## Dictation

Chat, session notes and onboarding notes record first, then transcribe after Stop.
`lib/speech/transcription-api.ts` calls only the local `modules/reed-speech` bridge;
there is no cloud transport or fallback, and web shows no microphone
(`lib/speech/dictation-support.ts`).

- **iOS** uses Apple `SpeechAnalyzer` / `SpeechTranscriber` on iOS 26+ and resolves the
  device's preferred language to a supported speech locale. Apple manages the language
  models and may download one on first use. Older iOS versions report on-device
  dictation as unavailable. The normal microphone permission is enough; the bridge does
  not request the separate `SFSpeechRecognizer` authorization or use Apple's server
  recognizer.
- **Android** uses `SpeechRecognizer.createOnDeviceSpeechRecognizer` on Android 13+. The
  saved clip (recorded at 16 kHz on Android) is decoded with `MediaCodec` to 16 kHz mono
  16-bit PCM and streamed through a pipe as `EXTRA_AUDIO_SOURCE`, in a segmented session
  that ends when the pipe closes. Android 12 and older, or a phone without an on-device
  recognition service, report dictation as unavailable. A supported language that is not
  installed starts the system model download and leaves the clip for retry.

Each attempt, including a first-use model download, is bounded by the four-minute job
deadline. Failures keep the saved clip for retry or discard and show Reed's own copy,
never a platform message. Native error codes are listed in
`modules/reed-speech/src/ReedSpeech.types.ts`.

A new EAS development-client/TestFlight build and reinstall is required to include the
module. An older installed client reports dictation as unavailable rather than crashing.
No native compilation or physical-device verification is implied by a Metro export.

After installing the rebuilt client, verify on a physical iPhone and an Android 13+ phone:

1. Dictate exercise names, loads, reps and a longer passage with pauses in chat and both
   note editors. Check punctuation and mixed-language speech manually. The operational
   event `speech.transcription` records `speech.engine` (`apple_on_device` or
   `android_on_device`) and the error code, without transcripts, file paths or audio.
2. After the language model is installed, repeat in airplane mode: transcription should
   fill the editable draft. Sending a chat message still requires the backend.
3. On Android, dictate a clip of several minutes and compare the transcript's end with
   what was said, and how long it took against the four-minute deadline: this confirms
   the recognizer honors the segmented session and keeps up with a long file.
4. Check an unsupported device (Android 12, iOS 18) and an uninstalled language: the
   clip must stay retryable with calm copy.
5. Cancel/discard while transcribing, leave the editor and switch accounts. Late results
   must not append. Retry the same clip and start another clip to verify that an old
   cancel does not stop the new attempt.

References: [Apple SpeechAnalyzer](https://developer.apple.com/documentation/speech/speechanalyzer),
[model assets](https://developer.apple.com/documentation/speech/assetinventory),
[Android RecognizerIntent](https://developer.android.com/reference/android/speech/RecognizerIntent),
[Android SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer).

## Standalone testing with TestFlight

The `testflight` profile builds **Reed**, bundle identifier `com.oooflabs.reed`, scheme `reed`, with Release compilation and store signing. The separate identifier allows it to coexist with Reed Development on the same phone. Existing Android package identifiers remain unchanged.

The iOS identifiers use the oooflabs brand independently of the Expo username and the Apple membership's current legal name.

This profile deliberately uses the EAS `development` environment for the current private beta. `REED_APP_VARIANT=production` selects Reed's permanent name and identity; it does not select the backend. EAS's `environment` and the injected `EXPO_PUBLIC_*` settings select the backend. This is not a public production release. Do not promote a development-backed beta binary to the App Store.

After first-time signing and submission setup:

```sh
make ios-testflight
```

This uploads the current working tree, builds in EAS, increments the iOS build number remotely, and automatically submits that exact build through EAS Submit. It does not submit for public App Review or publish to the App Store. The command is noninteractive after credentials and the App Store Connect app ID are configured.

```sh
make ios-testflight-status
```

Apple must finish processing before installation. The intended internal tester must have access through a TestFlight internal group. Install Apple's TestFlight app on the iPhone and accept the internal testing invitation. A successful EAS upload alone does not establish tester access. Internal testers are App Store Connect users; external testing is a separate flow.

TestFlight builds contain the JavaScript bundle and run without Metro. They do not hot reload. Run `make ios-testflight` again for a replacement beta after a native change; JavaScript-only changes go over the air with `make ios-update MESSAGE="..."` ([ota-updates.md](ota-updates.md)).

If a cloud build succeeds but its upload fails, fix the upload issue and reuse the successful build rather than compiling again:

```sh
EXPO_NO_DOTENV=1 \
EXPO_ASC_API_KEY_PATH="$HOME/.config/reed/apple/AuthKey_Q6F666S4RG.p8" \
pnpm dlx eas-cli@25.2.0 submit --platform ios --profile testflight --id BUILD_ID --non-interactive
```

Use the explicit successful EAS build ID. `--latest` can select a development-client build instead of the standalone TestFlight build.

## First-time setup

1. Confirm the permanent bundle identifier before registration. It identifies the app on Apple, independently of the display name and backend, and must remain stable for future updates.
2. Resolve any Apple Developer membership or App Store Connect agreement requirements as the Account Holder.
3. Sync the current public development configuration with `make eas-env-sync ENV=dev`. EAS needs `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_CONVEX_URL`, and `EXPO_PUBLIC_CONVEX_SITE_URL`. Do not upload backend secrets as public variables.
4. Confirm the development Clerk instance accepts `reed://sso-callback` for the TestFlight identity, in addition to `reed-development://sso-callback` for the client. Email/password testing does not replace this SSO check.
5. Configure iOS signing with `EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 credentials:configure-build --platform ios --profile testflight`. Let EAS manage the distribution certificate and provisioning profile. First-time signing may require an interactive Apple Account login or a key with the necessary Apple Developer permissions.
6. Create or select the App Store Connect app with the confirmed bundle identifier. Set its numeric ID as `submit.testflight.ios.ascAppId` in `eas.json`. Creating the app record can require an Apple Account web session; an API key alone does not establish that it can create the record.
7. The submission profile uses the provided team API key directly. Its private `.p8` is stored at `~/.config/reed/apple/AuthKey_Q6F666S4RG.p8` with mode `0600`, outside the repository. The npm commands supply that path by default. CI or another computer can supply `EXPO_ASC_API_KEY_PATH` instead. The key ID and Issuer ID in `eas.json` are public identifiers, not the private key. EAS's interactive key-management menu requested an Apple Account login for uploading an existing key; the supported direct-key submit profile avoids that login.
8. Create an internal TestFlight group with automatic distribution and add the owner's App Store Connect user. No external tester distribution or public release is part of this setup.
9. Register the iPhone and configure the separate development client's signing, then run the cloud commands above.

EAS reuses the signing certificate and provisioning profile for subsequent builds. Submission reads the private API key from the path above. Future CI also needs Expo authentication through `EXPO_TOKEN`. Do not add a token or signing key to the repository. Signing certificates and provisioning profiles can expire; one-command operation assumes valid credentials and Apple agreements.

The registered Apple team is `LFJY887CD3`. The App Store Connect record is **Reed: Your Training Coach**, app ID `6824571083`, SKU `oooflabs-reed-ios`. The installed app's name remains **Reed**. Both iOS identifiers have push notifications and Apple sign-in enabled. `reed://sso-callback` and `reed-development://sso-callback` are allowlisted in the existing development Clerk instance.

The **Internal Testers** group has automatic access to all builds, and the account holder has been added. TestFlight invitation acceptance and installation still happen on the tester's iPhone. The status command has been verified against App Store Connect using the direct API key.

EAS CLI 25.2.0 can print `App Store Connect credentials are incomplete, skipping TestFlight setup` when the API key is supplied through the submit profile rather than its separate environment variables for optional group setup. This message does not describe an upload failure. The internal group is already configured through App Store Connect; verify the actual submission and Apple build states with the status command.

The separate Apple Push Notifications service key has not been configured in EAS. The app's push entitlement is enabled, but remote push delivery is not verified by this build and install setup. This does not block signing or TestFlight upload.

The iOS profiles pin Node `24.22.0`, which meets the current dependency requirements. `SHARP_IGNORE_GLOBAL_LIBVIPS=1` selects Sharp's packaged binaries instead of compiling against the EAS worker's global image library. The first cloud attempt stopped at that dependency install, before native compilation; the corrected attempt passed dependency installation.

The iOS commands disable dotenv loading and use EAS's saved public settings. They do not depend on local `.env` files. `.easignore` excludes env files, signing keys and scratch artifacts. It intentionally includes locally generated `convex/_generated` bindings in the source upload, even though git ignores them. Generate those bindings with the existing Convex workflow before building from a fresh checkout. These iOS commands do not deploy or migrate the backend.

The default app icon is a 1024×1024 PNG without an alpha channel. `ios.config.usesNonExemptEncryption=false` declares the current app's exempt encryption usage, including ordinary OS-provided HTTPS and secure storage. Reassess that declaration if custom non-exempt cryptography is added.

## Initial cloud builds

- Standalone TestFlight binary: version `1.0.0`, build `2`, [EAS build 351b5320](https://expo.dev/accounts/farzin.nasiri/projects/reed/builds/351b5320-67e7-4821-b9d8-e55a00bacadb). Cloud build finished. Its downloaded IPA has the expected bundle identifier, installed name, version, build number and export-compliance declaration; the main executable's signature and Apple certificate chain passed offline verification.
- Development client: version `1.0.0`, build `1`, [EAS build ac74e887](https://expo.dev/accounts/farzin.nasiri/projects/reed/builds/ac74e887-376e-4628-96a0-a2feb7916169). Cloud build finished and is signed for the registered iPhone.
- [EAS submission 959c4ca0](https://expo.dev/accounts/farzin.nasiri/projects/reed/submissions/959c4ca0-eca5-4531-ab70-95599f062720) was canceled while queued after the development client exposed a mascot startup error. Do not submit build `2`: its embedded JavaScript predates the explicit worklet directives on the mascot and glow pause modifiers, and the glow palette props needed across Skia's separate React root. The development client receives these JavaScript corrections through Metro; a standalone TestFlight binary needs a new cloud build. Upload and Apple processing status must be checked independently of a successful cloud build.
- The owner confirmed the corrected development app opens, signs in with Google, and backgrounds/resumes without errors. `make ios-testflight` then created version `1.0.0`, build `3`: [EAS build 66687227](https://expo.dev/accounts/farzin.nasiri/projects/reed/builds/66687227-0929-4ad1-9444-ac1866debedb), with [automatic submission b82a05a4](https://expo.dev/accounts/farzin.nasiri/projects/reed/submissions/b82a05a4-9249-478b-8702-d86259116037). The cloud build finished, and the downloaded IPA's identity, App Store profile, main executable signature, Apple certificate chain and exempt-encryption declaration passed verification. EAS submission is `FINISHED`. Apple received the upload at `2026-10-19T17:01:25Z`.

At `2026-10-19T17:12Z`, Apple build `f30ed1c0-f89b-46fc-ab9b-e95f4768994b` was `VALID`, unexpired, and declared `usesNonExemptEncryption=false`. Its internal state was `IN_BETA_TESTING`. The build belongs to **Internal Testers**, group `b75d1f61-2852-46fa-9ab3-d5a9b422d507`, with explicit membership and automatic access to all builds. The existing owner tester `a3ff2428-d5a5-4dfb-abfd-8c22b62b39a3` was `INVITED`; Apple had already issued the invitation, so no duplicate was sent. Upload, processing and internal availability are verified. The temporary ten-minute monitor is complete.

The owner can open the invitation on the iPhone, choose **View in TestFlight**, accept testing and install **Reed 1.0.0 (3)**. TestFlight installation and operation of this standalone binary remain device checks for the owner; the confirmed development-client checks above do not establish them. Future beta builds use `make ios-testflight` and reuse the configured internal group.

## References

- [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/)
- [iPhone Developer Mode](https://docs.expo.dev/guides/ios-developer-mode/)
- [EAS internal distribution and device registration](https://docs.expo.dev/build/internal-distribution/)
- [Expo's TestFlight flow](https://docs.expo.dev/submit/testflight/)
- [Automated EAS submissions](https://docs.expo.dev/build/automate-submissions/)
- [Apple internal testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)
