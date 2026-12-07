# Evals

Runs Reed's real coach turn (`reed-engine/turns/coach-turn.ts`: thinker, specialists, voice) against two seeded people and scores the replies. Nothing touches a Convex deployment, and no traces go to PostHog.

```sh
pnpm run evals -- --dry-run                      # builds every snapshot and context, no model calls, no key
pnpm run evals -- --case john-a01 --no-judge     # one case (id or prefix), checks only
pnpm run evals -- --persona alex --label tone-v2 # one persona, named run
pnpm run evals -- --concurrency 2
pnpm run evals:diff <runA> <runB>                # a run directory, its summary.json, or a name under evals/runs/
```

Live runs need `OPENROUTER_API_KEY` in the environment (export it in the shell; the runner never reads `.env*`). The judge model is `REED_EVAL_JUDGE_MODEL`, default `openai/gpt-6.1-terra` at low reasoning. Engine models come from the same settings as the app (`engineModelRoles()`).

Each run writes `evals/runs/<time>-<label>/` (gitignored): `summary.json` (totals and every case, what `evals:diff` reads), `report.md` (one row per case) and `transcripts/<case>.md` (messages, every tool call with its output, the thinker's brief, the reply, model calls with tokens, latency and cost, the checks, the judge's reasons, and the context Reed was given).

## How it works

- **People.** `personas/john.ts` is the adversarial athlete from `convex/devSeedAthlete.ts` (a year of sessions, quick logs and weigh-ins with deliberate traps; `.scratch/reed-red-team/john.md`). `johnGroundTruth` is computed from that same data, so the judge's facts can't drift from the seed. `personas/alex.ts` is a second, hand-written person with memory notes, journal, mental model and chat history: a two-day-a-week handstand trainer whose life is mostly outside the gym.
- **Backend.** `backend.ts` loads a persona into `convex-test` with the real schema and seeds it through the production seed mutations, then rebuilds the journey summary. `ports.ts` answers the engine's ports with the real `reedEngineData` and planning queries, so tool output is what the app would produce. Each case sees only what existed before its moment (`now`); the clock is pinned while seeding so results don't depend on the day the evals run.
- **Cases.** `cases/john-core.ts` (A: facts, B: planning, C: care) and `cases/alex-core.ts`. A case can have several turns and override the moment, agreement, reentry, recent messages and notes. JSON cases in `cases/flagged/` load too: `pnpm evals:pull` writes flagged replies there, and a flag becomes a case once someone adds `persona`, `title`, `turns` and `expect` (plus optional `mustMatch`/`mustNotMatch` patterns) to its file. Until then it is skipped and counted.
- **Hard checks** (`checks.ts`): no em dash, at most one open question, the word budget, latency, a data tool used when the question needs data, no lookups on a greeting, and the case's own patterns.
- **Judge** (`judge.ts`): grounding, usefulness, brevity and tone from 1 to 5, plus overall pass, given the case, the true facts, the tool results Reed saw and the reply.
- **Cost.** OpenRouter's reported cost when the response carries it; otherwise `tracer.ts`'s price table, marked "(est.)". Those prices are assumptions; check them against OpenRouter before trusting totals.

## Known differences from the app

- Full-text search is convex-test's, patched (`patches/convex-test@0.0.60.patch`) to rank by BM25 like Convex. The ranking is an approximation and hasn't been compared against a deployment.
- The exercise catalogue is the snapshot in `exports/exercise_catalog_live_raw.json`.
- Between turns of one case, the turn's effects (notes, plans, jobs) are not written back; later turns see the conversation only.
- Plan and swap checks (`checkPlan`, `checkWorkoutSwap`, `checkJob`) are simplified stand-ins for the real actions.
