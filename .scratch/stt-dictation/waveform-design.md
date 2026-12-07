# Waveform composer study

User direction, 22 October 2026: keep the composer one row; the microphone morphs into a waveform. Use gpt-transcribe. Parent owns this study; reliability and contextual permissions are delegated separately.

The prototype preserves the Reed palette, Figtree, session button and presence area. The composer is 56 px tall. Seven microphone strokes interpolate to seven rounded waveform bars over 280 ms with a quartic ease-out. Reduced motion resolves the shape immediately and uses static levels. The prototype waveform is synthetic and must use actual metering in a later application UI implementation.

Done occupies the trailing 44 px target. The keyboard control folds the waveform beside an editable draft while recording continues. Starting capture from a focused field preserves typing mode. Clip processing and recovery use the existing presence area and a separate details panel. No extra composer row. Send waits for all clips to resolve or be discarded.

`prototype.html` is self-contained and embeds the existing Figtree font. `waveform-body.html` is its editable source before the font is inserted. `verify-waveform.js` is the bounded browser interaction/layout check. Screenshots are under `output/playwright/waveform-*.png`.

Verification: 10 behavior checks and 75 state/width cases passed. The composer stayed 56 px high, visible action targets were at least 44 px, and no horizontal overflow was found at 320, 360, 390, 600 or 728 px. T3 html_preview inspected phone and desktop renders. T3 browser interaction later timed out twice with `Preview automation evaluate timed out after 15000ms.`, so the final interaction/layout check used Playwright CLI. This is simulated UI evidence only; no microphone, OS permission, provider, persistence or physical-device claims. The static design detector assumed a white outer page; standalone outer-text fallbacks were adjusted while retaining T3 injected theme colors. Existing 28 px composer radius and small geometry radii are intentional prototype geometry, not design-system changes. No separate design-review subagent was added beyond the two requested implementation agents.
