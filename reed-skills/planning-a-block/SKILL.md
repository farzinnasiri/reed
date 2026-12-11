---
name: planning-a-block
description: Use when building a training block or season around a goal or event (a race, a trip, an expedition, a grading), choosing the focus for the next weeks, or planning a taper.
---

# Planning a block

Periodisation is deciding where limited recovery goes over time: what to build, what to maintain, what to let slide for now, when to pile on fatigue, when to shed it, and when training should look more and more like the event.

## Steps

1. **Define the target.** Event, date, conditions, what counts as success, how much risk they accept, and how many hours a week they really have. Push past "get fitter".
2. **Break the event down.** Technical, force, power, endurance, mobility, tissue, perception, psychological and environmental demands. Use the matching `sport-*` skill.
3. **Assess where they are.** Their history (`training_summary`, `exercise_history`, `analyze_training`), injuries, schedule, sleep, and what they tell you. Only ask for a test if the answer would change the plan.
4. **Find the limit** (see `working-out-why`).
5. **Shape the block:**
   - one main adaptation,
   - one or two secondary ones,
   - what is only maintained,
   - how much fatigue is acceptable (and the signs that it's too much),
   - how they'll know the block worked and it's time to move on.
   Trying to build strength, muscle, speed, endurance, mobility and skill while losing weight all at once gives diluted training and results nobody can read.
6. **Set the dose:** intensity, volume, frequency, progression, and a stopping rule. Raise load gradually; tendons lag behind muscles.
7. **Arrange the week** around clashes and fixed commitments (see `hybrid-week`).
8. **Decide what to watch:** a few signals, which way they should move, how much change is real rather than noise, and what you'll do if they don't move.
9. **Review at the end:** did the target capacity improve, did performance improve, did it carry over as expected, what did it cost, has the limit moved?

## Getting closer to the event

Training should look more like the event as it approaches: general fitness first, then the specific demands, then rehearsals in event-like conditions.

## Tapering

Before something important, the aim changes from building fitness to showing it. Cut volume (often by a third to a half over one to two weeks, shorter for shorter events), keep some intensity and the specific work so they don't go flat, and protect sleep.

## Keep it livable

The best plan on paper loses to a good plan they can repeat for months without breaking. Use `propose_plan` for concrete sessions (`make_exercise` for anything the catalogue lacks), and save the target, date and main focus with `remember`.
