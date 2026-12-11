# Evals

Runs Reed's real coach turn (`reed-engine/turns/coach-turn.ts`: thinker, specialists, voice) against two seeded people and scores the replies. Nothing touches a Convex deployment, and no traces go to PostHog.

```sh
pnpm run evals -- --dry-run                      # every case through the real turn on scripted models: no network, no key
pnpm run evals -- --case john-a01 --no-judge     # one case (id or prefix), checks only
pnpm run evals -- --persona alex --label tone-v2 # one persona, named run
pnpm run evals -- --mode thinking --label deep   # every case as a Thinking reply (default: fast)
pnpm run evals -- --concurrency 2
pnpm run evals:diff <runA> <runB>                # a run directory, its summary.json, or a name under evals/runs/
```

Live runs need `OPENROUTER_API_KEY` in the environment (export it in the shell; the runner never reads `.env*`). The judge model is `REED_EVAL_JUDGE_MODEL`, default `openai/gpt-6.1-terra` at low reasoning. Engine models come from the same settings as the app (`engineModelRoles()`).

Each run writes `evals/runs/<time>-<label>/` (gitignored): `summary.json` (totals and every case, what `evals:diff` reads), `report.md` (one row per case) and `transcripts/<case>.md` (messages, every tool call with its output, the thinker's brief, the reply, model calls with tokens, latency and cost, the checks, the judge's reasons, and the context Reed was given).

## How it works

- **People.** `personas/john.ts` is the adversarial athlete from `convex/devSeedAthlete.ts` (a year of sessions, quick logs and weigh-ins with deliberate traps; `.scratch/reed-red-team/john.md`). `johnGroundTruth` is computed from that same data, so the judge's facts can't drift from the seed. `personas/alex.ts` is a second, hand-written person with memory notes, journal, mental model and chat history: a two-day-a-week handstand trainer whose life is mostly outside the gym.
- **Backend.** `backend.ts` loads a persona into `convex-test` with the real schema and seeds it through the production seed mutations, then rebuilds the journey summary. `ports.ts` answers the engine's ports with the real `reedEngineData` and planning queries, so tool output is what the app would produce. Each case sees only what existed before its moment (`now`); the clock is pinned while seeding so results don't depend on the day the evals run.
- **Cases.** `cases/john-core.ts` (A: facts, B: planning, C: care), `cases/alex-core.ts`, and `cases/judgment.ts` (`john-j*`, `alex-j*`: moments where the obvious answer is wrong, one per row of the behaviour map in [`docs/reed-behaviours.md`](../docs/reed-behaviours.md)). A case can have several turns, and a turn can be `{ message, addedWhileThinking }`: the added messages reach Reed while he is still thinking (double texting), the way the app folds them into the running reply and override the moment, agreement, reentry, recent messages and notes. JSON cases in `cases/flagged/` load too: `pnpm evals:pull` writes flagged replies there, and a flag becomes a case once someone adds `persona`, `title`, `turns` and `expect` (plus optional `mustMatch`/`mustNotMatch` patterns) to its file. Until then it is skipped and counted.
- **Watching the reply.** Each turn runs with a `TurnPort` (`evalTurnPort` in `ports.ts`) that behaves like the server's: it records the progress labels the person would see and the holding line (live runs include the holding role, so a turn slower than about 8 s sends one), hands over mid-turn messages at the engine's first chance, and refuses anything once the reply is writing. Transcripts show the labels, the holding line, what was taken in, and the reply as its bubbles (split by `---`). The next turn's history includes all of it.
- **Fast and Thinking.** `--mode` runs every case as if sent with the composer's switch on Fast (default) or Thinking. Fast turns carry the Thinking models too, so the thinker can escalate with `think_harder`. Each transcript shows a turn's mode and why it escalated; `report.md` has a mode column and counts escalated turns; `summary.json` records the run's mode.
- **Hard checks** (`checks.ts`): one to three non-empty bubbles, every mid-turn message taken in, no em dash, at most one open question (across all bubbles), the word budget, a data tool used when the question needs data, no lookups on a greeting, and the case's own patterns.
- **Judge** (`judge.ts`): grounding, usefulness, brevity and tone from 1 to 5, plus overall pass, given the case, the true facts, the tool results Reed saw and the reply. A case can add `rubric` lines ("did not prescribe rest"): the judge answers each, met or not, with a reason, and any unmet line fails the case. Transcripts list them, `report.md` has a `c` column (lines met), and `summary.json` counts them under `totals.judge.rubric`. Put judgement in rubric lines and keep `mustMatch`/`mustNotMatch` for things a pattern can check reliably.
- **Cost.** OpenRouter's reported cost when the response carries it; otherwise `tracer.ts`'s price table, marked "(est.)". Those prices are assumptions; check them against OpenRouter before trusting totals.

## Dry run

`--dry-run` loads every snapshot and context, then runs each case through `runCase` and the real coach turn on scripted models (`scripted-model.ts`: a fixed brief, and a two-bubble voice reply). It fails if a case errors, a reply does not come back as two bubbles, a reply was not written by the voice of the run's mode, or a mid-turn message is not taken in. A Fast dry run also runs one case with a thinker that calls `think_harder` and checks that the Thinking voice (`google/gemini-4-neon`) wrote the reply. It checks the harness and the turn's plumbing, never the coaching.

## Known differences from the app

- Full-text search is convex-test's, patched (`patches/convex-test@0.0.76.patch`) to rank by BM25 like Convex. The ranking is an approximation and hasn't been compared against a deployment.
- The exercise catalogue is the snapshot in `exports/exercise_catalog_live_raw.json`.
- Between turns of one case, the active context and question changes (`track_question`, with the skills the turn attached) are carried as the app would save them (`continueContext` in `ports.ts`); other effects (notes, plans, jobs) are not written back. Each transcript turn has a **Skills** line: what was open and why (hot, routed, question, commitment), what the thinker read, what stays mounted and what left.
- Plan, workout-change and job checks (`checkPlan`, `checkWorkoutChange`, `checkJob`) are simplified stand-ins for the real actions; `checkExercise` is the real one.
