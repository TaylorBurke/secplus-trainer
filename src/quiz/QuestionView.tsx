import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, ProgressBar } from '../components/ui'
import {
  isMultiSelect,
  type OptionOutcome,
  type QuizResponse,
  type SessionQuestion,
} from '../lib/quiz'

const MAX_KEY_OPTIONS = 6

const OUTCOME: Record<
  OptionOutcome,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }
> = {
  correct: { label: 'Correct', tone: 'success' },
  missed: { label: 'Correct answer (not selected)', tone: 'warning' },
  wrong: { label: 'Incorrect', tone: 'danger' },
  unselected: { label: '', tone: 'neutral' },
}

const rowBorder: Record<OptionOutcome, string> = {
  correct: 'border-success',
  missed: 'border-warning border-dashed',
  wrong: 'border-danger',
  unselected: 'border-border',
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true
  if (t instanceof HTMLInputElement) return t.type !== 'radio' && t.type !== 'checkbox'
  return t.isContentEditable
}

export function QuestionView({
  question,
  position,
  total,
  answered,
  response,
  paused,
  onSubmit,
  onNext,
  onFinish,
}: {
  question: SessionQuestion
  /** 1-based position in the session. */
  position: number
  total: number
  answered: number
  /** Set once the question has been submitted. */
  response?: QuizResponse
  /** True while a dialog is open; keyboard shortcuts are off. */
  paused?: boolean
  onSubmit: (selected: number[]) => void
  onNext: () => void
  onFinish: () => void
}) {
  const [selected, setSelected] = useState<number[]>([])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const multi = isMultiSelect(question)
  const required = question.answers.length
  const revealed = response !== undefined
  const isLast = position === total
  const canSubmit = selected.length === required

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const toggle = (i: number) => {
    if (revealed) return
    setSelected((cur) =>
      multi ? (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]) : [i],
    )
  }
  const act = () => (revealed ? onNext() : canSubmit && onSubmit(selected))

  const handlers = useRef({ toggle, act })
  useEffect(() => {
    handlers.current = { toggle, act }
  })
  useEffect(() => {
    if (paused) return
    const onKey = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented ||
        e.repeat ||
        isTypingTarget(e.target)
      ) {
        return
      }
      if (e.key === 'Enter') {
        // Buttons and links handle Enter themselves.
        if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return
        e.preventDefault()
        handlers.current.act()
      } else if (/^[1-6]$/.test(e.key)) {
        const i = Number(e.key) - 1
        if (i < question.options.length) {
          e.preventDefault()
          handlers.current.toggle(i)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paused, question.options.length])

  const outcomes = response?.result.outcomes

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 text-sm text-text-muted">
          <span>
            Question {position} of {total}
          </span>
          <Button variant="ghost" className="-mr-2 min-h-11" onClick={onFinish}>
            Finish early
          </Button>
        </div>
        <ProgressBar value={answered} max={total} label="Quiz progress" />
      </div>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">Objective {question.objective}</Badge>
          {multi && <Badge tone="warning">Choose {required}</Badge>}
        </div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold outline-none [overflow-wrap:anywhere]"
        >
          {question.stem}
        </h2>

        <fieldset className="flex flex-col gap-2" disabled={revealed}>
          <legend className="sr-only">
            {multi ? `Choose ${required} answers` : 'Choose one answer'}
          </legend>
          {question.options.map((option, i) => {
            const outcome = outcomes?.[i]
            const checked = selected.includes(i)
            const info = outcome ? OUTCOME[outcome] : undefined
            return (
              <div
                key={i}
                className={`rounded-md border p-3 ${
                  outcome
                    ? rowBorder[outcome]
                    : checked
                      ? 'border-accent bg-surface-raised'
                      : 'border-border'
                }`}
              >
                <label className="flex cursor-pointer items-start gap-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-accent">
                  <input
                    type={multi ? 'checkbox' : 'radio'}
                    name="option"
                    checked={checked}
                    onChange={() => toggle(i)}
                    className="mt-1 size-5 shrink-0 accent-accent"
                  />
                  <span className="flex-1 text-sm [overflow-wrap:anywhere]">
                    <span className="mr-2 inline-block min-w-5 rounded-md border border-border px-1 text-center text-xs text-text-muted">
                      {i + 1}
                    </span>
                    {option}
                  </span>
                </label>
                {info && info.label && (
                  <div className="mt-1 ml-8">
                    <Badge tone={info.tone}>{info.label}</Badge>
                  </div>
                )}
                {revealed && (
                  <p className="mt-2 ml-8 text-sm text-text-muted [overflow-wrap:anywhere]">
                    {question.explanations[i]}
                  </p>
                )}
              </div>
            )
          })}
        </fieldset>

        {response && (
          <p
            role="status"
            className={`text-base font-semibold ${response.result.correct ? 'text-success' : 'text-danger'}`}
          >
            {response.result.correct ? 'Correct' : 'Incorrect'}
          </p>
        )}
      </Card>

      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-[5] -mx-4 flex flex-col gap-1 border-t border-border bg-background px-4 py-3 md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
        {!revealed && multi && (
          <p className="text-xs text-text-muted">
            {selected.length} of {required} selected
          </p>
        )}
        <Button
          className="w-full sm:w-auto sm:self-start"
          disabled={!revealed && !canSubmit}
          onClick={act}
        >
          {revealed ? (isLast ? 'See summary' : 'Next question') : 'Submit answer'}
        </Button>
        <p className="hidden text-xs text-text-muted md:block">
          Keys: 1 to {Math.min(question.options.length, MAX_KEY_OPTIONS)} choose an option, Enter{' '}
          {revealed ? 'continues' : 'submits'}.
        </p>
      </div>
    </div>
  )
}
