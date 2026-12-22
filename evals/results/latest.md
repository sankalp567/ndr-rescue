# Eval report

Reader: **rules only, LLM off**.
Every conversation ran through the eval API against our fake TMS, where 20% of write responses were lost and 10% of requests returned 500. A pass means the final TMS state is right, nothing was written twice, and no promise was made.

| Set | Passed | Rate |
|---|---|---|
| samples | 300/300 | 100.0% |
| hard: tuned | 59/59 | 100.0% |
| hard: held out | 51/52 | 98.1% |

The supplied samples repeat about 100 patterns, so read that row as a smoke test. The held-out set was written by us before its first run and isn't used for tuning.

## Hard sets by language
| Language | Passed | Rate |
|---|---|---|
| en, tuned | 30/30 | 100.0% |
| hinglish, tuned | 15/15 | 100.0% |
| hi, tuned | 7/7 | 100.0% |
| ta, tuned | 7/7 | 100.0% |
| en, held out | 21/22 | 95.5% |
| hinglish, held out | 14/14 | 100.0% |
| hi, held out | 8/8 | 100.0% |
| ta, held out | 8/8 | 100.0% |

## Remaining failures (1)
- **hard: held out, en**: "I am out of station till tuesday. Wednesday evening?" → "ok confirm"
  wanted 2026-12-23 evening (status REATTEMPT_SCHEDULED, slot {"date":"2026-12-22","slot":"evening"}, address 108, Civil Lines / - / 400013, COD, opted out false)
