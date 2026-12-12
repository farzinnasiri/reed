# Over-the-air updates

TestFlight builds (channel `testflight`) and Android dev-backend builds (channel `android-dev`) take JavaScript, styles and assets over the air through EAS Update. Native code does not.

- **Send one:** `make ios-update MESSAGE="what changed"`. It bundles with the EAS `development` environment and `REED_APP_VARIANT=production`, the same as the TestFlight build. Deploy the backend first if the change needs it: the update starts talking to dev Convex as soon as it runs.
- **When it arrives:** the app checks on launch and downloads in the background (`fallbackToCacheTimeout: 0`), so an update runs on the next cold start after that one. Close Reed fully and open it twice.
- **Which builds take it:** `runtimeVersion` is the `fingerprint` of the native project. An update goes only to builds with the same fingerprint, so one that needs native code that a build lacks is never offered to it. Adding a package with native code, a config plugin, a permission or an entitlement changes the fingerprint: that needs `make ios-testflight`. `npx @expo/agent-cli status --assert js-only` says which kind a change is. `fingerprint.config.js` leaves `extra` (backend URL, analytics keys) out, so the fingerprint does not depend on the environment it is computed in.
- **Native modules carried ahead of use** (so features built on them can ship over the air): `@expo/ui`, `expo-image`, `expo-video`, `expo-camera`, `expo-location` (while in use only), `expo-keep-awake`, `expo-speech`, `expo-sharing`, `expo-network`, `expo-task-manager`, `expo-background-task`. Camera and location are permission strings in the build; nothing asks until code calls them.
- **Undo:** `pnpm dlx eas-cli@25.2.0 update:rollback` or republish the previous commit.
