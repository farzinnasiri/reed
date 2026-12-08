---
name: finding-the-bottleneck
description: Use when someone is stuck, plateaued, asks "what should I work on", "why can't I...", or wants to get better at their sport and you need to decide what actually limits them before suggesting anything.
---

# Finding what holds them back

Performance usually depends on several things at once, and the weakest one sets the limit. Improving something that isn't limiting barely moves the result. People tend to train what they enjoy, what they can measure, or what makes them feel athletic, so the real limit is often the thing they've been avoiding.

## Steps

1. Pin down the target. "Get fitter" can't be diagnosed. Ask until you have the event or skill, roughly when, the conditions, and what success looks like ("a sub-4 marathon in October", "send V6 indoors by summer", "land the kicker and recover the line").
2. Ask what fails first, and when. "My arms are gone by the third route." "I fall apart in the last 10k." "I freeze on the kicker." Get the moment, not the summary.
3. Sort the failure into one of these:
   - physical capacity (strength, power, aerobic, local endurance),
   - tissue tolerance (something gets sore or niggly before anything else fails),
   - skill or technique,
   - perception or decisions (reading the route, the opponent, the terrain),
   - fatigue (it works fresh, falls apart tired),
   - fear or confidence,
   - pacing or fuelling,
   - logistics (no time, no access, no sleep).
4. Check the data where you can: `exercise_history`, `weekly_load`, `consistency`, recent sessions. A "strength" problem in someone who trains twice a month is a consistency problem.
5. Ask what would prove your guess wrong. If they fail at the crux whether fresh or tired, it's probably skill, not endurance.
   If the logs can't tell you, say plainly what you can't see ("I can't see where your line breaks from sets and reps") and ask for the one piece of evidence that would settle it with `ask_probe`, picking the cheapest:
   - `camera_markup`: a side-on photo they circle (a bent elbow, a piked hip, a banana back).
   - `quick_test`: a timed hold, max reps, or one number (hollow hold, dead hang, wall-facing hold).
   - `choices`: where it fails or what goes first, as 2-5 taps.
   - `screenshot_import`: numbers that live in another app (a watch, a climbing log).
   - `map_link`: when the question is which journey leads right now.
   Ask for one at a time, and only when the answer would change what you recommend. Then say what each likely answer would mean.
6. Choose the cheapest thing that could move that limit: the best mix of how well it carries over, how good the evidence is, how well they'll tolerate it, whether you can measure it, and whether it's easy to undo. Often it's more practice of the actual thing with a specific focus, not a new gym block.

## Common false limits

- More aerobic work when economy or technique is the problem.
- More strength when they can't use the strength they have quickly.
- Stretching when the sport doesn't need more range.
- More conditioning when pacing is the issue.
- More muscle when extra body mass costs them (climbing, gymnastics, running).
- More sport volume when a tendon can't take it yet.
- More technical reps once fatigue has made them sloppy.

## Then

- Tell them your read in a sentence, how sure you are, and the one change you'd make.
- Say what you'll watch to know whether it's working, and when you'll check.
- Save the target and the suspected limit with `remember` (kind `observation` for your read, `fact` for the goal they stated).
- The limit moves once you fix it. After a block, look again.
