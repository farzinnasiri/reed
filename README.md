# Reed

Expo, Expo Router, Clerk, and Convex app. Clerk manages sign-in; Convex owns app data and verifies Clerk's `convex` JWT. Development and production keep separate auth, backend and EAS settings.

The app uses Expo SDK 58 (`expo ~58.0.14`), React Native 0.88.0 and the SDK-matched Reanimated/Worklets packages. Daily native work uses **Reed Development + Metro**. Native compilation runs on EAS; starting Metro does not build a native app.

## Choose how to run the app

| Path | Use it for | Command | Needs Metro / Fast Refresh? |
| --- | --- | --- | --- |
| Expo Web | Browser UI, routing and web behavior | `make dev` | Yes / browser refresh |
| Expo Go | Optional quick previews when its SDK and bundled native modules support the code | `make expo-go` | Yes / yes |
| Development client | Daily work on an actual iPhone or Android, native features and SSO | `make expo-dev` | Yes / yes |
| Standalone Android APK | Test the app without a laptop or development tools | `make android-arm-dev` | No / no |
| TestFlight | Test the iOS Release build, launch, persistence, permissions and background/foreground behavior | `make ios-testflight` | No / no |

Expo Go is a prebuilt app with a fixed set of native modules. A development client is our own app binary with Reed's native dependencies and development tools. Metro serves JavaScript to either one; Fast Refresh applies supported code changes while it runs. Expo Go previews do not establish that native SSO, custom schemes, notifications or the release binary work. Use the development client for Reed's normal native workflow.

For an optional Expo Go preview, install the SDK-compatible Expo Go app and run `make expo-go`. On a physical iPhone, sign into Expo Go and Expo CLI with the same Expo account. This command uses the same saved development settings as the development client; it does not build an app.

Our EAS-built development client on a physical iPhone and TestFlight both require a paid Apple Developer membership. Expo Go and Android APK development do not require that Apple membership. Direct iPhone installation also needs device registration and Developer Mode; TestFlight does not need those steps. See [iPhone setup](docs/ios-testing.md).

## Development setup

1. Create `.env.dev` from the local example. Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` to the development Clerk instance's `pk_test_...` key, and set `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CONVEX_SITE_URL` to the development Convex deployment. Set `CLERK_JWT_ISSUER_DOMAIN` to that Clerk instance's Frontend API URL, including `https://`.
2. In the Clerk development instance, enable email/password, email-code verification, and Apple and Google under Social connections. Set the password minimum to 12 characters. Create a JWT template named `convex` with audience `convex`. Allowlist `reed-dev://sso-callback`, `reed-development://sso-callback` and `reed://sso-callback` for the standalone Android dev app, development clients and TestFlight identity, plus `https://reed.localhost/sso-callback` for browser SSO. These are already configured in the current Reed development instance.
3. Run `pnpm install`, then `make convex-env-push ENV=dev` and `make convex-dev`. The first command sets the Convex deployment's Clerk issuer; the second deploys the matching auth config and generates `convex/_generated`. Keep that backend watcher in a separate terminal when needed.
4. Log in to EAS if needed, then run `make eas-env-sync ENV=dev` once to send the public app configuration to EAS. Repeat it when those settings change. Agents must not read local env files; the owner runs this sync command. Cloud development-client builds, `make expo-go` and `make expo-dev` use EAS's saved `development` settings and disable local dotenv loading.
5. Build and install a development client once with `make ios-dev-client` or `make android-dev-client`. Register an iPhone first with `make ios-device-register`. Install from the EAS build link. First-time Apple signing may require interactive setup; see [the iOS runbook](docs/ios-testing.md).
6. Start `make expo-dev`, open **Reed Development**, and connect to Metro. Keep the device and computer on a reachable network. For browser work, start `make dev` and use `https://reed.localhost`.

Reed's sign-in and sign-up forms use Clerk custom flows. A test email address in Clerk may require a `424242` verification code and, on subsequent sign-ins, an additional client-trust email code. Convex mutations must wait until Clerk's token has authenticated with Convex.

## Daily development and when to rebuild

```sh
make expo-dev           # daily native work; one Metro server for iOS and Android
make expo-dev-tunnel    # the same for a phone on another network (docs/ios-testing.md)
# Edit JavaScript/TypeScript and use Fast Refresh on the phone.
```

| Change | Development client | Standalone APK / TestFlight |
| --- | --- | --- |
| JavaScript, TypeScript, styles, ordinary bundled images, worklet code | Fast Refresh or a full reload | New cloud build |
| Public app configuration / API URLs | Sync EAS settings, then restart Metro | New cloud build |
| Backend functions | Sync the development backend; an app build does not deploy it | Same, provided the API remains compatible |
| Native dependency/version, Expo SDK, config plugin, entitlements, permissions, scheme, icon or other native configuration | New cloud client build and reinstall | New cloud build |

Use `make expo-dev-clean` for a suspected Metro cache problem. It clears the JavaScript bundler cache; it cannot add a missing native module. Check cold launch, sign-in, permissions and background/resume with full reloads and the standalone beta too: Fast Refresh can preserve state that a new launch does not. Browser checks do not establish physical-device behavior.

`make ios-metro` is an alias for `make expo-dev`. The older `make expo ENV=dev` and `make expo-clean ENV=dev` retain their local-env, automatic-launcher behavior for compatibility; use the explicit commands above for the standard flow. These shared native commands always use the development EAS environment. `ENV=prod` does not switch them to production.

## Standalone testing and app identity

After verifying changes in the development client:

```sh
make ios-testflight         # cloud build + automatic upload of that build
make ios-testflight-status  # Apple processing and beta availability
make android-arm-dev       # cloud-built standalone dev-backend APK
```

`make ios-testflight` uploads the current working tree, increments the remote iOS build number and submits that exact binary. EAS must finish the build and upload, then Apple must process it and grant the intended tester access. Install through Apple's TestFlight invitation when available. A queued submission is still pending. If only an upload fails, reuse its successful build ID rather than rebuilding. The [iOS runbook](docs/ios-testing.md) covers signing, recovery, credentials and processing checks.

| Installed app | Identity | Runtime / backend |
| --- | --- | --- |
| Reed Development | iOS `com.oooflabs.reed.development`; Android `com.farzinnasiri.reed.development` | Development client + Metro / development |
| Reed Dev | Android `com.farzinnasiri.reed.dev` | Standalone APK / development |
| Reed | iOS `com.oooflabs.reed` | Standalone TestFlight Release / development for the current private beta |
| Reed | Android `com.farzinnasiri.reed` | Standalone production APK / production |

Build type, installation channel, app identity and backend environment are separate choices. Reed's `testflight` profile uses store signing and Release compilation with the **EAS development environment**. `REED_APP_VARIANT=production` selects its permanent identity, not its backend. EAS `distribution: internal` means direct installation, including ad hoc signing on iOS; it is different from TestFlight internal testing.

The App Store Connect listing is **Reed: Your Training Coach**; the installed app is **Reed**. Keep the registered identifiers stable. TestFlight upload does not publish an App Store release. JavaScript-only changes ship over the air with `make ios-update MESSAGE="..."`; native changes need a new binary ([docs/ota-updates.md](docs/ota-updates.md)).

For another Expo project, use the [copyable workflow template](docs/expo-development-template.md). It separates the command/profile conventions from Reed's IDs, credentials and backend setup. `make help` lists the current commands by purpose.

## Production preparation

Production Clerk is not active yet. The development-backed TestFlight beta above is intentionally private. Before preparing a public production release:

1. Create a Clerk production instance with a production domain. Enable the same sign-in methods and 12-character password minimum, configure Apple and Google with your own production credentials, create its own `convex` JWT template with audience `convex`, and allowlist `reed://sso-callback`. Register the production Android package and iOS bundle identifier in Clerk's Native applications settings as needed.
2. Set `.env.prod` with that instance's `pk_live_...` publishable key, its Frontend API URL as `CLERK_JWT_ISSUER_DOMAIN`, and the production Convex URLs. Keep the Clerk secret key out of the app bundle. This client does not need it.
3. Run `make convex-deploy` only when activating the production deployment. It pushes the production Clerk issuer to Convex before deploying the auth config. `make android-arm-prod` syncs the production public values to the EAS production environment and builds the installable Android app. It rejects a development Clerk key.

Before public release, switch the store build to the production EAS environment and verify it against the production backend. Do not promote the current development-backed TestFlight binary to the public App Store. The `convex` JWT audience and issuer must match in the Clerk instance, Convex deployment, and app build.

`convex/_generated` is deployment-generated and intentionally gitignored. No environment files or credentials belong in git.

The final coach reply uses OpenRouter with live database settings. See [coach models and settings](docs/ai-models.md) for model switching, reasoning, provider routing, and development setup.

## Frontend boundaries

The root Expo app is the sole product client on Android, iOS and web. Run `make dev` for Expo Web at `https://reed.localhost`. `control-panel/` remains a separate local administration tool. All product clients use Clerk sessions and the same Convex APIs; there is no web-specific application backend.

Generate bindings against the configured development deployment before typechecking a fresh checkout. Run `pnpm run typecheck`, `pnpm run lint`, `pnpm test`, and `pnpm run test:convex` at the root. The Convex suite runs ownership and persistence checks in an isolated test database.

## Vercel and PWA

The hosted development app is [reed-web.vercel.app](https://reed-web.vercel.app). Its `/sso-callback` URL and the local browser callback are allowlisted in the development Clerk instance. After publishing a replacement development deployment, point this alias at it with `vercel alias set <deployment-url> reed-web.vercel.app`.

`vercel.json` builds the root Expo app with `pnpm run web:build` and serves the static `dist/` output with clean URLs. Use the repository root as the Vercel Root Directory and choose the Other framework preset. Every real route, including `/sso-callback`, is exported as HTML; do not add a blanket rewrite that intercepts assets or callbacks.

Configure Vercel Preview/Development with the development values, and Production with their production counterparts:

- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_CONVEX_URL`
- `EXPO_PUBLIC_CONVEX_SITE_URL`
- `CONVEX_DEPLOY_KEY`: a secret deploy key for the matching existing Convex deployment, used only to generate ignored bindings during cloud installation. Use a deployment key, not a Convex preview-project key. Codegen does not activate backend changes.

For a real production cut, also set `REED_APP_VARIANT=production`. The web build rejects a development Clerk key only then. A normal `main` deploy of this project is still the development host. CI uses injected variables and does not load local env files. There are no `NEXT_PUBLIC_*` values or Clerk server secret in the Expo frontend. Clerk's Convex JWT issuer must match the deployment. Allowlist the hosted `/sso-callback` URL and configure your production Apple/Google credentials in Clerk before switching the live site.

`pnpm run web:build:dev` creates a local development-backend export. After linking the existing Vercel project, `REED_ENV_FILE=.env.dev pnpm run web:preview` publishes a development preview from locally generated bindings; it never promotes the live site. `pnpm run icons` regenerates native icons, the Apple touch icon and 192/512px PWA icons, including a maskable icon. The manifest enables standalone installation via the browser's install action, or Safari's Add to Home Screen. The production-only worker caches a small offline status page and icon; it never caches app code, auth traffic, API responses or personal data. An installed Reed web app still needs an internet connection for training and coaching. Worker updates wait until existing tabs close.

Authentication uses the same custom UI everywhere: Apple/Google full-page redirects on web and browser sessions on native, email/password, verification with resend, password visibility and recovery. Recovery sends an email code, verifies it, collects a new password, revokes older sessions and handles Device Trust before finalizing sign-in. No native authentication module or Android build is needed for these browser SSO flows.

Coach replies use `react-native-enriched-markdown` through `components/reed/thread/reply-markdown.tsx`, styled with Reed's existing voice tokens. Markdown checkboxes are read-only; workout actions stay in the existing widgets. The package's math, video and syntax-highlighting modules are disabled in `package.json`. Adding or upgrading this native dependency requires a new EAS development-client build and reinstall; Metro alone cannot update an installed binary. The small Markdown parser remains for Today previews.

Dictation is on-device only. iOS transcribes the saved clip with Apple `SpeechAnalyzer` (iOS 26+ on supported hardware and languages) and Android with its on-device `SpeechRecognizer` (Android 13+). No audio or transcript is sent to any server, and there is no cloud fallback: when the phone cannot transcribe, the clip stays saved for retry or discard. Web offers no dictation and shows no microphone. Recording, editable drafts and clip recovery share the same flow on both phones. The bridge is a local Expo module under `modules/reed-speech`; install a rebuilt client to enable it. See [dictation checks](docs/ios-testing.md#dictation).

`pnpm test` quotes its recursive glob so root and nested tests both run. `pnpm run lint` rejects every error and warning. Ref, effect, purity and memoization rules are errors. Reanimated mutation exceptions are scoped in `eslint.config.js`; one PanResponder registration has a documented ref-rule exception because the callbacks run on pointer events.

Frontend operational errors pass through `lib/client-observability.ts`. The final PostHog capture boundary removes raw exception messages, causes, stacks, and unapproved properties, including automatic exceptions. Stable slugs and technical operation metadata remain available. Product analytics retain their separate wrapper.

## Package manager

Use pnpm 12.16.1, pinned in `package.json`. Run `make install` to install the
locked dependencies with `pnpm install --frozen-lockfile`. Commit `pnpm-lock.yaml`
when changing dependencies. Keep each package root independent; pnpm shares package
contents through its global store. Do not commit `node_modules` or create npm/yarn
lockfiles. Dependency build permissions live in `pnpm-workspace.yaml`.
Add Expo/native packages with `pnpm exec expo install` to preserve SDK compatibility.
