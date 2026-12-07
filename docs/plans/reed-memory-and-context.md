# Reed: memory, context, time, images and coaching controls

Status: built on 2026-10-15 (all four steps). Follows the memory review of the same day (OpenClaw / Muse soul and memory files). Not done: explicit cache breakpoints for Anthropic models (the order is right; OpenAI caches the prefix automatically), and a legal review of the consent wording.

## Where we are

- `SOUL.md`: one character for everyone, written by us.
- Notes (`reedMemoryNotes`): structured, keyed, with source and confidence; the person can edit or remove them.
- Mental model: Reed's prose picture of the person, written by background reflection. Hidden from the person.
- Journeys: long threads in someone's training.
- Conversation: the last 20 messages verbatim, plus one rolling summary of everything older.
- Time: the prompt states the local date and time and how long since the last message. Their messages carry a local timestamp; Reed's don't.
- Images: one generic description per photo, made when it's sent. Only photos on the current message reach the model; older ones are gone from history.
- Prompt order: soul → instructions → "the moment" (time, app state) → memory. The moment changes every turn, so nothing after it can be cached.

## 1. Memory: three kinds that work together

| | What it is | Who writes | In context |
|:--|:--|:--|:--|
| **Notes** (structured) | Short facts with a key: injuries, preferences, commitments, patterns | Reed in conversation, reflection, the person | Current ones, always |
| **Journal** (unstructured) | One dated entry per day they talked or trained: what happened, what was said, how they seemed, what was decided | Written when a day's conversation goes quiet, replacing the rolling summary | The last ~14 days; older entries through a `recall` tool |
| **Picture of you** | Reed's prose understanding of the person | Reflection, from notes, journal and training data | Always |

The journal is the unstructured layer, and it is how "on Monday we talked about this" works: Reed can see and cite days. Notes cite journal days as evidence. Reflection promotes what lasts from the journal into notes and the picture, and the training logs stay the record of what was actually done.

### What gets kept, what fades, what goes

Each note has a **state**, not just active/retired:

- **current**: true now; loaded every turn.
- **past**: was true and still matters as history ("patellar tendon pain, March–May 2026"). Not loaded by default; found with `recall` or the analysis tools. A healed injury becomes past, not deleted. That's the thing from a year ago that's useful again when the knee flares.
- **removed**: the person removed it. Gone from memory, and see "forgetting" below.

Plus a **validity** rule by kind:

- Permanent until changed: health history, goals and how they ended, the coaching agreement, big life facts.
- Re-checked: patterns and observations. Reflection re-tests them against the data; if the data stops supporting one for about 8 weeks, it becomes past.
- Short-lived: states with an end ("travelling this week", "sore today", "exam on Friday"). They carry an `until` date and become past on their own.

Cleanup runs inside reflection: merge near-duplicate keys, move stale patterns and expired states to past, and flag contradictions to ask about rather than resolving them silently.

### Forgetting has to reach everything

Removing a note today leaves it in the picture and the summary. A removal will:
1. drop it from notes;
2. queue a reflection pass that rewrites the picture without it;
3. scrub it from journal entries, by re-summarising the affected days.

"Forget everything about X" uses the same path. We shouldn't need Meta's "Muse may still remember" disclaimer.

## 2. Context layout and caching

Order the prompt from most stable to most volatile, so the cached prefix is as long as possible:

1. `SOUL.md`, role instructions, skills index, tool definitions: the same for every person.
2. The person: coaching agreement, picture of you, current notes, journeys. Changes at most a few times a day.
3. Journal, last ~14 days. Changes daily.
4. Conversation history. Append-only, so the cached prefix keeps growing.
5. **The moment, at the very end**, in the last message: local time and time of day, the gap since the last message, app state, momentum, and photos on this message.

OpenAI caches any prefix over ~1k tokens automatically; with Anthropic we'd set breakpoints after layers 1, 2 and 4. Moving the moment from the system prompt into the last message is the main change; layers 1–3 then cache across a whole day of turns.

## 3. Time awareness

- History gets **day separators** ("— Monday 12 Oct —") and a time on each message from either side. Reed's own lines keep their timestamp in history; the cleaner already strips a copied stamp from replies.
- The moment says the time of day in words ("it's 01:10, late at night for them"), the gap since the last message, and when they last trained.
- **Momentum**, computed from data and not from the model: "third session this week, the most since June"; "two misses in a row"; "back after 12 days".
- The journal gives named days to refer to.

## 4. Images

The vision step returns a typed record, not a free description:

- **kind**: progress/body photo, food, data screen (scale, watch, app), text or document, exercise or form, injury, place or equipment, other.
- **extracted**: verbatim text, numbers with units and dates (a scale's 81.2 kg, a watch's 5.3 km in 28:40).
- **description**: what matters for coaching, with what's seen kept apart from what's guessed.
- **sensitive**: true for body and injury photos.

What happens to it:
- The thinker reads the record and decides what to keep, with the tools it already has (`record_bodyweight`, `remember`).
- Older photos stay in history as one line ("sent a photo of a scale: 81.2 kg").
- Body photos: memory keeps "sent a progress photo" and what they asked about. Appearance is only described if they made it a goal (`SOUL.md` already says so).
- A **`look_again(photo, question)`** tool lets the thinker ask the vision model something specific ("is the knee caving in on the third rep?") instead of relying on the first generic description. That's the room for autonomy; the constraints are the kinds, the sensitivity rule, and that nothing about identity or appearance is inferred unasked.

## 5. How Reed coaches you: controls

A bottom sheet in the You sheet, next to "What Reed knows". Each control is a small picker or slider with named steps:

| Control | Steps | What it changes |
|:--|:--|:--|
| Push | Gentle · Steady · Firm · Relentless | Coaching-agreement text for when to push and how hard; how often reminders and check-ins nudge |
| Language | Clean · Casual · Swearing allowed | Agreement text; swearing needs explicit consent first |
| Depth | Just tell me · Some why · Full nerd | Agreement text; the chat word budget (×0.6 / ×1 / ×1.6) |
| Warmth | Matter-of-fact · Friendly · Warm | Agreement text |
| Check-ins | Only when it matters · Normal · Keep me accountable | The outreach review's thresholds and frequency, not just text |
| In your own words | Free text | Quoted as is |

Each step maps to a **written instruction** in a "coaching agreement" section of the prompt, layered under `SOUL.md`. For example, Relentless + Swearing: "He wants to be held to it hard. Call out excuses bluntly; swearing is welcome. The lines in your soul still hold: never mock his body, never push through pain." Where a setting also changes behaviour (word budget, outreach), it changes the config, not just the prose.

- The `coaching_style` notes become **suggestions**. When Reed notices the person wants it harder or softer, he proposes the change with a card ("Want me to be blunter?"). He never changes the agreement silently.
- **Consent:** turning on swearing (and Relentless) opens a short consent step: what it means and that it can be turned off any time. We store the setting, the consent text version and the time, with history. The wording needs a legal check before launch.
- Onboarding's existing push answer (0–2) seeds Push.

## Build order

1. **Context layout and time**: the moment at the end, day separators, stamps on both sides, time of day, momentum. Mostly prompt work, and it immediately makes caching possible.
2. **Coaching controls**: sheet, consent, agreement text, config hooks.
3. **Memory states and journal**: current/past/removed, `until` dates, journal replacing the summary, `recall`, cleanup in reflection, forgetting that propagates, and "Reed's picture of you" made visible.
4. **Images**: typed extraction, history lines, `look_again`.

Each step is testable on John's seeded year before the next.
