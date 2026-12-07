# Local body-asset QA

The asset session's downloaded source bundles, intermediate models, retired neutral
assets, render experiments, backups and test dependencies were removed after handoff.
The production source and validation evidence remain under `art/body-3d/`; runtime
assets and previews remain under `assets/body-3d/`.

These small scripts reproduce the desktop viewer and compression comparisons:
`serve_qa.py`, `viewer.html`, `browser-tests.js`, `compression-viewer.html`,
`compression-checks.js`, and `validate_glb.cjs`. Restore their dependencies with
`npm install --prefix .scratch/body-3d/qa`, then run
`python3 .scratch/body-3d/serve_qa.py` when needed. The viewer uses port 8768.
No asset QA server was left running after cleanup.

Recent app-development logs in this folder belonged to a separate active session
and were preserved. Do not assume those logs or the Reed app server are abandoned.
