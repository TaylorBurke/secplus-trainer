/**
 * Log / output analysis renderer (#17): exhibits in a monospace, line-numbered
 * viewer that scrolls inside its own box, then the questions (single, multi,
 * dropdown, and select-the-lines). After submit it marks each choice and line
 * right or wrong from the score and the solution.
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { own, type AnalysisQuestion, type Exhibit } from '../lib/content/schema'
import type { PbqScore } from '../lib/pbq'
import type { PbqRendererProps } from './types'

const asArray = (v: number | number[] | undefined): number[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v]

const glyph: Record<string, string> = { correct: ' ✓', incorrect: ' ✗', missed: ' !', '': '' }

const byNumber = (a: number, b: number) => a - b

function ExhibitViewer({
  exhibit,
  selectable,
  selected,
  correct,
  onToggle,
  graded,
  label,
}: {
  exhibit: Exhibit
  selectable?: boolean
  selected?: ReadonlySet<number>
  /** Lines in the solution; used to mark lines once graded. */
  correct?: ReadonlySet<number>
  onToggle?: (line: number) => void
  graded?: boolean
  label: string
}) {
  const width = String(exhibit.lines.length).length
  return (
    <div
      role="group"
      aria-label={label}
      tabIndex={selectable ? undefined : 0}
      className="max-h-80 overflow-auto rounded-md border border-border bg-background font-mono text-sm"
    >
      <div className="min-w-max py-1">
        {exhibit.lines.map((text, i) => {
          const n = i + 1
          const isSel = selected?.has(n) ?? false
          const isRight = correct?.has(n) ?? false
          let tone = ''
          let mark = ''
          if (graded && selectable) {
            if (isSel && isRight) {
              tone = 'bg-success/20'
              mark = 'correct'
            } else if (isSel) {
              tone = 'bg-danger/20'
              mark = 'incorrect'
            } else if (isRight) {
              tone = 'bg-warning/20'
              mark = 'missed'
            }
          } else if (isSel) {
            tone = 'bg-accent/20'
          }
          const row = (
            <>
              <span
                aria-hidden="true"
                className="sticky left-0 shrink-0 select-none bg-surface px-2 text-right text-text-muted"
                style={{ minWidth: `${width + 4}ch` }}
              >
                {tone && <span className={`absolute inset-0 ${tone}`} />}
                <span className="relative">
                  {n}
                  {glyph[mark]}
                </span>
              </span>
              <span className="whitespace-pre px-2">{text || ' '}</span>
            </>
          )
          if (!selectable) {
            return (
              <div key={n} className="flex">
                {row}
              </div>
            )
          }
          return (
            <button
              key={n}
              type="button"
              aria-pressed={isSel}
              aria-label={`Line ${n}${mark ? `, ${mark}` : ''}: ${text}`}
              disabled={graded}
              onClick={() => onToggle?.(n)}
              className={`flex w-full cursor-pointer border-l-4 text-left max-md:min-h-11 max-md:items-center hover:bg-surface-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default ${tone} ${
                isSel ? 'border-accent' : 'border-transparent'
              }`}
            >
              {row}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Exhibits({ exhibits }: { exhibits: Exhibit[] }) {
  const base = useId()
  const [active, setActive] = useState(0)
  const current = exhibits[Math.min(active, exhibits.length - 1)]
  const tabs = exhibits.length > 1
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const currentIndex = exhibits.indexOf(current)
  // Roving tabindex: arrows, Home and End move and select; only the selected tab is in the tab order.
  const onTabKey = (e: KeyboardEvent) => {
    const last = exhibits.length - 1
    const to =
      e.key === 'ArrowRight'
        ? (currentIndex + 1) % exhibits.length
        : e.key === 'ArrowLeft'
          ? (currentIndex - 1 + exhibits.length) % exhibits.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null
    if (to === null) return
    e.preventDefault()
    setActive(to)
    tabRefs.current[to]?.focus()
  }
  return (
    <section aria-label="Exhibits" className="flex flex-col gap-2">
      {tabs && (
        <div role="tablist" aria-label="Exhibits" className="flex flex-wrap gap-1">
          {exhibits.map((e, i) => (
            <button
              key={e.id}
              type="button"
              role="tab"
              id={`${base}-tab-${e.id}`}
              ref={(el) => {
                tabRefs.current[i] = el
              }}
              aria-selected={e === current}
              aria-controls={`${base}-panel`}
              tabIndex={e === current ? 0 : -1}
              onKeyDown={onTabKey}
              onClick={() => setActive(i)}
              className={`min-h-11 rounded-md border px-3 py-1 font-mono text-sm ${
                e === current
                  ? 'border-accent bg-surface-raised text-text'
                  : 'border-border text-text-muted hover:bg-surface-raised'
              }`}
            >
              {e.title}
            </button>
          ))}
        </div>
      )}
      <div
        role={tabs ? 'tabpanel' : undefined}
        id={`${base}-panel`}
        aria-labelledby={tabs ? `${base}-tab-${current.id}` : undefined}
        tabIndex={tabs ? 0 : undefined}
      >
        <ExhibitViewer exhibit={current} label={`Exhibit ${current.title}`} />
      </div>
    </section>
  )
}

function QuestionView({
  q,
  index,
  exhibit,
  answer,
  want,
  disabled,
  item,
  onAnswer,
}: {
  q: AnalysisQuestion
  index: number
  exhibit: Exhibit | undefined
  answer: number | number[] | undefined
  want: number[]
  disabled: boolean
  item: PbqScore['items'][number] | undefined
  onAnswer: (v: number | number[] | undefined) => void
}) {
  const name = useId()
  const graded = disabled && item !== undefined
  const got = asArray(answer)
  const wantSet = new Set(want)
  const frame = graded ? (item.correct ? 'border-success' : 'border-danger') : 'border-border'

  let body: ReactNode
  if (q.kind === 'lines') {
    body = exhibit ? (
      <>
        <p className="text-sm text-text-muted">
          Select lines in {exhibit.title}. Selected:{' '}
          {got.length ? [...got].sort(byNumber).join(', ') : 'none'}.
        </p>
        <ExhibitViewer
          exhibit={exhibit}
          selectable
          selected={new Set(got)}
          correct={wantSet}
          graded={graded}
          label={`Select lines in ${exhibit.title}`}
          onToggle={(n) => {
            const next = got.includes(n) ? got.filter((x) => x !== n) : [...got, n]
            onAnswer(next.length ? next.sort(byNumber) : undefined)
          }}
        />
      </>
    ) : (
      <p className="text-sm text-danger">Exhibit not found.</p>
    )
  } else if (q.kind === 'dropdown') {
    const chosen = got[0]
    const wrong = graded && !item.correct
    body = (
      <>
        <select
          aria-label={q.prompt}
          disabled={disabled}
          value={chosen ?? ''}
          onChange={(e) => onAnswer(e.target.value === '' ? undefined : Number(e.target.value))}
          className={`min-h-11 max-w-full self-start rounded-md border bg-surface px-3 py-2 text-base text-text ${
            graded ? (item.correct ? 'border-success' : 'border-danger') : 'border-border'
          }`}
        >
          <option value="">Choose...</option>
          {q.options.map((o, i) => (
            <option key={i} value={i}>
              {o}
            </option>
          ))}
        </select>
        {graded && (
          <p className="text-sm">
            <span className={`font-semibold ${item.correct ? 'text-success' : 'text-danger'}`}>
              {item.correct ? 'Correct' : 'Incorrect'}
            </span>
            {chosen === undefined && ' (no answer)'}
            {wrong && (
              <>
                {'. Correct answer: '}
                {want.map((w) => q.options[w]).join('; ')}
              </>
            )}
          </p>
        )}
      </>
    )
  } else {
    const multi = q.kind === 'multi'
    body = (
      <ul className="flex flex-col gap-1">
        {q.options.map((o, i) => {
          const picked = got.includes(i)
          const right = wantSet.has(i)
          let note = ''
          let tone = 'border-border'
          if (graded) {
            if (picked && right) {
              note = 'Correct'
              tone = 'border-success'
            } else if (picked) {
              note = 'Incorrect'
              tone = 'border-danger'
            } else if (right) {
              note = 'Missed'
              tone = 'border-warning'
            }
          }
          return (
            <li key={i}>
              <label
                className={`flex min-h-11 items-start gap-3 rounded-md border px-3 py-2 ${tone}`}
              >
                <input
                  type={multi ? 'checkbox' : 'radio'}
                  name={name}
                  checked={picked}
                  disabled={disabled}
                  className="mt-0.5 size-5 shrink-0 accent-accent"
                  onChange={() => {
                    if (multi) {
                      const next = picked ? got.filter((x) => x !== i) : [...got, i]
                      onAnswer(next.length ? next.sort(byNumber) : undefined)
                    } else onAnswer(i)
                  }}
                />
                <span className="min-w-0 flex-1 break-words">{o}</span>
                {note && <span className="shrink-0 text-xs font-semibold">{note}</span>}
              </label>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <li className={`flex flex-col gap-2 rounded-md border px-3 py-3 ${frame}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {index + 1}. {q.prompt}
        </p>
        {graded && (
          <span
            className={`text-sm font-semibold ${item.correct ? 'text-success' : 'text-danger'}`}
          >
            {item.correct ? 'Correct' : 'Incorrect'}
          </span>
        )}
      </div>
      {q.kind === 'multi' && <p className="text-sm text-text-muted">Select all that apply.</p>}
      {body}
    </li>
  )
}

export function LogAnalysisRenderer({
  pbq,
  response,
  onChange,
  disabled,
  score,
}: PbqRendererProps<'log-analysis'>) {
  const { exhibits, questions } = pbq.payload
  return (
    <div className="flex flex-col gap-4">
      <Exhibits exhibits={exhibits} />
      <ol aria-label="Questions" className="flex flex-col gap-3">
        {questions.map((q, i) => (
          <QuestionView
            key={q.id}
            q={q}
            index={i}
            exhibit={q.kind === 'lines' ? exhibits.find((e) => e.id === q.exhibit) : undefined}
            answer={own(response.answers, q.id)}
            want={asArray(own(pbq.solution.answers, q.id))}
            disabled={disabled}
            item={score?.items.find((it) => it.id === q.id)}
            onAnswer={(v) => {
              const answers = { ...response.answers }
              if (v === undefined) delete answers[q.id]
              else answers[q.id] = v
              onChange({ answers })
            }}
          />
        ))}
      </ol>
    </div>
  )
}
