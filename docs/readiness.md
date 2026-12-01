# Readiness model

Readiness estimates how well the material is covered and retained, per objective, per domain and overall. It is **an estimate, not a predicted exam score**: it says how much of the blueprint you have recently shown you can answer, nothing about the scaled score CompTIA reports.

Code: `src/lib/readiness/model.ts` (`buildReadiness`, pure); React reads it through `useReadiness()` in `src/store`. Every constant below lives in `READINESS_PARAMS` under the same name, and `buildReadiness` takes `params` overrides, so tuning means editing one object. Overrides that are `undefined` are ignored, and a value outside the range in the table below throws a `RangeError` naming the parameter.

## Inputs

- **Question attempts**: the store keeps the latest 20 per question (`QUESTION_ATTEMPT_CAP`). A right answer scores 1, a wrong one 0.
- **PBQ attempts**: the latest 20 per PBQ (`PBQ_ATTEMPT_CAP`), each scored `earned / possible`, clamped to 0..1.
- **Card state**: FSRS retrievability at `now` (the chance of recalling the card), from ts-fsrs. Unreviewed or malformed cards count 0.
- **Objectives file**: which objectives belong to which domain, and each domain's exam percentage (`weight`).
- **`now`**: the time ages are measured from. `useReadiness` uses the current time, refreshed every 15 minutes and whenever the tab becomes visible again, so decay advances in a tab left open.

Synced progress is only checked to be JSON, so attempts that can't be used are skipped: a question or PBQ attempt without a finite time, and a PBQ attempt whose `earned` or `possible` isn't finite or whose `possible` is 0 or less. One bad record never turns readiness into NaN. Progress for items that are not in the content, or objectives that are not in the objectives file, is ignored. Without an objectives file, domains are derived from the objective IDs (`2.4` is in domain 2) and weighted equally.

## Per objective

Questions and PBQs are pooled as "practice"; cards are a separate, smaller part.

### Freshness

```
freshness(age) = 1                                          if age <= graceDays
               = 0.5 ^ ((age - graceDays) / halfLifeDays)   otherwise
```

Future-dated attempts (clock skew between devices) count as age 0.

### Practice accuracy

For each question or PBQ, only its latest `recentAttempts` attempts count. Each counted attempt gets a weight:

```
weight = recencyRatio ^ rank  *  freshness(age)  *  itemWeight
```

- `rank` is 0 for the item's latest attempt, 1 for the one before, and so on. A mistake followed by a right answer scores higher than the reverse.
- `itemWeight` is 1 for a question and `pbqWeight` for a PBQ.

```
accuracy = sum(weight * score) / sum(weight)       (null with no attempts)
```

Taking only the latest few attempts per item (the cap) means drilling one question 20 times neither drowns out the rest of the objective nor hides that the rest is unseen.

### Coverage

```
coverage       = sum over items of itemWeight * freshness(age of the item's latest attempt)
                 / sum over items of itemWeight
coverageFactor = min(1, coverage / coverageTarget)
practice       = accuracy * coverageFactor          (0 with no attempts)
```

Items are all the objective's questions and PBQs in the content, seen or not. Full credit comes at `coverageTarget`, not 100%. Coverage uses freshness, so **stale data lowers mastery**. The accuracy alone could not do this, because the weights cancel when everything is equally old.

### Cards

```
retrievability = mean FSRS retrievability over all the objective's cards (unreviewed = 0)
retention      = min(1, retrievability / cardTargetRetention)
```

FSRS schedules reviews for about 90% recall, so a deck kept on schedule sits near 0.9. Dividing by `cardTargetRetention` gives that full credit. Retrievability already falls with time, so cards need no extra decay.

### Mastery

```
mastery = practice                                          if the objective has no cards
        = (1 - cardWeight) * practice + cardWeight * retention
```

Cards alone can reach at most `cardWeight`: recalling terms is not the same as answering exam-style questions. The other side of this: every objective in the current content has cards, so perfect quizzes with full coverage but no card reviews top out at `1 - cardWeight` (80). Set `cardWeight` to 0 to make readiness practice-only. An objective with no questions, PBQs or cards scores 0.

### Evidence, band and confidence

```
evidence  = sum over counted attempts of freshness(age) * itemWeight
halfWidth = min(1, bandZ * 0.5 / sqrt(evidence + 1))
band      = [mastery - halfWidth, mastery + halfWidth], clamped to 0..1
```

Confidence is `low` below `mediumEvidence`, `medium` below `highEvidence`, and `high` from there. Card reviews add no evidence.

The band is a **heuristic**, not a statistical interval. Its width is the worst-case (p = 0.5) binomial interval for that many effective attempts. It always contains the estimate, stays within 0..1, narrows as evidence grows and widens again as the evidence goes stale.

## Per domain and overall

```
domain mastery = mean of its objectives' mastery     (every objective counts equally)
overall        = sum(domain weight * domain mastery) / sum(domain weights)
```

Unstudied domains count as 0; they are never left out. A negative or non-finite domain weight counts as 0. With domain 1 (12%) perfect and nothing else studied, overall is 12.

A domain's half-width is the mean of its objectives' half-widths. Overall is the weight-averaged mean of the domain half-widths. This is conservative, because it assumes the objectives' errors move together. Confidence for a domain or overall is the label an objective with that half-width would get. So "high" overall needs about `highEvidence` fresh attempts in every objective, not in total. `evidence` for a domain or overall is the sum over its objectives.

## Constants

| Name                  | Default | Allowed             | Effect of raising it                                                                |
| --------------------- | ------- | ------------------- | ----------------------------------------------------------------------------------- |
| `recentAttempts`      | 5       | integer >= 1        | More history per item counts; older mistakes linger longer                          |
| `recencyRatio`        | 0.7     | (0, 1]              | Older attempts within an item weigh closer to the latest (1 = no recency weighting) |
| `graceDays`           | 7       | >= 0                | Longer before anything starts to fade                                               |
| `halfLifeDays`        | 30      | > 0                 | Slower fading of stale practice                                                     |
| `pbqWeight`           | 3       | > 0                 | PBQs count more, in accuracy, coverage and evidence                                 |
| `coverageTarget`      | 0.6     | (0, 1]              | More of each objective must be practised for full credit                            |
| `cardWeight`          | 0.2     | [0, 1]              | Cards matter more; also the most cards alone can reach                              |
| `cardTargetRetention` | 0.9     | (0, 1]              | Cards need higher recall for full credit                                            |
| `bandZ`               | 1.645   | >= 0                | Wider bands (1.645 matches a two-sided 90% interval)                                |
| `mediumEvidence`      | 5       | >= 0                | More attempts needed before confidence is medium                                    |
| `highEvidence`        | 15      | >= `mediumEvidence` | More attempts needed before confidence is high                                      |

## Worked example

Objective 2.4 has 28 questions and 30 cards. You have answered 20 of the questions in the past week, with a recency-weighted accuracy of 0.8. 15 cards are on schedule, at mean retrievability 0.9, and 15 are unreviewed.

- coverage = 20 / 28 = 0.71, coverageFactor = min(1, 0.71 / 0.6) = 1
- practice = 0.8 * 1 = 0.8
- retrievability = (15 * 0.9) / 30 = 0.45, retention = 0.45 / 0.9 = 0.5
- mastery = 0.8 * 0.8 + 0.2 * 0.5 = 0.74
- With one or two answers per question, evidence is about 30, so halfWidth = 1.645 * 0.5 / sqrt(31) = 0.15. The band is 0.59 to 0.89, and confidence is high.

If you then stop for two months, freshness is 0.5 ^ ((60 - 7) / 30) = 0.29. Coverage falls to 0.21 and coverageFactor to 0.35, so practice drops to 0.28. Evidence falls to about 9, so confidence becomes medium.
