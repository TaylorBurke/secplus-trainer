import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '../components/ui'
import { DEFAULT_NEW_CARD_LIMIT } from '../lib/cards'
import { isValidDateKey } from '../lib/localDate'
import {
  MAX_DAILY_GOAL,
  MAX_NEW_CARD_LIMIT,
  useProgressStore,
  useSettings,
  type Settings,
} from '../store'
import { Field, Section } from './fields'

type Key = 'limit' | 'date' | 'questions' | 'cards' | 'pbqs'
type Errors = Partial<Record<Key, string>>
type Values = Record<Key, string>

const COUNT_ERROR = 'Enter a whole number, 0 or more.'

/** '' means unset (undefined); otherwise a whole number in range, or an error. */
function parseCount(raw: string, max: number): number | undefined | Error {
  const t = raw.trim()
  if (t === '') return undefined
  if (!/^\d+$/.test(t)) return new Error(COUNT_ERROR)
  const n = Number(t)
  return n > max ? new Error(`Enter ${max} or less.`) : n
}

const seed = (s: Settings | undefined): Values => ({
  limit: String(s?.newCardLimit ?? ''),
  date: s?.examDate ?? '',
  questions: String(s?.dailyGoals?.questions ?? ''),
  cards: String(s?.dailyGoals?.cards ?? ''),
  pbqs: String(s?.dailyGoals?.pbqs ?? ''),
})

/** Canonical form of the values, as save() reads them ('007' and '7' are the same). */
const canon = (v: Values): Values => {
  const out = { ...v }
  for (const k of Object.keys(out) as Key[]) {
    const t = out[k].trim()
    out[k] = k !== 'date' && /^\d+$/.test(t) ? String(Number(t)) : t
  }
  return out
}
const sameValues = (a: Values, b: Values) => {
  const x = canon(a)
  const y = canon(b)
  return (Object.keys(x) as Key[]).every((k) => x[k] === y[k])
}

function StudyForm({ settings }: { settings: Settings | undefined }) {
  const { store } = useProgressStore()
  const [values, setValues] = useState<Values>(() => seed(settings))
  const [badInput, setBadInput] = useState<Partial<Record<Key, boolean>>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [saved, setSaved] = useState(false)
  const [failed, setFailed] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [stale, setStale] = useState(false)
  const version = settings?.updatedAt
  const [seenVersion, setSeenVersion] = useState(version)
  // What our latest save wrote; its arrival from the store is not a conflict.
  const [lastSaved, setLastSaved] = useState<Values>()
  const valuesRef = useRef(values)
  useEffect(() => {
    valuesRef.current = values
  })

  // Stored settings changed (import, reset, sync pull, another tab): follow them
  // if the form is untouched; otherwise block saving until the user reloads, so
  // stale values are never written back. A change that matches what the form
  // holds is our own save arriving, not a conflict.
  if (seenVersion !== version) {
    setSeenVersion(version)
    const stored = seed(settings)
    if (!dirty || sameValues(stored, values)) {
      setValues(stored)
      setBadInput({})
      setErrors({})
      setDirty(false)
    } else if (!(lastSaved && sameValues(stored, lastSaved))) {
      // Not our own save arriving (that one keeps edits typed while it ran).
      setStale(true)
    }
  }

  function set(key: Key, input: HTMLInputElement) {
    setSaved(false)
    setDirty(true)
    setValues((v) => ({ ...v, [key]: input.value }))
    setBadInput((b) => ({ ...b, [key]: input.validity?.badInput === true }))
  }

  function reload() {
    setValues(seed(settings))
    setBadInput({})
    setErrors({})
    setDirty(false)
    setStale(false)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setFailed(false)
    if (stale) return
    const next: Errors = {}
    const fields = {
      limit: parseCount(values.limit, MAX_NEW_CARD_LIMIT),
      questions: parseCount(values.questions, MAX_DAILY_GOAL),
      cards: parseCount(values.cards, MAX_DAILY_GOAL),
      pbqs: parseCount(values.pbqs, MAX_DAILY_GOAL),
    }
    for (const [k, v] of Object.entries(fields)) {
      if (v instanceof Error) next[k as Key] = v.message
      // Text a number input can't read comes through as empty; don't clear the saved value.
      else if (badInput[k as Key]) next[k as Key] = COUNT_ERROR
    }
    if (badInput.date || (values.date !== '' && !isValidDateKey(values.date))) {
      next.date = 'Enter a valid date.'
    }
    setErrors(next)
    if (Object.keys(next).length > 0 || !store) return

    const num = (v: number | undefined | Error) => (v instanceof Error ? undefined : v)
    const goals = {
      questions: num(fields.questions),
      cards: num(fields.cards),
      pbqs: num(fields.pbqs),
    }
    const anyGoal = Object.values(goals).some((g) => g !== undefined)
    const snapshot = values
    setLastSaved(snapshot)
    try {
      await store.updateSettings({
        newCardLimit: num(fields.limit),
        examDate: values.date === '' ? undefined : values.date,
        dailyGoals: anyGoal ? goals : undefined,
      })
      // Edits typed while saving stay unsaved.
      if (valuesRef.current === snapshot) {
        setDirty(false)
        setSaved(true)
      }
    } catch {
      setFailed(true)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {stale && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-warning">
          <span>
            These settings changed elsewhere (a sync or import). Load the latest values to continue.
          </span>
          <Button variant="secondary" onClick={reload}>
            Load latest values
          </Button>
        </div>
      )}
      <Field
        id="new-card-limit"
        label="New cards per day"
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_NEW_CARD_LIMIT}
        placeholder={String(DEFAULT_NEW_CARD_LIMIT)}
        value={values.limit}
        onChange={(e) => set('limit', e.target)}
        error={errors.limit}
        hint={`Leave empty for the default (${DEFAULT_NEW_CARD_LIMIT}).`}
      />
      <Field
        id="exam-date"
        label="Exam date (optional)"
        type="date"
        value={values.date}
        onChange={(e) => set('date', e.target)}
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
            value={values.questions}
            onChange={(e) => set('questions', e.target)}
            error={errors.questions}
          />
          <Field
            id="goal-cards"
            label="Cards per day"
            type="number"
            inputMode="numeric"
            min={0}
            value={values.cards}
            onChange={(e) => set('cards', e.target)}
            error={errors.cards}
          />
          <Field
            id="goal-pbqs"
            label="PBQs per day"
            type="number"
            inputMode="numeric"
            min={0}
            value={values.pbqs}
            onChange={(e) => set('pbqs', e.target)}
            error={errors.pbqs}
          />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!store || stale}>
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
