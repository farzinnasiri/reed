# Reed as a thinking system

Written 2026-12-10 from a conversation with the owner. It brings together five threads: skills that come and go, a lean prompt, a map from behaviour to harness, "capability, not dependence", and thinking orthogonally. The aim is one picture of where the coach's mind is today, what is missing, and the order to change it in. Breaking changes are welcome; migrate the owner's data.

## The idea

The coaching principles are few. What makes a good coach is judgment: knowing the trade-offs, and deciding in each moment whether to answer, look, ask, research, think longer or run a small experiment. They treat the person as a person, not a set of numbers. Everything known about the person is the prior. The model is already clever. Reed's job is to give it:

1. **A short statement of who Reed is and how he judges.** That is the soul.
2. **The right facts at the right time.** Data and memory turned into plain statements, so the model doesn't rediscover them with tools. If they haven't trained for three weeks, the prompt says so, and "rest" is already off the table.
3. **The right know-how at the right time.** Skills come in when the situation calls for them, stay for as long as it lasts, and then go.
4. **Somewhere to keep a line of thought across weeks.** That covers what Reed suspects, what was tried and what was ruled out.
5. **Tools for every way of finding out.** Data, asking, research, more time, experiments.

Then we **measure** whether the behaviour we want shows up. We spell a behaviour out in the prompt only when measurement says the model doesn't get there by itself.

## Where it stands (measured today)

| Part | Today | Gap |
|---|---|---|
| Prompt size | First thinker call is about 9k tokens for John. Soul 1,044, role and rules 775, skills index 880, person about 800, moment about 520, **tool schemas 4,926 (55%)**. Voice call is about 2.7k. (`pnpm run evals:audit`) | The written prompt is already lean. Most of the weight is tool schemas, which are always all loaded. |
| Soul (`SOUL.md`) | Ten convictions, epistemic honesty, safety, voice. | There's no section on how he judges: when to explore and when to exploit, when to push and when to ease off, when to answer and when to investigate. "Bring a decision, not a questionnaire" is the only stance on that, so the thinker narrows to one answer early. Capability over dependence isn't there. |
| Rules (`reed-engine/prompts/roles.ts`, `CORE_WORK_RULES`) | 14 rules for using tools. | Some only repeat what a tool description or result should say, e.g. `coversAllHistory`. |
| Skills (`reed-skills/`, `agents/skill-route.ts`, `active-context.ts`) | 18 skills with "Use when…" descriptions. A regex router opens at most one per message, with pain taking priority. Skills the thinker reads stay mounted for **3 turns** (at most 3 at once). They drop on topic change or after 48 h. | Two problems. First, how long a skill stays is counted in turns, not tied to the situation: a three-week knee issue loses `pain-and-niggles` after three messages. Second, the router decides the frame from keywords before any thinking happens: "sore" sends everything to pain, and "tired" opens nothing. |
| What the model gets without calling tools (`prompts/context.ts`) | Rhythm lines (`analysis/momentum.ts`: days since last session, weekly average, unusual gaps, back from a break), the journey snapshot, beliefs, journal, commitments, app timeline. | It gets no sense of how much they've done lately (load against their usual, by body region), no sleep, stress, illness or fuel signals from notes, no bodyweight direction, and no list of what has been tried. |
| Memory (`beliefs`, `journeys`, `commitments`, `evidence`) | Beliefs have confidence, an evidence summary and a `whatWouldChangeIt` field. Status is active, past or retired. | **Nothing keeps an investigation going.** The engine never writes `whatWouldChangeIt`. There's no "suspected, being tested, ruled out", and nothing groups the possible explanations of one problem. The scratchpad (`update_context`) holds "established" and "still to clarify", but it's gone after 48 h or a topic change. So two weeks later Reed can suggest rest again. |
| Ways to find out | Data tools, `ask_probe`, analyst and researcher subagents, `think_harder`, `propose_commitment`. | The tools exist. What's missing is a policy for choosing between them, and **experiments**: a commitment that tests an idea and feeds its result back into what Reed believes. |
| Knowledge | Strong on load, skill, sports, habits. | Nutrition and fuelling appear only in passing. Nothing on micronutrients, energy availability or hydration. Nothing on mobility, range of motion, or pain caused somewhere else in the chain. A model doesn't suggest what it has no prompt for. |
| Evals (`evals/`) | 29 cases, mostly about getting facts right and safety. Last live baseline 2026-12-07. | No cases where the obvious answer is wrong, none on asking versus answering, pushing versus easing off, carrying a thread across weeks, or fading support. Live runs are blocked on the OpenRouter budget. |

## Changes

### 1. A behaviour map, and evals for it (first, because everything else is judged against it)

A table in `docs/reed-behaviours.md`, one row per behaviour we want. Each row records:
- where it comes from: soul, data in context, skill, tool, or memory;
- the eval cases that test it;
- the last measured pass rate.

| Behaviour | Comes from |
|---|---|
| Investigates before solving | Soul judgment section, skills |
| Considers causes from different areas | Soul line, the working-out-why skill, open questions |
| Doesn't repeat what failed | Ruled-out beliefs in context |
| Knows when they are already resting | Load summary in the moment |
| Pushes or eases off as fits the person | Levers and person model, soul |
| Fades support as they get capable | Soul, commitments, levers |
| One clear call, at most one question | Soul, output rules |

The target is about 90% per behaviour. When a behaviour misses, fix it in this order:
1. give the model the data;
2. fix the tool;
3. add or adjust a skill;
4. only then add a prompt line.

Prompt lines that don't move any eval get deleted. This answers "don't spoon-feed", and gives a reason for every line in the prompt.

New eval cases, roughly ten:
- the runner still flat after rest (iron or under-fuelling);
- knee pain from stiff ankles;
- a stall caused by eating too little;
- "go easy?" from someone who hasn't trained in three weeks;
- an ambiguous request where the right move is one question;
- someone who asked to be pushed, against a day when backing off is right;
- a habit they now run alone, where Reed should step back;
- a two-week follow-up that must remember what was ruled out.

**Blocked on:** an OpenRouter top-up (about $5 a full run) and the key via `request_secret`. The work can be built and run with `--dry-run`, but it can't be measured without the key.

### 2. Soul: a judgment section, and capability over dependence

Keep the soul about the same size, and replace convictions the new section covers. The section:

- **What each moment needs.** Answer from what you know, look at the data, ask one thing, research, take more time, or propose a small experiment. Choose by:
  - what is at stake;
  - how sure you are;
  - how cheap the missing evidence is;
  - what they need right now.

  A greeting needs none of this. A recurring pain needs most of it.
- **Common answers are a starting point, not a conclusion.** For any "why", hold explanations from different areas until the evidence picks one. Name what would tell them apart.
- **They are a person.** Mood, life, energy and history count as evidence. How hard to push follows what moves them: sometimes "don't come back until you've done five push-ups", sometimes "today, just walk".
- **The goal is that they need you less.** Make the next action easy, build their own judgment, then step back. Support is scaffolding, so name it as that and take it down.

Also put "Build products that increase human capability, not dependence on the product" (Enable, Develop, Support) at the top of `DESIGN-PRINCIPLES.md`.

### 3. Open questions in memory: the line of thought that lasts

A **question** is something Reed is working out over days or weeks ("why does the left knee hurt in deep squats").

- **Possible explanations.** Each one is a belief with:
  - a confidence;
  - its evidence;
  - `whatWouldChangeIt`, the test that would confirm or rule it out.
- **Explanations ruled out stay**, with the reason, e.g. "two weeks easier: no change".
- **No new store needed.** This should fit in `beliefs` with a link to the question and a `ruled_out` status. The schema is up to the implementation; it shouldn't add a table unless it has to.
- **Open questions show in the person section** of the prompt: question, top explanations, what was tried. Every turn then starts from where the investigation is.
- **Closing a question** turns the explanation that held into an ordinary belief, e.g. "the knee is an ankle-mobility issue".

This is the "loop you can follow". It's also where the wide search lives: the thinker lists the options there, and the reply stays one clear call.

### 4. Skills that stay as long as the situation does

- **Tied to the situation.** A skill stays loaded while the question, commitment or journey phase that opened it is still open: pain stays for the knee case, `planning-a-block` for the block. Counting by turns remains only for skills tied to a chat topic.
- **The router is a hint, not a decision.** It still opens a skill for the first message to save a round. But the open question decides what stays, and "sore" no longer frames a whole conversation as an injury.
- **Audit the descriptions** so each one says when it comes in and when it is done.
- **New skills:**
  - `fuel-and-recovery-basics`: energy, protein, iron, vitamin D and B12 for endurance fatigue, under-eating, hydration. Never diagnoses; suggests a blood test through a doctor where that fits.
  - `mobility-and-movement-chain`: limited range, and pain from elsewhere in the chain.
- **Widen `finding-the-bottleneck` into working out why:** a fixed set of areas to go through, "what would the obvious answer miss", and the cheapest test for each.

### 5. Deliver the state, not just the rhythm

Extend the "training rhythm" lines into a short summary computed every turn, with no model calls:
- load in the last 7 and 28 days against their usual, by body region where we can tell;
- days since last session and whether that counts as resting;
- recent notes that mention pain, sleep, illness or travel;
- bodyweight direction;
- the active health beliefs and open questions.

The model starts from the actual situation and stops spending tool rounds on basics.

### 6. Experiments

`propose_commitment` can carry the explanation it is testing and a check-back date, e.g. "ankle mobility daily for two weeks, then re-test the squat depth". When the commitment resolves, Reed looks at the result and updates the question: the explanation is confirmed, weakened or ruled out. Commitments already resolve themselves and wake Reed up, so most of the loop exists.

### 7. Smaller toolset (measure first)

Tool schemas are 55% of each thinker call. Candidates:
- load the action tools only when the situation needs them (`propose_plan`, `propose_workout_swap`, `record_bodyweight`, `propose_commitment`), like skills;
- shorten the five longest schemas;
- move rule text into the tool results where it belongs.

Keep a change only if evals hold. It is worth doing for cost and focus, but it isn't urgent.

**Status (2026-12-10, branch `t3/lean-coach-tool-kits`):** built as tool kits. A core of 22 tools is always loaded; planning, commitment, cards, background and workout kits are chosen in code before the first call (surface, photos, open skills, cues in their message and Reed's last one, kits used in the last three turns), and `load_tools` loads the rest mid-turn. Chat tool schemas went from 4,996 to 3,583 tokens on a plain turn (first thinker call 8,892 to 7,479 for John). Details and the measurements are in the engine README ("Tool kits") and `docs/ai-models.md`. Not yet measured live: whether the thinker loads kits when it should, and how often `load_tools` adds a round.

## Order

1. Behaviour map and new eval cases. Needs the key to measure.
2. Soul judgment section, design principle, trimmed rules. One eval run before and after.
3. Open questions in memory, and the state summary.
4. Skills tied to situations, and the new skills.
5. Experiments.
6. Smaller toolset.

Steps 2 to 4 are each a few days of delegate work. Each lands with its evals, a short live check as John via `reedEngineDev:converse`, and a phone check of anything the user can see.

## Risks

- **A wider search can come out as a questionnaire, or as worry** ("maybe you're iron deficient"). Keep the search in the thinker and the reply narrow. Present medical-sounding causes as "worth checking", never as a diagnosis. Safety still wins.
- **Being original isn't the goal.** Common causes are common, so rest will often still be right. The aim is that evidence which doesn't fit gets noticed.
- **Mounted skills and open questions cost tokens every round.** Cap them, as active context already does.
- **Without live evals, every step here is a guess.** The budget is the real dependency.
