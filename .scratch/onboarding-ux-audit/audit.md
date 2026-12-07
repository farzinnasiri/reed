# Onboarding v2 UX audit and implementation

2026-10-04. Scope: `app/onboarding-v2.tsx` and `components/onboarding-v2/`.

The new onboarding has a coherent visual identity. Keep the warm dark palette, centered questions, mascot, rulers and week pills. The main weaknesses were reach, implicit interactions, and the cost of correcting an answer.

This route is an existing front-end-only preview. It does not save onboarding answers. No backend schema, API, auth flow or production onboarding was changed. Pain and sleep-quality fields below belong only to the preview draft.

## Findings addressed

| Priority | Finding | Change |
| --- | --- | --- |
| P1 | A fixed 144px question mascot zone plus top-aligned content leaves short inputs above comfortable thumb reach. | Smaller responsive presence zone; short questions and their answers sit above the fixed dock. Long steps scroll. Skip moved into the dock. |
| P1 | Body-map taps cycle unrelated injury states; both shoulders, knees and other paired areas share one key. | A tap selects a precise pin and a named anatomical area. Left/right are separate. An inline five-stop intensity control opens below and scrolls into view. It supports rail interaction, direct stops, keyboard arrows and removal. Continue waits for an intensity choice. |
| P1 | Pain colours encode history rather than intensity. | Named levels None, Mild, Moderate, Strong and Severe accompany colour, with red for Severe. The old preview injury-state categories are not converted into pain levels. Backend integration must treat these as different concepts. |
| P1 | The week asks users to remember tap counts. | Keep the day pills. A tap selects a day; Available, Already training and Unavailable are explicit options underneath. Changing the selected day does not change its answer. |
| P1 | The letter has no visible skip and completion is gated by its timed line sequence. | Persistent Skip letter and immediately available I'm ready. A charcoal note unfolds once and the whole letter is readable together. Reduced motion starts open. |
| P1 | The old summary cannot directly edit discomfort, sleep or the week. | Added separate editable summary groups for all three, including pain severity and optional sleep quality. |
| P1 | Browser focus can scroll an overflowing ancestor horizontally. | Clip the oversized glow at its own full-screen wrapper. Web step changes use opacity, avoiding translated focus targets outside the column. |
| P2 | Sex options are visually identical and birth-year selection is impersonal. | Labeled Ionicons with restrained accent colours. Birth-year rulers have accessible +/- controls and a delayed era quip. Caption now says Turning N this year rather than claiming an exact age from year alone. |
| P2 | Sleep asks duration only. | Optional five-stop quality question appears after duration, from Restless to Rested, with text and colour. |
| P2 | Body graphic is a joint-dot diagram, without side views. | Generated male/female clothed figures in front/back/profile views. Left and right profile views are selectable. A named-area picker gives an alternative to spatial targeting. |

## Deliberately unresolved product decisions

1. **P1, onboarding length.** `draft.ts: buildSteps` contains 21 fixed screens plus one per selected activity world. The existing progress display obscures that length. Decide which information Reed truly needs before the first useful session. This pass keeps the approved content and ordering.
2. **P1, unconfirmed defaults.** Continue accepts a default age, height, weight and shape; the week begins with seven available days. Skipping the week also leaves those defaults. Before persistence, distinguish unknown availability from an explicit answer and agree which body values may be prefilled.
3. **P1, scope of coaching promises.** The letter says it carries every method and will always say what the user needs. Consent says information stays between us. Those claims need a product/content review against actual behaviour and data use. The letter wording was preserved rather than rewritten without discussion.
4. **P2, activity-level cycling.** `controls.tsx: LevelTile` still cycles through For fun, Into it, Serious and Pro. The same discoverability concern exists here. An explicit level selector would be the next interaction to improve; it was not part of the named screen changes.
5. **P2, body-shape certainty.** The existing shape carousel assigns approximate body-fat ranges to pictures and defaults to a male image for unspecified sex. This pass only separates the discomfort figure choice from profile sex. The body-composition question still needs review.
6. **P2, summary editing of body measurements.** The existing Your body edit returns to the sex step, not a measurement-specific editor. The new discomfort/sleep/week groups each return to their correct step, but the older grouped editor remains.

## Art and motion

The built-in imagegen tool generated the body atlas and coach-note cutout. Final WebP assets total about 76 KiB. Sources and final prompts are documented in `assets/onboarding/README.md`. The body atlas is artwork, not a clinical anatomical model. Named regions are approximate; the actual tap coordinates are retained in the preview draft. A figure can be changed without changing profile sex.

The letter uses a 720ms perspective unfold from its top edge with a small delivery motion. The text is not revealed line by line, and no user action waits for the animation. Tokens live in `design/system.ts` and `design/motion.ts`, with the contract in `DESIGN.md`.

## Validation

- `npm install`: passed. It reported existing peer dependency warnings and 61 audit findings. No dependency upgrades or audit fixes were attempted.
- `npm run typecheck`: passed after the final source changes.
- `npm run convex:codegen`: passed. No backend functions were changed or published for app use.
- `npm run doctor`: 20/22 checks passed. Existing failures concern the installed Expo/Hermes versions and 12 package-version mismatches. No SDK upgrade was attempted.
- Impeccable source detector: no findings on the changed onboarding screens and controls in its single run.
- Scoped whitespace check: passed. A repository-wide check found pre-existing trailing whitespace in `components/home/goals-page-surface.tsx`; that unrelated file was left alone.
- Browser checks at `https://reed.localhost/onboarding-v2`: full flow, direct anatomical tap, pending intensity gating, intensity stop and rail selection, keyboard adjustment, removal, named-area picker, figure/view switches, birth-year quip, sleep quality, week editing, summary values, and Skip letter exit.
- Inspected mobile layouts at 412×915 and 360×740, and desktop at 1280×800. The short phone scrolls long questions and the week strip. This is browser evidence, not native-device verification.
- Native TalkBack/VoiceOver, physical thumb reach, device haptics, keyboard/IME behaviour and GPU frame cost were not tested. No native accessibility/performance score is claimed.

T3 initially stopped delivering animation frames even while the document reported itself visible. Starting a preview recording restored rendering. This was a preview-runtime issue, not a reason to rewrite the app's animation system; it is recorded in AGENTS.md.

## Follow-up: practice goals, seasons and letter, 2026-10-04

This section supersedes the earlier goal, era-copy and letter decisions above. The preview now has 20 fixed screens plus selected activity worlds.

- Replaced near goal, dream and event-type pages with The one thing, then Your year. Suggestions use the selected practice and commitment; custom text is supported. Skipping an existing goal clears it.
- Twelve recurring months per practice, beginning with the current month. All-year defaults, seasonal painting, peak markers, named monthly pins with editing/removal. Month targets are 48px; rows scroll without overflowing the page. First painting starts a seasonal row, including after All year is restored.
- Chosen goals, current seasons and upcoming peaks affect the preview focus heuristic. Separate summary edit links retain both screens' answers. Removed practices cannot lend their goals to another practice.
- Age maths and requested age-band copy replace generation jokes.
- Shorter letter capitalizes the greeting, quotes the chosen goal and resolves the next peak year. No generic activity-list fallback. The envelope has separate SVG layers; writing uses paragraph word counts, personal underline, YOUR pulse, mascot reactions, signature draw and final soft haptic. Ready appears at completion; tapping the note or Show full letter completes it immediately. Skip always works. Reduced motion settles all animated parts immediately.

Validation: TypeScript passed; five focused Node tests passed for month/year rollover, seasonal focus, removed practices, skipped goals, and practice/commitment suggestions. Browser walkthroughs at 390 × 844 and 360 × 740 verified suggestions, custom text, season cycling, event pin creation/removal, summary editing, clearing a goal via Skip, age 29/30 boundary, timed letter, Show full letter, ready and skip exits. No letter progress element or invalid accessible SVG attribute remained. At 390 × 844 the chosen sample letter fits without scrolling; at 360 × 740 it scrolls and keeps both footer actions visible. No new application console error occurred in these runs; older T3/Electron diagnostics remained in the tab's history. Expo Doctor remains 20/22 with the pre-existing Hermes/SDK and package-version failures. No dependency or backend changes; installation and Convex codegen had already completed in the earlier pass. Native release-device motion/haptics and OS Reduce Motion were not exercised. Browser recording stopped, but exceeded T3's 50 MiB transfer limit and was not exported.

## Figure and spacing refinement — 2026-10-04

- Kept question placement; measured spare space now controls mascot size and vertical position, settling with the shared morph spring. Dense screens retain the smaller presence.
- Removed figure selection from discomfort. Prior sex chooses female/male/neutral; unanswered defaults to male.
- Replaced the opaque atlas with genuine transparent front/back PNG cutouts, including an ordinary female figure and a neutral figure. Asset provenance is in assets/onboarding/README.md.
- Removed side angles, duplicate instructions and selected-area chips. Tapping colors the local figure area; a compact inline rail edits intensity. A single list icon replaces the figure with an accessible named-area list.
- At compact heights the figure reduces while editing so the rail stays above the dock. Tint radius follows figure size to avoid coloring the opposite limb.
- Browser checks: 430×932 female transparency and direct knee selection; 360×740 neutral automatic selection, compact editor, keyboard Severe selection, front/back persistence, named upper-back selection, removal, and no horizontal overflow. Typecheck and all five onboarding goal tests passed. Native touch/haptic behavior was not device-tested.

## Directions and values replacement — 2026-10-05

Replaced the goal sentence and year strip with Where do you want to go and Why do you move. Direction is omitted for one practice or all-Pro selections; non-Pro tiles cycle Keep/Grow/All in without altering experience. Values retain tap order, cap at three, close ranking gaps on removal, and each has a Reed reaction. Skip clears the respective answers.

Removed goal/season draft fields and their obsolete helpers/tests. Preview focus weights are 1/2/4 for Keep/Grow/All in with a maintenance share; ordered values appear as coaching priorities and long-run health reduces the initial support schedule. Review editing and letter personalization consume the new fields. No backend schema or production planner contract was changed; the route remains in-memory.

Validation: npm install, typecheck, five focused direction/value regression tests and Convex codegen passed. Expo Doctor retains two existing failures (Hermes/package alignment). Browser preview loads, but resize/click automation repeatedly timed out or reported unavailable host, so this pass does not claim visual/interaction QA or native-device verification.
