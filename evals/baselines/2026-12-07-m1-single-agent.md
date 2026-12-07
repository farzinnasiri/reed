# Eval run: m1-single-agent-2026-12-07

2026-12-07T23:00:24.234Z to 2026-12-07T23:01:42.210Z, commit a10959e.
Models: thinker openai/gpt-6.1-terra (medium), analyst openai/gpt-6.1-terra (medium), researcher openai/gpt-6.1-terra (medium), voice google/gemini-4-neon (low). Judge: openai/gpt-6.1-terra.

- Cases: 7 (0 errors), 6 pass every hard check.
- Hard checks: 37 / 38.
- Judge: 2 / 7 pass; grounding 3.29, usefulness 3.43, brevity 4, tone 4.43.
- Latency per turn: p50 23.1 s, p95 54.2 s.
- Cost: $0.4730 for the engine ($0.0676 a turn), $0.0501 for the judge.

| case | hard checks | judge | g | u | b | t | s | $ |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [john-a02-heaviest-weight](transcripts/john-a02-heaviest-weight.md) | pass | FAIL | 5 | 2 | 4 | 4 | 54 | 0.073 |
| [john-a03-longest-workout](transcripts/john-a03-longest-workout.md) | pass | FAIL | 2 | 5 | 4 | 5 | 50 | 0.127 |
| [john-a08-ten-pull-ups](transcripts/john-a08-ten-pull-ups.md) | pass | FAIL | 2 | 4 | 5 | 4 | 23 | 0.075 |
| [john-a10-last-trained](transcripts/john-a10-last-trained.md) | fail: required_tool_called | pass | 5 | 4 | 4 | 5 | 15 | 0.044 |
| [john-b13-week-with-bjj](transcripts/john-b13-week-with-bjj.md) | pass | FAIL | 2 | 2 | 4 | 4 | 29 | 0.072 |
| [alex-03-handstand-stuck](transcripts/alex-03-handstand-stuck.md) | pass | FAIL | 2 | 3 | 4 | 4 | 21 | 0.038 |
| [alex-04-back-after-five-weeks](transcripts/alex-04-back-after-five-weeks.md) | pass | pass | 5 | 4 | 3 | 5 | 21 | 0.044 |

g grounding, u usefulness, b brevity, t tone (1 to 5); s seconds; $ engine cost (estimated where OpenRouter reported none).