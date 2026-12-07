# v3.3 mesh refinement validation

- Edited the saved v3.2 source using refine_bodies.py; no remeshing, decimation or foundation rebuild.
- Inspected real orthographic front/side/back source renders before/after, plus onboarding appearance (adiposity .4, muscularity 1).
- Fresh saved-source comparison: identical triangle topology, UVs, source IDs, pain/muscle labels and patch topology; head and ground-contact displacement exactly zero; height 1.72 m unchanged.
- Original v3.2 source SHA256 remains 720386568579d94b7d2754f025ee5c0aee04b76dc73530fc952225c6945b858f.
- Mirror-surface p95 error: male .94 mm, female 1.14 mm, within the retained decimated source surface tolerance.
- Both exported GLBs reimport in fresh Blender scenes. Five appearance combinations per variant pass finite geometry, triangle orientation, inner-thigh clearance and below-neck nonadjacent intersection checks (zero intersections).
- Hidden patch morph correspondence error < 0.000000061 m; patch normals identical to corresponding body normals.
- Both gzip payloads roundtrip byte-identically and satisfy delivery/source integrity hashes.
- Four body runtime tests pass, including GLTFLoader parsing, hidden-patch morph weights, all 27 discomfort regions and torso/arm highlight isolation.
- Typecheck and focused ESLint pass; Expo Doctor 21/21.
- Runtime imports only the v3.3 gzip pair. Mesh counts and triangles unchanged. No Android builds, emulators, recordings or rig/retargeting tests.
