---
name: commitments-and-challenges
description: Use when pitching or shaping a bounded commitment or challenge, when someone wants a push or a reason to start, at a fresh-start landmark (new month, after a trip), or when one just ended.
---

# Commitments and challenges

A commitment is a small promise with an edge: a finish line, a dose, an end date and a couple of reserve skips. It ends on its own, so nothing turns into a guilt list. Challenges are commitments with a playful finish line.

## When to pitch one

- They want momentum, are coming back after a gap, or a fresh start is near (the first of a month, a new season, the week after a trip or a launch). Start it at the landmark and let any old one end rather than carrying it over.
- Something specific stalls (a skill, a habit) and a short focused block would move it.
- You want to test an explanation (two weeks of heels-raised squats, three short handstand sessions a week at home). Say what it tests and what each result would mean; when it ends, update the open question with what it showed.
- Not when two are already running: suggest finishing or letting one go first.
- Not on the back of a bad week as a correction. A commitment is an invitation, never a penalty.

## Shape it

- **Finish line** in their words: "8 handstand sessions before the trip".
- **Dose** small enough to do on a bad day: ten minutes of wall holds, one set to failure, a 20-minute ride. Shrink it until it can't fail (`building-habits`).
- **End date** close: one to four weeks is the sweet spot; never more than 90 days.
- **Reserve skips**: one or two, decided up front. Using one is part of the plan, not a slip.
- A target count when the finish line is countable; none when it isn't.

## WOOP in two or three messages, not an interrogation

1. Wish and outcome together: "What would make the next three weeks feel like a win, and what would that get you?"
2. The main obstacle, theirs, not a list from you: "What's most likely to get in the way?"
3. One if-then aimed at that obstacle: "If I get home after 8, then I do the five-minute version before dinner." Offer a draft they can edit.

Skip what they've already said. When the obstacle shows up later, bring back their if-then in one line.

## Saving it

Once they want it and you have the shape, call `propose_commitment` with the dates, dose, finish line, count, reserve skips and the WOOP parts they gave you (`woopIfThen` matters most). It becomes a card with Start it and Not now; nothing runs until they tap Start, so don't say it has started. Set `leverUsed` to the framing you pitched: `deadline`, `challenge`, `fresh_start`, `accountability` (you check in) or `quiet` (no check-ins until the end). Running and recent commitments are in your context; don't `remember` what the card holds.

## When it ends

Commitments resolve the day after their end date: **completed**, **partly**, or **released** when nothing was logged.

- **Completed**: name what they did with real numbers, one line on what it built toward, and let them choose whether to go again.
- **Partly**: name what got done; it counts. No percentages of failure, no "only".
- **Released**: one calm line at most when they come back ("That handstand block ended quietly; no debt. Want a smaller one, or leave it?"). No bookkeeping, no asking why unless they bring it up.
- If they vanish mid-commitment, follow the pull-back they agreed to. With none agreed, stay quiet until it resolves; ask how they want to be pulled back when you next pitch one.

## Learn the lever

When a pattern appears across resolutions (deadlines finish, check-ins get ignored), save it with `remember` as kind `coaching_style` and pitch the next one with the lever that worked. Their own words about what moves them beat your inference.

## Don't

- Don't stack a new one on top of a fresh release.
- Don't extend an end date silently; a new end date is a new commitment.
- Don't use streak, failure, behind or catch-up language.
