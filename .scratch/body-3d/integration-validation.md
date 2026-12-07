# Body integration validation

## Onboarding integration and torso fix, v3.2

- Source diagnosis: v3.1 abdomen patch contained 1,005 triangles including inner arms/forearms (up to .316m from the centerline). V3.2 separates selection from the conservative deformation mask; abdomen is 698 torso triangles, with slice extents <=.167m. Both male/female torso patches pass a regression excluding arm islands.
- All 27 region anchors remain selectable on both actual GLBs after morphing. Blender re-import, five morph combinations, patch correspondence and normals checks passed. V3.0 and v3.1 canonical hashes remain unchanged.
- The discomfort step consumes sex and body shape from the onboarding draft, defaults fullness to .4, fixes muscularity to 1, and has no appearance or gender controls. Selection shifts the model left and exposes a continuous vertical drag rail with five discrete severity stops. A rotation icon replaces front/back tabs. The neutral illustration uses the same selection/severity layout.
- Playground route/component, appearance controls and browser debug handle removed. The new onboarding remains its existing in-memory draft flow; no persistence/auth/backend changes were made.
- Typecheck, full lint plus explicit `--no-ignore` lint of touched onboarding files, 152 tests, Expo Doctor (21/21) and web production export passed. Web export contained only the verified v3.2 gzip pair; disposable output removed.
- Browser: ordinary onboarding navigation attempted. T3 preview stopped delivering requestAnimationFrame callbacks despite visible state, leaving a screen transition paused. The focused vertical gesture/rotation motion check could not be completed. No recordings, RAF shims or app workarounds were used; physical motion/native runtime are not claimed as verified.

## Earlier v3.1 checks

- Expo SDK 57.0.27; npm install, typecheck, lint and web production export passed.
- npm test: 151 passed. Expo Doctor: 21/21 checks passed.
- Delivery: only the two v3.1 gzip GLBs were present in the web export; both exported hashes matched the delivery manifest. Original v3.0 GLB hashes remain unchanged. Disposable web export removed afterward.
- Blender source validation: both v3.1 GLBs re-imported; 62 meshes each; 27 discomfort regions and 34 muscle patches. All five morph combinations had zero flipped triangles or nonadjacent intersections below the neck. Patch morph delta error < 0.000000061 m; transferred normals matched exactly.
- Node checks loaded both actual gzip GLBs, verified corruption rejection, all hidden-patch weights and all 27 visible region anchors after morphing.
- Focused browser checks: male biceps tap opened the intensity editor; severe intensity showed red #df343b at .85 opacity. Female: 233 picks across five morph settings/four angles covered all 27 regions with no wrong-region results. Independent primary/secondary/pain roles produced 1/3/5/8 draw calls for empty/quads/glutes+hamstrings/combined roles. Hidden meshes had current morph weights. Exercise previews start disabled.
- Browser performance sample: {"drawCalls":2,"pixelRatio":1.5,"renderCpuPlusGpuMedianMs":0,"renderCpuPlusGpuP95Ms":0.5999999642372131,"scope":"desktop browser; synchronous render benchmark, not Android frame pacing","triangles":28223,"variant":"female"}. This is a desktop synchronous render sample, not phone frame pacing. Preview animation-frame delivery intermittently stalled despite visible state; decode/parse completed normally. No recording was used.
- Android tools, SDK downloads, export and temporary Android cache created during the initial investigation were removed at the user's request (approximately 843 MiB). No emulator or Gradle build ran. Native runtime, WebView performance and APK/AAB size savings were not measured.
- Loose gzip pair: 5,997,232 bytes vs 11,670,164 canonical bytes. This 48.6% reduction does not establish packaged-app savings.
