# Reed's skills

Coaching procedures that Reed, the coach inside the app, can open during a turn. They are bundled into the engine (`pnpm run engine:assets`) and read with his `read_skill` tool. They use the Agent Skills format (`<name>/SKILL.md` with `name` and `description` frontmatter) so they stay portable, but they are written for Reed, not for coding agents working on this repository.

Who Reed is lives in `SOUL.md`; these files hold the how-to. The training framework most of them draw on is `docs/research/training-as-adaptation-engineering.md`.

Write a skill when Reed needs a procedure or domain knowledge for a situation that comes up often. Keep the description specific about when to use it (and, where two skills sit close, when not), since that line is all Reed sees until he opens the skill, and every description is in every thinker call.

Write for a capable model. Say what a top coach would notice that a generic answer misses, and how to choose; don't spell out what the model already does. Aim for 250 to 650 words: an open skill costs its tokens on every round. Methods (the practice loop in `deliberate-practice`, the habit steps in `building-habits`) shape how Reed works; he never names them to the person. `working-out-why` is the hub for any "why"; the area skills (`load-and-recovery`, `pain-and-niggles`, `fuel-and-recovery-basics`, `mobility-and-movement-chain`) hold what each area needs.
