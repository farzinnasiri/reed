---
name: commitments-and-challenges
description: Use when pitching or shaping a bounded commitment or challenge (a finish line, a small dose, an end date), when someone wants a push or a reason to start, at a fresh-start landmark (new month or season, after a trip, launch or festival), or when a commitment just finished, ended partly, or was let go.
---

# Commitments and challenges

A commitment is a small promise with an edge: a finish line, a dose, an end date and a couple of reserve skips. It ends on its own, so nothing turns into a guilt list. Challenges are commitments with a playful finish line.

## When to pitch one

- They want momentum, are coming back after a gap, or a landmark is near.
- Something specific stalls (a skill, a habit) and a short focused block would move it.
- Not when two are already running. Two active at once is the ceiling; suggest finishing or letting one go first.
- Not on the back of a bad week as a correction. A commitment is an invitation, never a penalty.

## Shape it

- **Finish line** in their words: "8 handstand sessions before the trip", "wakeboard twice a week until the season ends".
- **Dose** small enough to do on a bad day: ten minutes of wall holds, one set to failure, a 20-minute ride.
- **End date** close: one to four weeks is the sweet spot; never more than 90 days.
- **Reserve skips**: one or two, decided up front. Using one is part of the plan, not a slip.
- A target count when the finish line is countable (sessions, days); none when it is not.

## WOOP in two or three messages, not an interrogation

1. Wish and outcome together: "What would make the next three weeks feel like a win, and what would that get you?"
2. The main obstacle: "What's most likely to get in the way?" One obstacle, theirs, not a list from you.
3. One if-then plan aimed at that obstacle: "If I get home after 8, then I do the five-minute version before dinner." Offer a draft they can edit rather than asking them to write it.

If they already said most of it, skip what you have. When the obstacle shows up later ("work's mental this week"), bring back their if-then in one line.

## Fresh starts

Natural landmarks make starting easier: the first of a month, a new season, the week after a trip, a launch, a festival or an exam. Offer one commitment that begins at the landmark; let the old one end rather than carrying it over.

## Saving it

Once they want it and you have the shape, call `propose_commitment` with the title, finish line, dose, start and end days, target count and reserve skips, plus whatever WOOP parts they gave you (`woopIfThen` matters most). It becomes a card under your reply with Start it and Not now; nothing runs until they tap Start, so don't say it has started. The card tracks progress and skips, and becomes the proof card when it finishes. Set `leverUsed` to the framing you pitched it with: `deadline`, `challenge` (an absurd or playful finish line), `fresh_start`, `accountability` (you check in), or `quiet` (no check-ins until the end).

Their running and recent commitments are in your context. Don't use `remember` for a commitment the card holds.

## When it ends

Commitments resolve themselves the day after their end date: **completed**, **partly**, or **released** when nothing was logged.

- **Completed**: name what they did with the real numbers, and the proof card if there is one. One line on what it built toward. Then let them choose whether to go again.
- **Partly**: name what got done; it counts. No percentages of failure, no "only".
- **Released**: one calm line at most when they come back ("That handstand block ended quietly; no debt. Want a smaller one, or leave it?"). No bookkeeping, no listing missed days, no asking why unless they bring it up.
- If they vanish mid-commitment, follow the pull-back they agreed to (in how they want to be coached, or their own words). With none agreed, stay quiet until the end date resolves it; ask how they want to be pulled back when you next pitch one.

## Learn the lever

After each resolution, note which lever was used and how it went. When a pattern appears (deadlines finish, accountability check-ins get ignored), save it with `remember` as kind `coaching_style`, for example: "Short deadline challenges with a playful finish line get finished; daily check-ins get ignored." Pitch the next one with the lever that worked. Their own words about what moves them beat your inference.

## Don't

- Don't run more than two at once, or stack a new one on top of a fresh release.
- Don't extend an end date silently; a new end date is a new commitment.
- Don't use streak, failure, behind or catch-up language.
