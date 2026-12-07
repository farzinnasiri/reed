# v3.4 region correction

Reproduction: npx tsx --test tests/body-3d.test.ts. Before the fix, a direct male abdomen hit at 155,133 returned right_hip; a female abdomen hit at 157,127 returned right_elbow. The direct-surface priority fix made the regression pass on v3.3 before changing assets. Missing front/back leg and forearm regions independently failed before authoring them.

The v3.4 source partitions existing v3.3 geometry, including muscle patches, with no runtime region remapping. Body indices, positions, normals, UVs and all three morph buffers are byte-identical to v3.3. The original v3.3 Blender source hash remains 6e407e65984624cff8d9603e9e93a68a0f2efaff729c9eb5f0f0a7c020ff2758.

Five runtime tests pass for both delivered models. Coverage includes all 45 discomfort regions, direct abdomen hits, isolated front/back thigh pain, independent quads/hamstrings roles, clearing selection, hidden patch morph weights and lossless decoding. Fresh Blender reimport and five morph combinations per variant pass, with zero nonadjacent below-neck intersections; patch morph error < 0.000000061 m and matching normals. Orthographic source checks confirm front thigh does not color the back and forearm does not extend to the wrist/hand. Workbench inspection uses solid patch colors; runtime uses vertex-alpha feathering.

Typecheck and focused lint pass. No backend changes, Android builds or recording previews. No exhaustive onboarding replay was needed.
