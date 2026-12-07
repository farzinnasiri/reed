# Reed Control Panel

Local-only admin web app for Reed operator tasks.

## Run

From the repo root:

```sh
make control-panel
```

This loads `.env.dev` and passes `EXPO_PUBLIC_CONVEX_URL` to Vite as `VITE_CONVEX_URL`. The panel calls the matching Convex site (`*.convex.cloud` becomes `*.convex.site`; local port `3210` becomes `3211`) at `POST /control-panel`.

To point at production:

```sh
make control-panel ENV=prod
```

`make run control-panel` also works if you prefer that command shape.

## Secrets

Do not put `REED_CONTROL_PANEL_SECRET` in frontend env. Paste it into the UI when the page opens. The app keeps it in memory for the current browser session and sends it as an `Authorization: Bearer` header. It is not a Convex function argument.

## Package manager

Use pnpm 12.16.1, pinned in `package.json`. Run `make install` to install the
locked dependencies with `pnpm install --frozen-lockfile`. Commit `pnpm-lock.yaml`
when changing dependencies. Keep each package root independent; pnpm shares package
contents through its global store. Do not commit `node_modules` or create npm/yarn
lockfiles. Dependency build permissions live in `pnpm-workspace.yaml`.
