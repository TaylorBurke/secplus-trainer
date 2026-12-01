import { useMemo, useState } from 'react'
import type { Question } from '../lib/content/schema'
import { domainOf, SESSION_LENGTHS, type QuizFilter } from '../lib/quiz'
import { Button, Card } from '../components/ui'
import type { DomainInfo } from './types'

type Mode = 'all' | 'domain' | 'objective' | 'weak' | 'unseen'

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'all', label: 'Mixed', hint: 'Every domain, weighted like the exam.' },
  { id: 'domain', label: 'By domain', hint: 'Focus on one exam domain.' },
  { id: 'objective', label: 'By objective', hint: 'Drill a single objective.' },
  { id: 'weak', label: 'Weak areas', hint: 'Questions you have missed lately.' },
  { id: 'unseen', label: 'Unseen', hint: 'Questions you have not answered yet.' },
]

const selectClass =
  'min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 text-sm font-normal text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function Choice({
  name,
  checked,
  onChange,
  children,
  hint,
}: {
  name: string
  checked: boolean
  onChange: () => void
  children: string
  hint?: string
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-md border px-3 py-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${
        checked ? 'border-accent bg-surface-raised' : 'border-border hover:border-text-muted'
      }`}
    >
      <span className="flex items-center gap-3 text-sm font-medium">
        <input
          type="radio"
          name={name}
          checked={checked}
          onChange={onChange}
          className="size-4 shrink-0 accent-accent"
        />
        {children}
      </span>
      {hint && <span className="mt-1 ml-7 text-xs text-text-muted">{hint}</span>}
    </label>
  )
}

export function Setup({
  questions,
  domains,
  ready,
  storeError,
  onStart,
  initial,
}: {
  questions: readonly Question[]
  domains: readonly DomainInfo[]
  ready: boolean
  storeError?: string
  onStart: (filter: QuizFilter, length: number) => void
  /** Pre-selected choices, e.g. from a link. */
  initial?: { filter: QuizFilter; length: number }
}) {
  const initialMode = initial?.filter.kind
  const [mode, setMode] = useState<Mode>(
    initialMode && initialMode !== 'questions' ? initialMode : 'all',
  )
  const [length, setLength] = useState<number>(initial?.length ?? SESSION_LENGTHS[0])

  const withQuestions = useMemo(() => new Set(questions.map((q) => q.objective)), [questions])
  const domainOptions = domains.filter((d) => d.objectives.some((o) => withQuestions.has(o.id)))
  const objectiveOptions = domainOptions.flatMap((d) =>
    d.objectives.filter((o) => withQuestions.has(o.id)),
  )
  // Keep the picks valid when the lists change: fall back to the first option.
  const [domainPick, setDomain] = useState(
    initial?.filter.kind === 'domain' ? initial.filter.domain : '',
  )
  const [objectivePick, setObjective] = useState(
    initial?.filter.kind === 'objective' ? initial.filter.objective : '',
  )
  const domain = domainOptions.some((d) => d.id === domainPick)
    ? domainPick
    : (domainOptions[0]?.id ?? '')
  const objective = objectiveOptions.some((o) => o.id === objectivePick)
    ? objectivePick
    : (objectiveOptions[0]?.id ?? '')

  const filter: QuizFilter | null =
    mode === 'domain'
      ? domain
        ? { kind: 'domain', domain }
        : null
      : mode === 'objective'
        ? objective
          ? { kind: 'objective', objective }
          : null
        : { kind: mode }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">What to practise</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {MODES.map((m) => (
              <Choice
                key={m.id}
                name="mode"
                checked={mode === m.id}
                onChange={() => setMode(m.id)}
                hint={m.hint}
              >
                {m.label}
              </Choice>
            ))}
          </div>
        </fieldset>

        {mode === 'domain' && (
          <label className="flex flex-col gap-2 text-sm font-semibold">
            Domain
            <select
              className={selectClass}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            >
              {domainOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id}. {d.title}
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === 'objective' && (
          <label className="flex flex-col gap-2 text-sm font-semibold">
            Objective
            <select
              className={selectClass}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
            >
              {domainOptions.map((d) => (
                <optgroup key={d.id} label={`Domain ${d.id}: ${d.title}`}>
                  {d.objectives
                    .filter((o) => withQuestions.has(o.id) && domainOf(o.id) === d.id)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.id} {o.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">Number of questions</legend>
          <div className="grid grid-cols-3 gap-2">
            {SESSION_LENGTHS.map((n) => (
              <Choice key={n} name="length" checked={length === n} onChange={() => setLength(n)}>
                {String(n)}
              </Choice>
            ))}
          </div>
        </fieldset>
      </Card>

      {storeError && (
        <p role="alert" className="text-sm text-warning">
          Progress can&apos;t be saved right now ({storeError}). You can still take the quiz, but
          answers won&apos;t be recorded.
        </p>
      )}
      <Button
        className="w-full sm:w-auto sm:self-start"
        disabled={!ready || filter === null}
        onClick={() => filter && onStart(filter, length)}
      >
        Start quiz
      </Button>
    </div>
  )
}
