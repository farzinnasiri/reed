# Expo Build Instructions

Use the Makefile targets. They load the correct env file and sync the public Convex URLs to EAS before starting the build.

## Android Build Commands

Development-client APK for testing native/dev-client behavior:

```sh
make android-dev-client
```

Regular arm64 APK against the dev backend:

```sh
make android-arm-dev
```

Regular arm64 APK against the production backend:

```sh
make android-arm-prod
```

Play Store style production bundle:

```sh
pnpm dlx eas-cli@25.2.0 build -p android -e production
```

The Makefile targets load the matching `.env.*` file and sync `EXPO_PUBLIC_CONVEX_URL` plus `EXPO_PUBLIC_CONVEX_SITE_URL` into EAS before submitting the build.

## Testing A Development Build

After installing it on the phone, start Metro with:

```sh
make expo ENV=dev
```

Use this when Metro cache needs clearing:

```sh
make expo-clean ENV=dev
```

## Before Building

Install the committed lockfile with the pinned pnpm version before a build:

```sh
make install
```

When dependencies change, use `pnpm exec expo install <package>` for SDK-managed
packages, then commit `package.json` and `pnpm-lock.yaml`. EAS profiles pin the
same pnpm version. A cloud build is still needed to verify native compilation.

## Repo-Specific Pitfalls

- Do not use SVG files for Android splash images in `app.config.ts`; use PNG, for example `./assets/images/splash-icon.png`.
- Do not print or commit `.env.*` files.
- If a build fails, inspect the EAS log before changing code:

```sh
pnpm dlx eas-cli@25.2.0 build:view <build-id> --json
```
