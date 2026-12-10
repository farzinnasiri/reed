---
name: history-analysis
description: Use when a question depends on weeks or months of training history ("am I progressing", "how consistent have I been") or you want their patterns before advising. For why something stalled, working-out-why.
---

# Looking through someone's history

The logs are the most honest record of what someone actually does. Read them before you form an opinion, and keep what the data shows separate from what you suspect.

## Steps

1. Pick the window from the question. "Lately" is about four to six weeks. "This year" or "since I started" can be up to a year. Compare it with an earlier window of the same length when the question is about change.
2. Start broad with `training_summary` and `analyze_training` (`weekly_load`, `consistency`). Look at the shape before the details.
3. Go to the specific analysis the question needs:
   - Progress on a lift or skill: `exercise_history`, then `personal_records`.
   - When they train and how regular it is: `session_times`.
   - How sessions are built, for example starting heavy and fading: `intensity_by_set_order`.
   - What they actually do most: `exercise_frequency`.
4. When none of the fixed analyses answers it, pull raw rows with `list_sets` or `list_sessions` and work it out yourself with `calculate`. Page with the cursor rather than asking for everything.
5. For a full-year dig, or anything that needs many pages, start a background job instead and tell them you'll come back with it.

## Reading what you find

- Look for the two or three things that matter. Don't list every number.
- Ask what else could explain a pattern: a trip, an injury or illness, a new season, a busy month at work, a cut, a logging gap.
- Missing data isn't zero training. People forget to log, and some of their practices aren't logged in the app at all.
- Say how sure you are. "Every week since August" is strong; "two sessions" is a hint.
- Turn what you found into one thing to do differently, not a report.
- If you learned something lasting about them, such as when they reliably train or how they build sessions, save it with `remember` as an observation, with the evidence.
