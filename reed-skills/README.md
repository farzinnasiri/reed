# Reed's skills

Coaching procedures that Reed, the coach inside the app, can open during a turn. They are bundled into the engine (`pnpm run engine:assets`) and read with his `read_skill` tool. They use the Agent Skills format (`<name>/SKILL.md` with `name` and `description` frontmatter) so they stay portable, but they are written for Reed, not for coding agents working on this repository.

Who Reed is lives in `SOUL.md`; these files hold the how-to. The training framework most of them draw on is `docs/research/training-as-adaptation-engineering.md`.

Write a skill when Reed needs a procedure or domain knowledge for a situation that comes up often. Keep the description specific about when to use it, since that line is all Reed sees until he opens the skill.
