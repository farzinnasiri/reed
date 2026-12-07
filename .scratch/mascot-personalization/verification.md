# Mascot and local accents — 2026-10-05

- Removed resting lateral gaze biases from listening/speaking/watching/thinking. Semantic gaze and small animated glances remain. Exact quadratic bounds recenter asymmetric eye pairs while preserving their shape.
- Quiet home, without cards or a coach note, grows its measured mascot slot up to 25%. Responsive width/height limits reduce the increase on compact screens. Other home sizes and the corner remain as before.
- Theme provider resolves five local palettes: Blue, Rose, Sage, Silver, Amber. Automatic uses profile/onboarding gender; manual settings win. Storage contains color IDs only; no backend changes. Hydration preserves choices made while it loads and writes are serialized.
- Home SVG/Skia glows, mascot halo and accent controls use the selected palette. Semantic health/status/data colors stay independent.
- Browser: Rose selected and retained after full reload; rose gradient stops present; quiet mascot measured at 140px versus 112px before. Silver swatch/checkmark used dark foreground. Sage selection updated storage and aria-checked. Restored Automatic after settings QA.
- Typecheck passed. 20 focused tests passed across accents, presence geometry and existing onboarding direction flow. Palette tests verify at least 4.5:1 contrast for button text and accent ink on the three main surfaces.
- Native rendering/haptics were not device-tested. Browser resize tools timed out; this pass does not claim narrow-viewport visual QA. Onboarding preview selection is wired and its gender mapping covered by tests; live browser walking was interrupted by preview-client failures.
- Required install/Doctor/codegen ran earlier in this same session; no dependencies or Convex code changed here. Doctor retained the existing Hermes and dependency-alignment findings.

## Onboarding color and letter follow-up

- Onboarding has a scoped Blue starting palette, independent of stored app colors. Selecting sex switches the local app preference to Automatic and updates the default. Both palettes blend for 360ms, starting from the visible colors when interrupted. Reduced motion applies the target immediately. No backend changes.
- Browser completed the preview through sex, skipped optional questions, and reached the finished letter at 393 × 851. Selecting Female produced multiple intermediate blue/Rose samples at 40ms intervals and settled at rgb(184, 80, 112). Storage held Automatic/Rose afterwards.
- A fresh preview remained Blue with Automatic/Rose already on disk. Opening the actual app preserved Automatic/Rose and rendered 12 Rose glow stops; profile initialization now waits for hydration and only supplies an automatic default when no local choice exists.
- Removed the separate recipient label and its 32px row. Signature is next to the greeting in the paper header: x=203, y=164, width=148px; greeting starts x=42, y=144. No horizontal overflow at 393px. Finished signature clip reaches 1839, its full viewbox width. Ready action appears after the draw.
- Delivery/flap/paper and paragraph writing are faster; signature remains 1500ms plus its existing 500ms hold. With love gains the requested heart. Tap-to-reveal, explicit Show full letter, Skip and reduced-motion completion remain.
- Typecheck and all 20 focused tests pass. Native animation performance/haptics remain untested.
- Finished letter screenshot: /Users/farzin/.t3/userdata/browser-artifacts/browser-screenshot-reed-localhost-muv6b8jc-2bf2afe7.png

## Listening face and required onboarding follow-up

- Removed the inward-moving dash glyph, its now-unused renderer/geometry, listening tilt and automatic lateral gaze. Listening uses two equal upright eyes centered at -17.5/+17.5 with matching stroke and baseline. Home and onboarding focus keep gaze centered. Browser verified the real listening component on the name field: two visible paths, core angle zero and aperture x=0.
- Sex, birth year, height, weight and body shape no longer expose Skip. The age/height/weight/shape controls accept their displayed default through Continue; sex still requires an answer, including Prefer not to say. Optional coaching context retains Skip. Removed the invisible top-bar Skip control entirely.
- The dock uses shared layout motion. Browser measured Continue morphing through 436, 424, 416, 404, 396, 384, 376 to 368px when leaving required shape for optional discomfort; required body pages measured 440px with no Skip, optional pages add the 64px Skip and 8px gap.
- Review rows start collapsed and show short summaries. Browser verified plan expansion reveals support work; body expansion exposes five individual Edit actions and aria-expanded=true. Editing returns to the summary. Details stay scrollable.
- All three diagnostic recording files created in this session were stopped/deleted at the user's request. No recordings were used for subsequent QA or shared in the final response. Do not use recording previews routinely.
- Final typecheck and 22 focused tests pass. Native rendering and haptics remain untested.
