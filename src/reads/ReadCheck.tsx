import { useState } from 'react'
import type { ReadCheck as Check } from '../lib/content'
import { Badge } from '../components/ui'

/**
 * The quick end-of-read check: each question locks on the first pick and
 * shows whether it was right, with the explanation. Calls `onComplete` once
 * every question is answered.
 */
export function ReadCheck({
  readId,
  checks,
  onComplete,
}: {
  readId: string
  checks: readonly Check[]
  onComplete: (correct: number) => void
}) {
  const [picks, setPicks] = useState<(number | undefined)[]>(() => checks.map(() => undefined))

  const pick = (q: number, option: number) => {
    if (picks[q] !== undefined) return
    const next = picks.map((p, i) => (i === q ? option : p))
    setPicks(next)
    if (next.every((p) => p !== undefined)) {
      onComplete(next.filter((p, i) => p === checks[i].answer).length)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {checks.map((c, q) => {
        const chosen = picks[q]
        const answered = chosen !== undefined
        const right = chosen === c.answer
        return (
          <fieldset key={q} className="flex flex-col gap-2" disabled={answered}>
            <legend className="mb-2 font-semibold [overflow-wrap:anywhere]">
              {q + 1}. {c.prompt}
            </legend>
            {c.options.map((option, i) => {
              const isAnswer = i === c.answer
              const border = !answered
                ? 'border-border hover:border-text-muted'
                : isAnswer
                  ? 'border-success'
                  : i === chosen
                    ? 'border-danger'
                    : 'border-border opacity-70'
              return (
                <label
                  key={i}
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${border}`}
                >
                  <input
                    type="radio"
                    name={`${readId}-check-${q}`}
                    checked={chosen === i}
                    onChange={() => pick(q, i)}
                    className="mt-0.5 size-5 shrink-0 accent-accent"
                  />
                  <span className="flex-1 [overflow-wrap:anywhere]">{option}</span>
                  {answered && isAnswer && <Badge tone="success">Answer</Badge>}
                </label>
              )
            })}
            {answered && (
              <div role="status" className="flex flex-col gap-1">
                <p className={`font-semibold ${right ? 'text-success' : 'text-danger'}`}>
                  {right ? 'Correct' : 'Not quite'}
                </p>
                <p className="text-sm text-text-muted [overflow-wrap:anywhere]">{c.explanation}</p>
              </div>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}
