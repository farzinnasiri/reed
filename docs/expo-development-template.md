# Expo development workflow template

Use these fragments when setting up another Expo project. Merge them into that project's existing files, preserving its Expo plugins, assets and settings. Replace every placeholder before registering an app or starting a cloud build. These examples use the EAS CLI version verified in Reed, `25.2.0`; choose and pin a supported version when adopting them.

## The working agreement

| Mode | Purpose | Native binary | JavaScript | Installation |
| --- | --- | --- | --- | --- |
| Expo Go | Optional preview of supported code | Expo's fixed binary | Metro + Fast Refresh | Install Expo Go |
| Development client | Daily native development | Your app with its native dependencies and dev tools | Metro + Fast Refresh | EAS link; register iPhones and enable Developer Mode |
| Preview | Standalone testing without a computer | Your Release app | Embedded bundle | APK on Android; ad hoc on registered iPhones |
| TestFlight | Test the iOS store-signed beta | Your Release app | Embedded bundle | TestFlight internal group and invitation |
| Production | Public release | Your store app | Embedded bundle | Separately authorized store release |

Default to the development client. Build it once, install it, then use Metro each day. Rebuild after native dependencies, SDK, plugins or native configuration change. JavaScript, styling and worklet edits normally need Fast Refresh or reload. Changed environment values need a Metro restart; embedded standalone app code/settings need a new binary. Backend deployment is an independent step.

Fast Refresh can preserve state, so also test full reload, cold launch, sign-in, permissions and background/resume. Expo Go and browser checks do not establish that your own native binary works. Keep Expo Go aligned with the project SDK, and use it only when the code's native modules are available there.

For this EAS cloud workflow, installing your own client on a physical iPhone and using TestFlight require paid Apple Developer membership. Expo Go, iOS simulator builds and Android APK development do not require that Apple membership. EAS account/plan limits and store memberships are separate. Do not build locally or install native tooling unless the project owner requests it.

## 1. Choose identities and environments once

Record these before first signing setup:

- App name, slug, owner and EAS project ID.
- Permanent iOS bundle ID and Android package, such as `com.example.yourapp`. Use a brand you control; it is independent of the current Expo username or Apple account's personal name.
- Development identity and scheme, such as `com.example.yourapp.development` and `your-app-development`.
- Optional standalone preview identity and scheme, such as `com.example.yourapp.preview` and `your-app-preview`.
- Store scheme, such as `your-app`, with its auth redirect registered in your provider.
- Apple team ID, numeric App Store Connect app ID, API key ID and Issuer ID. Keep the private `.p8` outside the repository.
- Backend URLs and auth instance for each EAS environment. Only app-safe values belong in `EXPO_PUBLIC_*`; they are visible in the shipped app.

Keep four choices explicit: development tools, installation channel, installed app identity, and backend environment. A TestFlight Release binary can use a development backend for private testing. Its permanent bundle ID allows the same app to go to the App Store later, with a new production-backed binary. EAS `distribution: internal` means direct installation, not TestFlight internal testing.

An illustrative `app.config.ts`, merged with the existing config:

```ts
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const variant = process.env.APP_VARIANT ?? 'development';
  if (!['development', 'preview', 'production'].includes(variant)) {
    throw new Error(`Unknown APP_VARIANT: ${variant}`);
  }
  const suffix = variant === 'production' ? '' : `.${variant}`;
  const schemeSuffix = variant === 'production' ? '' : `-${variant}`;
  return {
    ...config,
    name: variant === 'production' ? 'Your App' : `Your App ${variant}`,
    slug: 'your-app',
    version: '1.0.0',
    scheme: `your-app${schemeSuffix}`,
    ios: { ...config.ios, bundleIdentifier: `com.example.yourapp${suffix}` },
    android: { ...config.android, package: `com.example.yourapp${suffix}` },
    plugins: [
      ...(config.plugins ?? []),
      ['expo-dev-client', { addGeneratedScheme: variant === 'development' }],
    ],
    extra: { ...config.extra, eas: { projectId: 'YOUR_EAS_PROJECT_UUID' } },
  };
};
```

Install the dev-client dependency with `pnpm exec expo install expo-dev-client` and include its plugin once. Check EAS login with `eas whoami`, run `eas login` if needed, then use `eas init` to link the new project rather than copying an old project's ID. If the project has a custom dotenv loader, make it honor `EXPO_NO_DOTENV`, CI and hosting-injected settings. Register each native scheme callback in the auth provider. Decide the app's encryption/export-compliance declaration from its actual functionality.

## 2. Define EAS profiles by purpose

Merge into `eas.json`:

```json
{
  "cli": { "version": ">= 25.2.0", "appVersionSource": "remote" },
  "build": {
    "development": {
      "developmentClient": true,
      "distribution": "internal",
      "environment": "development",
      "env": { "APP_VARIANT": "development" },
      "android": { "buildType": "apk" }
    },
    "preview": {
      "developmentClient": false,
      "distribution": "internal",
      "environment": "development",
      "env": { "APP_VARIANT": "preview" },
      "android": { "buildType": "apk" }
    },
    "testflight": {
      "developmentClient": false,
      "distribution": "store",
      "environment": "development",
      "env": { "APP_VARIANT": "production" },
      "ios": { "autoIncrement": true, "buildConfiguration": "Release" }
    },
    "production": {
      "extends": "testflight",
      "environment": "production",
      "android": { "buildType": "app-bundle" }
    }
  },
  "submit": {
    "testflight": {
      "ios": {
        "bundleIdentifier": "com.example.yourapp",
        "ascAppId": "YOUR_NUMERIC_ASC_APP_ID",
        "appleTeamId": "YOUR_APPLE_TEAM_ID",
        "ascApiKeyPath": "$EXPO_ASC_API_KEY_PATH",
        "ascApiKeyId": "YOUR_ASC_KEY_ID",
        "ascApiKeyIssuerId": "YOUR_ASC_ISSUER_UUID"
      }
    }
  }
}
```

The `production` profile defines a future build environment; it does not authorize deployment or store publication. Configure store submission separately when that release is requested. Add project-specific Node versions, native build fixes or architecture optimizations only when the project needs them. Reed's Sharp workaround and arm64 APK profiles are not general Expo requirements.

## 3. Keep commands explicit

Add these `package.json` script entries. They are POSIX-shell examples for macOS/Linux, matching Reed's workflow:

```json
{
  "expo:go": "EXPO_NO_DOTENV=1 APP_VARIANT=development pnpm dlx eas-cli@25.2.0 env:exec development 'pnpm exec expo start --go' --non-interactive",
  "expo:dev": "EXPO_NO_DOTENV=1 APP_VARIANT=development pnpm dlx eas-cli@25.2.0 env:exec development 'pnpm exec expo start --dev-client' --non-interactive",
  "expo:dev:clean": "EXPO_NO_DOTENV=1 APP_VARIANT=development pnpm dlx eas-cli@25.2.0 env:exec development 'pnpm exec expo start --dev-client --clear' --non-interactive",
  "ios:device-register": "EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 device:create",
  "ios:dev-client": "EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 build --platform ios --profile development",
  "android:dev-client": "EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 build --platform android --profile development",
  "android:preview": "EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 build --platform android --profile preview",
  "ios:testflight": "EXPO_NO_DOTENV=1 EXPO_ASC_API_KEY_PATH=\"${EXPO_ASC_API_KEY_PATH:?Set EXPO_ASC_API_KEY_PATH to your private p8 file}\" pnpm dlx eas-cli@25.2.0 build --platform ios --profile testflight --auto-submit --non-interactive",
  "ios:testflight:status": "EXPO_NO_DOTENV=1 pnpm dlx eas-cli@25.2.0 submit:status --platform ios --profile testflight --non-interactive"
}
```

Set `EXPO_ASC_API_KEY_PATH` in your shell or CI before the TestFlight commands. CI also needs Expo authentication through `EXPO_TOKEN`. Store secrets in a private local configuration or CI secret store, never the source tree. EAS `env:exec` cannot retrieve secret-visibility values, so use it for app-safe development settings, not server credentials. The `--non-interactive` option belongs to EAS `env:exec`: in the pinned CLI it passes terminal input/output through to Metro, preserving its QR code and keyboard controls. It does not put Metro in CI mode. Do not set `CI=1` for the local Metro server; it disables file watching and Fast Refresh.

Keep Make as a thin command index, with literal tabs before recipes:

```makefile
.PHONY: help expo-go expo-dev expo-dev-clean ios-device-register ios-dev-client android-dev-client android-preview ios-testflight ios-testflight-status

help:
	@echo "Daily: make expo-dev; optional preview: make expo-go"
	@echo "Rebuild client: make ios-dev-client / android-dev-client"
	@echo "Standalone: make android-preview / ios-testflight"
	@echo "Apple status: make ios-testflight-status"

expo-go:
	pnpm run expo:go
expo-dev:
	pnpm run expo:dev
expo-dev-clean:
	pnpm run expo:dev:clean
ios-device-register:
	pnpm run ios:device-register
ios-dev-client:
	pnpm run ios:dev-client
android-dev-client:
	pnpm run android:dev-client
android-preview:
	pnpm run android:preview
ios-testflight:
	pnpm run ios:testflight
ios-testflight-status:
	pnpm run ios:testflight:status
```

## 4. Separate setup, daily work and delivery

First setup: install dependencies, link EAS, create the saved public development settings, configure the backend/auth provider, register iPhones and set up signing, then build and install the development client. First-time signing may be interactive. For TestFlight, create/select the app record, configure the API key, create an internal group with automatic distribution, and add the intended App Store Connect users. Exclude private keys, env files, local artifacts and scratch files from the EAS upload. Include any generated bindings the app needs to compile; do not assume gitignored means uploaded or excluded.

Each day: start the project's backend development workflow if needed, run `make expo-dev`, connect the installed client to Metro, and edit. Use Expo Go only as a deliberate supported preview. Public-config changes require updating the saved EAS environment and restarting Metro; native changes require rebuilding the client.

Before a beta: verify the intended changes on a physical development client, run the project's relevant checks, then run `make ios-testflight` or `make android-preview`. Verify standalone behavior separately. For iOS, track the exact version/build through EAS build completion, EAS upload completion, Apple processing, group/tester access and device installation. If only the upload fails, submit the same successful build ID after resolving the upload issue. Do not rebuild merely to retry an upload, and do not report a queued job as delivered.

Before public release: configure production backend/auth and EAS settings, build a production-backed binary, and perform the separately authorized store release. TestFlight upload alone does not publish an App Store app. OTA delivery through EAS Update requires its own setup and compatible native runtime; it is not enabled by these fragments.

## 5. Copy this agent policy

```markdown
## Expo development and delivery

- Default to `make expo-dev` with the installed development client. Use Expo Go only for supported previews; use the project's web command for browser QA.
- Reuse the development binary for JS/style/worklet edits. Rebuild on EAS after native dependency, SDK, plugin or native-config changes. No local native builds or SDK/emulator installation unless requested.
- Native launch/build commands use saved EAS environments and disable local dotenv loading. Never inspect local env files. Keep auth and API settings aligned. Do not set CI=1 on a local Metro server.
- Keep development tools, direct/store distribution, app identity and backend environment separate. TestFlight internal testing uses store signing. A Release binary can intentionally use a dev backend for a private beta.
- Never change registered identifiers, expand tester distribution or publish to a store without authorization. A backend deployment is a separate action from an app build.
- Check full reload, cold launch, authentication, permissions and background/resume on devices. Browser, mocked and compiler checks have narrower evidence.
- Report the exact build ID/version and furthest verified delivery state. Queued is pending. Reuse a successful artifact when retrying an upload. Verify intended tester access before claiming TestFlight availability.
```

## References

- [Expo development builds and rebuilds](https://docs.expo.dev/develop/development-builds/use-development-builds/)
- [Expo Go and development builds](https://docs.expo.dev/develop/development-builds/introduction/)
- [iPhone cloud development builds](https://docs.expo.dev/tutorial/eas/ios-development-build-for-devices/)
- [Direct internal distribution](https://docs.expo.dev/build/internal-distribution/)
- [EAS environments](https://docs.expo.dev/eas/environment-variables/usage/)
- [Automated submissions](https://docs.expo.dev/build/automate-submissions/)
- [TestFlight setup](https://docs.expo.dev/submit/testflight/)
