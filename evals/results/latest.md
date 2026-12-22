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
| hard: round 4 | 39/40 | 97.5% |

The supplied samples repeat about 100 patterns, so read that row as a smoke test. We wrote every harder set ourselves. **First-run scores on unseen wording, with rules only: round 2, 48/64 (75%); round 3, after fixes, 31/36 (86%); round 4, 35/40 (88%).** All three were then used for tuning, so their current scores say less. The held-out set is never used for tuning.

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
| en, round 4 | 17/18 | 94.4% |
| hinglish, round 4 | 10/10 | 100.0% |
| hi, round 4 | 6/6 | 100.0% |
| ta, round 4 | 6/6 | 100.0% |

## Remaining failures (1)
- **hard: round 4, en**: "Its 4th floor not 3rd. House 21, 4th floor, Hill Road, 400021" → "yes"
  wanted House 21, 4th floor, Hill Road / - / 400021 (status NDR, slot null, address 4th floor, Hill Road / - / 400021, COD, opted out false)
