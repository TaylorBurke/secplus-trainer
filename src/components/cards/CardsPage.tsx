import { useEffect, useMemo, useState } from 'react'
import {
  buildCardCounts,
  countUnseen,
  dueQueue,
  indexCardStates,
  nextDueTime,
  normaliseNewCardLimit,
  type CardFilter,
  type QueueItem,
} from '../../lib/cards'
import type { Deck } from '../../lib/content'
import { content } from '../../lib/content/loader'
import { useProgressList, useProgressStore, useSettings } from '../../store'
import { requestSync } from '../../sync'
import { Button, Card, EmptyState } from '../ui'
import { emptyState } from './messages'
import { ReviewSession } from './ReviewSession'

export interface CardsPageProps {
  /** Defaults to the bundled content; tests pass their own. */
  decks?: readonly Deck[]
  /** Objective titles by ID, for the picker. */
  objectiveTitles?: ReadonlyMap<string, string>
  /** Preselects this objective (from `?objective=`); ignored if no card has it. */
  initialObjective?: string
}

const bundledTitles = new Map(
  (content.objectives?.domains ?? []).flatMap((d) => d.objectives.map((o) => [o.id, o.title])),
)

const byObjective = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

const nowMs = () => Date.now()

/** How often the picker's counts catch up with the clock. */
const REFRESH_MS = 30_000

interface Active {
  filter: CardFilter
  items: QueueItem[]
}

export function CardsPage({
  decks = content.decks,
  objectiveTitles = bundledTitles,
  initialObjective,
}: CardsPageProps) {
  const { store, error: storeError } = useProgressStore()
  const progress = useProgressList('cardProgress')
  const settings = useSettings()
  const [picked, setObjective] = useState(initialObjective ?? '')
  const [active, setActive] = useState<Active>()
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string>()
  // Reset whenever the picker is shown again so the counts are current.
  const [now, setNow] = useState(nowMs)

  // Keep "due" current while the picker sits open.
  const picking = active === undefined
  useEffect(() => {
    if (!picking) return
    const id = setInterval(() => setNow(nowMs()), REFRESH_MS)
    return () => clearInterval(id)
  }, [picking])

  const states = useMemo(() => indexCardStates(progress.data ?? []), [progress.data])
  const newLimit = normaliseNewCardLimit(settings.data?.newCardLimit)
  const objectives = useMemo(
    () => [...new Set(decks.flatMap((d) => d.cards.map((c) => c.objective)))].sort(byObjective),
    [decks],
  )

  const objective = objectives.includes(picked) ? picked : ''

  const countsFor = (filter: CardFilter) =>
    buildCardCounts({ decks, states, now, newLimit, ...filter })
  const base: CardFilter = objective ? { objective } : {}

  const start = async (filter: CardFilter) => {
    if (!store || starting) return
    setStarting(true)
    setStartError(undefined)
    try {
      const queue = await dueQueue(store, decks, { ...filter, now: nowMs() })
      setActive({ filter, items: queue.items })
    } catch (e) {
      setStartError(`Could not load the cards: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setStarting(false)
    }
  }

  const exit = () => {
    // Leaving a session, finished or not: sync the reviews made (debounced).
    requestSync()
    setActive(undefined)
    setNow(nowMs())
  }

  const error = storeError ?? progress.error ?? settings.error
  if (error) {
    return (
      <p role="alert" className="rounded-md border border-danger px-3 py-2 text-danger">
        {error.message}
      </p>
    )
  }
  if (!store || progress.loading || settings.loading) {
    return <p className="text-text-muted">Loading your cards...</p>
  }

  if (active) {
    return (
      <ReviewSession
        key={JSON.stringify(active.filter) + active.items.length}
        store={store}
        items={active.items}
        summarize={(at) => ({
          counts: buildCardCounts({ decks, states, now: at, newLimit, ...active.filter }),
          unseen: countUnseen(decks, states, active.filter),
          nextDue: nextDueTime(decks, states, at, active.filter),
        })}
        onExit={exit}
      />
    )
  }

  const all = countsFor(base)
  const nothing = all.due + all.newAvailable === 0
  const next = nextDueTime(decks, states, now, base)
  const rows: { key: string; title: string; filter: CardFilter }[] = [
    { key: 'all', title: 'All due', filter: base },
    ...decks.map((d) => ({ key: d.deck, title: d.title, filter: { ...base, deck: d.deck } })),
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label htmlFor="cards-objective" className="text-sm font-medium">
          Objective
        </label>
        <select
          id="cards-objective"
          value={objective}
          onChange={(e) => {
            setObjective(e.target.value)
            setNow(nowMs())
          }}
          className="min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 text-text"
        >
          <option value="">All objectives</option>
          {objectives.map((id) => (
            <option key={id} value={id}>
              {id}
              {objectiveTitles.get(id) ? ` ${objectiveTitles.get(id)}` : ''}
            </option>
          ))}
        </select>
      </div>

      {startError && (
        <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
          {startError}
        </p>
      )}

      {nothing && (
        <EmptyState
          {...emptyState(
            countUnseen(decks, states, base),
            next,
            now,
            'Nothing due right now',
            'There are no cards to review for this selection.',
          )}
        />
      )}

      <ul className="flex flex-col gap-2" aria-label="Decks">
        {rows.map((r) => {
          const c = countsFor(r.filter)
          const total = c.due + c.newAvailable
          return (
            <li key={r.key}>
              <Card className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold break-words">{r.title}</h2>
                  <p className="text-sm text-text-muted">
                    <span data-testid={`${r.key}-due`}>{c.due} due</span>
                    {' · '}
                    <span data-testid={`${r.key}-new`}>{c.newAvailable} new</span>
                  </p>
                </div>
                <Button
                  disabled={total === 0 || starting}
                  onClick={() => void start(r.filter)}
                  aria-label={`Study ${r.title}`}
                >
                  Study
                </Button>
              </Card>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
