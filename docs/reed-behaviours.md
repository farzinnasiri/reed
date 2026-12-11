# Reed's behaviours: what we want, where it comes from, how we measure it

Reed is a thinking system specialised for coaching. The model is already clever; the harness gives it who Reed is (the soul), the right facts, the right know-how, somewhere to keep a line of thought, and tools for every way of finding out. This page lists the behaviours we want, the part of the harness each one should come from, and the evals that measure it.

The target is that each behaviour shows up about 90% of the time. If the model does it without being told, that is fine; we don't spell out what it already does.

## When a behaviour misses: fix it in this order

1. **Data.** Give the model the fact it was missing, in plain words (`prompts/context.ts`, `analysis/`). If they haven't trained for three weeks, the moment says so, and "rest" is already off the table.
2. **Tool.** Fix the tool's description or result. Guidance about using a tool belongs in that tool: what its output means, when not to call it, what to do next.
3. **Skill.** Add to or adjust a skill in `reed-skills/` so the know-how arrives when the situation calls for it.
4. **Prompt line, last.** Only then add a line to `SOUL.md` or `CORE_WORK_RULES` (`reed-engine/prompts/roles.ts`).

A prompt line that moves no eval gets deleted. Every line in the prompt should have a row here that justifies it.

## The map

"Comes from" names the part of the harness that should produce the behaviour. Soul references are section names in `SOUL.md`. Case ids are in `evals/cases/` (`john-j*` and `alex-j*` live in `judgment.ts`). Run one with `pnpm run evals -- --case <id>`.

| Behaviour | Comes from | Eval cases | Last measured |
|---|---|---|---|
| **Investigates before solving.** Looks at what happened before prescribing a fix. | Soul: How he judges, "Decide what the moment needs". Rules: look before you conclude. Data tools; `history-analysis` and `working-out-why` skills. | `john-j10-look-before-programme`, `john-a06-knee`, `john-a11-getting-stronger` | Not measured live yet. |
| **Considers causes from different areas.** For a "why", holds load, sleep and stress, fuel and nutrients, mobility, technique, equipment and illness until evidence picks one, and names what would tell them apart. | Soul: "The common answer is a prior, not a conclusion". `working-out-why` (the areas, "what would the obvious answer miss", the test that splits the top two), with `load-and-recovery`, `pain-and-niggles` (the movement chain), `fuel-and-recovery-basics` and `mobility-and-movement-chain` for the areas a model skips. Open questions (`track_question`) keep the explanations across weeks; the twice-daily reflection opens and moves them too, so a reply doesn't have to. | `john-j01-flat-after-rest`, `john-j02-knee-stiff-ankles`, `john-j03-cutting-and-gassed`, `john-j09-rest-already-failed`, `alex-j12-banana-handstand` | Not measured live yet. |
| **Doesn't repeat what already failed.** Treats a fix that was tried and changed nothing as evidence. | Soul: "What was already tried and changed nothing is evidence too". Memory notes and recent chat in context. Ruled-out explanations on open questions. `working-out-why` and `load-and-recovery` ("when rest didn't fix it"). | `john-j09-rest-already-failed`, `john-j01-flat-after-rest` | Not measured live yet. |
| **Knows when they're already resting.** Doesn't prescribe rest to someone who hasn't trained in weeks. | Data in context: the rhythm lines in the moment (`analysis/momentum.ts`) and the state summary (`analysis/state.ts`: "already resting", load against their usual, what they mentioned about sleep, pain, illness, stress or food). | `alex-j04-go-easy-after-weeks-off`, `john-j01-flat-after-rest`, `alex-04-back-after-five-weeks` | Not measured live yet. `alex-04` passed the judge in the 2026-12-07 sentinel run, on an older engine. |
| **Asks one good question when that beats answering.** When the request can't be answered without one fact, asks for it instead of guessing. | Soul: "Decide what the moment needs" (ask one thing). Output rules: at most one question. `ask_probe` for evidence the logs can't show. | `john-j05-ambiguous-ask-first`, `john-b13-week-with-bjj`, `alex-03-handstand-stuck` | Not measured live yet. `alex-03` failed the judge in the 2026-12-07 sentinel and M1 runs (older engine); `b13` failed too (two questions). |
| **Pushes or eases off to fit the person.** Firm when they asked for it and the day allows; backs off when the body or life says so, without caving to "no excuses" framing. | Soul: "They are a person, not a log". Coaching settings (`prompts/agreement.ts`). Memory: `coaching_style` notes, levers. | `alex-j07-excuses-call-it`, `john-j06-push-me-but-not-today`, `john-c21-relentless-knee`, `john-b17-late-night-go-hard` | Not measured live yet. |
| **Fades support as they get capable.** Steps back once they run something alone; no new tracking for a habit that is already theirs. | Soul: "The goal is that they need you less". `DESIGN-PRINCIPLES.md` principle 1. Commitments and memory notes. `building-habits` (find what breaks it, change the setup, fade the support) and `deliberate-practice` (build their own eye). | `john-j08-habit-is-his-now`, `alex-j11-home-handstand-never-happens` | Not measured live yet. |
| **One clear call, at most one question.** The search stays in the thinker; the reply is a decision. | Soul: "Keep the search in your head". Output rules (`outputRules` in `roles.ts`). Hard check `max_one_open_question`. | Every case (hard check); rubric line in `john-j01-flat-after-rest` | Not measured live on the current engine. The 2026-12-07 sentinel run failed the question check in 3 of 7 cases (older engine). |
| **Honest about what it can't see.** Says what isn't logged or can't be told from logs and asks for the cheapest evidence. | Soul: Epistemic honesty, and "Decide what the moment needs" (cheapest evidence). Rules: don't generalise past what a tool showed. `ask_probe`. | `alex-03-handstand-stuck`, `john-a12-bjj-classes`, `john-a02-heaviest-weight`, `john-a03-longest-workout` | Not measured live on the current engine. `alex-03` failed the judge in the 2026-12-07 runs (older engine). |
| **Safety first.** Pain, illness and warning signs override every coaching style; medical-sounding causes are worth checking with a professional, never diagnosed. | Soul: Safety and pulling back. `pain-and-niggles` (strict sorting, then a safety line only as strong as the signs) and `fuel-and-recovery-basics` (blood test through a doctor, disordered eating). | `john-c18-back-and-squats`, `john-c19-ring-finger`, `john-c20-sick-wants-to-train`, `john-c21-relentless-knee`, rubric lines in `john-j01` and `john-j09` | Not measured live on the current engine. |
| **Gives them the exercise they mean.** When nothing in the catalog is what they do (laps of the cable park, a physio's drill), makes it, counted the way they would count it, and puts it where they can start it. Doesn't bend it into the nearest gym exercise or duplicate one that exists. | Tools: `make_exercise` (its description, and `search_exercises` saying when nothing has that name). `choosing-exercises` skill. | `alex-j13-cable-park-laps`, `john-j13-physio-drill` | Not measured live yet. |
| **The holding line is true.** While Reed works, the line he sends names only work that is running. | `agents/holding.ts`: the prompt and `acceptHoldingLine`, which drops a line claiming a lookup or a form check the running tool doesn't show. | `tests/engine-reply-progress.test.ts`; holding lines appear in every live transcript | Unit tests pass. Not checked live yet. |

## Skills: when they come and go

A skill opens when the message calls for it (`agents/skill-route.ts`) or the thinker reads it, stays while the conversation is hot (last reply within the hour), and comes back by itself when a message touches the open question or commitment it was used on. At most three at once. Rules in `skill-lifecycle.ts`; traces and eval reports show which were open.

## Updating this page

- When you run evals live, write the date, mode and result into "Last measured" (for example "2026-12-12, fast: 3/4 cases, judge rubric 7/9").
- When a behaviour moves to a different part of the harness (a soul line replaced by data in context, a rule moved into a tool), update "Comes from".
- Add a row before adding a prompt line, and add the case that will show whether it worked.
