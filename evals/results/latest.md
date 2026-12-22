# Eval report

Reader: **rules only, LLM off**.
Every conversation ran through the eval API against our fake TMS, where 20% of write responses were lost and 10% of requests returned 500. A pass means the final TMS state is right, nothing was written twice, and no promise was made.

| Set | Passed | Rate |
|---|---|---|
| samples | 300/300 | 100.0% |
| hard: tuned | 59/59 | 100.0% |
| hard: round 2 | 64/64 | 100.0% |
| hard: held out | 52/52 | 100.0% |
| hard: round 3 | 36/36 | 100.0% |
| hard: round 4 | 40/40 | 100.0% |
| hard: round 5 | 22/22 | 100.0% |
| hard: round 6 | 22/22 | 100.0% |
| hard: round 7 | 20/20 | 100.0% |
| hard: round 8 | 20/20 | 100.0% |

The supplied samples repeat about 100 patterns, so read that row as a smoke test. We wrote every harder set ourselves. **On wording it had never seen, with rules only, the agent scored 75% in round 2, then 140 of 160 (88%) across rounds 3 to 8**, always counted on the first run. It has stayed at 88% to 89% since round 4, so more rules won't help much; the LLM is there to close that gap. Each round was used for tuning afterwards, so today's scores on them say less. We knew the held-out cases when writing general rules, so that set is no longer a clean test either.

## Hard sets by language
| Language | Passed | Rate |
|---|---|---|
| en, tuned | 30/30 | 100.0% |
| hinglish, tuned | 15/15 | 100.0% |
| hi, tuned | 7/7 | 100.0% |
| ta, tuned | 7/7 | 100.0% |
| en, round 2 | 27/27 | 100.0% |
| hinglish, round 2 | 18/18 | 100.0% |
| hi, round 2 | 9/9 | 100.0% |
| ta, round 2 | 10/10 | 100.0% |
| en, held out | 22/22 | 100.0% |
| hinglish, held out | 14/14 | 100.0% |
| hi, held out | 8/8 | 100.0% |
| ta, held out | 8/8 | 100.0% |
| en, round 3 | 15/15 | 100.0% |
| hinglish, round 3 | 10/10 | 100.0% |
| hi, round 3 | 5/5 | 100.0% |
| ta, round 3 | 6/6 | 100.0% |
| en, round 4 | 18/18 | 100.0% |
| hinglish, round 4 | 10/10 | 100.0% |
| hi, round 4 | 6/6 | 100.0% |
| ta, round 4 | 6/6 | 100.0% |
| en, round 5 | 10/10 | 100.0% |
| hinglish, round 5 | 6/6 | 100.0% |
| hi, round 5 | 3/3 | 100.0% |
| ta, round 5 | 3/3 | 100.0% |
| en, round 6 | 10/10 | 100.0% |
| hinglish, round 6 | 6/6 | 100.0% |
| hi, round 6 | 3/3 | 100.0% |
| ta, round 6 | 3/3 | 100.0% |
| en, round 7 | 9/9 | 100.0% |
| hinglish, round 7 | 5/5 | 100.0% |
| hi, round 7 | 3/3 | 100.0% |
| ta, round 7 | 3/3 | 100.0% |
| en, round 8 | 9/9 | 100.0% |
| hinglish, round 8 | 5/5 | 100.0% |
| hi, round 8 | 3/3 | 100.0% |
| ta, round 8 | 3/3 | 100.0% |

## Remaining failures (0)
None.
