import { useState, type FormEvent } from 'react'
import { Button } from '../components/ui'
import {
  MAX_DAILY_GOAL,
  MAX_NEW_CARD_LIMIT,
  useProgressStore,
  useSettings,
  type Settings,
} from '../store'
import { Field, Section } from './fields'

const DEFAULT_NEW_CARD_LIMIT = 20

type Errors = Partial<Record<'limit' | 'date' | 'questions' | 'cards' | 'pbqs', string>>

/** '' means unset (undefined); otherwise a whole number in range, or an error. */
function parseCount(raw: string, max: number): number | undefined | Error {
  const t = raw.trim()
  if (t === '') return undefined
  if (!/^\d+$/.test(t)) return new Error('Enter a whole number, 0 or more.')
  const n = Number(t)
  return n > max ? new Error(`Enter ${max} or less.`) : n
}

function StudyForm({ settings }: { settings: Settings | undefined }) {
  const { store } = useProgressStore()
  const [limit, setLimit] = useState(String(settings?.newCardLimit ?? ''))
  const [date, setDate] = useState(settings?.examDate ?? '')
  const [questions, setQuestions] = useState(String(settings?.dailyGoals?.questions ?? ''))
  const [cards, setCards] = useState(String(settings?.dailyGoals?.cards ?? ''))
  const [pbqs, setPbqs] = useState(String(settings?.dailyGoals?.pbqs ?? ''))
  const [errors, setErrors] = useState<Errors>({})
  const [saved, setSaved] = useState(false)
  const [failed, setFailed] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setFailed(false)
    const next: Errors = {}
    const fields = {
      limit: parseCount(limit, MAX_NEW_CARD_LIMIT),
      questions: parseCount(questions, MAX_DAILY_GOAL),
      cards: parseCount(cards, MAX_DAILY_GOAL),
      pbqs: parseCount(pbqs, MAX_DAILY_GOAL),
    }
    for (const [k, v] of Object.entries(fields)) {
      if (v instanceof Error) next[k as keyof Errors] = v.message
    }
    if (date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = 'Enter a valid date.'
    setErrors(next)
    if (Object.keys(next).length > 0 || !store) return

    const num = (v: number | undefined | Error) => (v instanceof Error ? undefined : v)
    const goals = {
      questions: num(fields.questions),
      cards: num(fields.cards),
      pbqs: num(fields.pbqs),
    }
    const anyGoal = Object.values(goals).some((g) => g !== undefined)
    try {
      await store.updateSettings({
        newCardLimit: num(fields.limit),
        examDate: date === '' ? undefined : date,
        dailyGoals: anyGoal ? goals : undefined,
      })
      setSaved(true)
    } catch {
      setFailed(true)
    }
  }

  const touch =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setSaved(false)
      set(v)
    }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field
        id="new-card-limit"
        label="New cards per day"
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_NEW_CARD_LIMIT}
        placeholder={String(DEFAULT_NEW_CARD_LIMIT)}
        value={limit}
        onChange={(e) => touch(setLimit)(e.target.value)}
        error={errors.limit}
        hint={`Leave empty for the default (${DEFAULT_NEW_CARD_LIMIT}).`}
      />
      <Field
        id="exam-date"
        label="Exam date (optional)"
        type="date"
        value={date}
        onChange={(e) => touch(setDate)(e.target.value)}
        error={errors.date}
      />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Daily goals (optional)</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field
            id="goal-questions"
            label="Questions per day"
            type="number"
            inputMode="numeric"
            min={0}
            value={questions}
            onChange={(e) => touch(setQuestions)(e.target.value)}
            error={errors.questions}
          />
          <Field
            id="goal-cards"
            label="Cards per day"
            type="number"
            inputMode="numeric"
            min={0}
            value={cards}
            onChange={(e) => touch(setCards)(e.target.value)}
            error={errors.cards}
          />
          <Field
            id="goal-pbqs"
            label="PBQs per day"
            type="number"
            inputMode="numeric"
            min={0}
            value={pbqs}
            onChange={(e) => touch(setPbqs)(e.target.value)}
            error={errors.pbqs}
          />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!store}>
          Save study settings
        </Button>
        <p role="status" className="text-sm text-success">
          {saved ? 'Saved.' : ''}
        </p>
        {failed && (
          <p role="alert" className="text-sm text-danger">
            Could not save. Try again.
          </p>
        )}
      </div>
    </form>
  )
}

export function StudySection() {
  const { data, loading, error } = useSettings()
  return (
    <Section id="settings-study" title="Study">
      {error ? (
        <p role="alert" className="text-sm text-danger">
          Could not load settings: {error.message}
        </p>
      ) : loading ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <StudyForm settings={data} />
      )}
    </Section>
  )
}
