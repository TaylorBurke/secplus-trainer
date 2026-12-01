import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CardChangedError,
  CardReviewInProgressError,
  CARD_GRADES,
  sameCardState,
  formatInterval,
  previewReview,
  rateCard,
  type CardCounts,
  type CardGrade,
  type QueueItem,
  type StoredCardState,
} from '../../lib/cards'
import type { ProgressStore } from '../../store'
import { requestSync } from '../../sync'

const nowMs = () => Date.now()
import { Badge, Button, Card, EmptyState, ProgressBar } from '../ui'
import { FlagButton } from '../flag/FlagButton'
import { emptyState, nextLine } from './messages'
import { useReviewShortcuts } from './useReviewShortcuts'
import { useCoarsePointer, useSwipeGrade } from './useSwipeGrade'

const GRADE_LABEL: Record<CardGrade, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
}

const GRADE_STYLE: Record<CardGrade, string> = {
  again: 'border-danger!',
  hard: 'border-warning!',
  good: 'border-accent!',
  easy: 'border-success!',
}

type Tally = Record<CardGrade, number>
const emptyTally = (): Tally => ({ again: 0, hard: 0, good: 0, easy: 0 })

interface LastGrade {
  index: number
  cardId: string
  grade: CardGrade
  previous?: StoredCardState
  /** The state this session wrote, to tell whether it is still the stored one. */
  next: StoredCardState
}

export interface SessionSummary {
  counts: CardCounts
  /** Cards never reviewed (the daily new-card limit may hide them). */
  unseen: number
  /** Epoch ms of the next card that becomes due, if any. */
  nextDue?: number
}

export interface ReviewSessionProps {
  store: ProgressStore
  /** The queue for this session, fixed when it started. */
  items: readonly QueueItem[]
  /**
   * What is left at time `at` (epoch ms), from the store's current state:
   * called each render, so the summary reflects the moment it is shown.
   */
  summarize: (at: number) => SessionSummary
  onExit: () => void
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function ReviewSession({ store, items, summarize, onExit }: ReviewSessionProps) {
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [shownAt, setShownAt] = useState(nowMs)
  const [tally, setTally] = useState(emptyTally)
  const [skipped, setSkipped] = useState(0)
  const [last, setLast] = useState<LastGrade>()
  const [notice, setNotice] = useState<string>()
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  const summary = summarize(shownAt)
  const item = items[index] as QueueItem | undefined
  const done = index >= items.length

  // Session over: sync the reviews (debounced; does nothing without a passphrase).
  useEffect(() => {
    if (done && items.length > 0) requestSync()
  }, [done, items.length])
  const previews = useMemo(
    () => (item && revealed ? previewReview(item.state, shownAt) : undefined),
    [item, revealed, shownAt],
  )

  const show = (i: number, open: boolean) => {
    setIndex(i)
    setRevealed(open)
    setShownAt(nowMs())
  }

  const grade = async (g: CardGrade) => {
    if (!item || !revealed || busy.current) return
    busy.current = true
    setPending(true)
    setError(undefined)
    setNotice(undefined)
    try {
      // Graded at the time of the click, not when the card was shown.
      const { previous, next } = await rateCard(store, item.card.id, g, {
        now: nowMs(),
        expected: item.state,
      })
      setTally((t) => ({ ...t, [g]: t[g] + 1 }))
      setLast({ index, cardId: item.card.id, grade: g, previous, next })
      show(index + 1, false)
    } catch (e) {
      if (e instanceof CardReviewInProgressError) {
        // A double tap: the first grade is still being saved.
      } else if (e instanceof CardChangedError) {
        setNotice('That card was already graded somewhere else, so it was skipped.')
        setSkipped((n) => n + 1)
        setLast(undefined)
        show(index + 1, false)
      } else {
        setError(`Could not save that grade: ${errorMessage(e)} Try again.`)
      }
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const undo = async () => {
    if (!last || busy.current) return
    busy.current = true
    setPending(true)
    setError(undefined)
    setNotice(undefined)
    try {
      // Only restore if the card is still as this session left it. (Read then
      // write: the store has no conditional save, so a write landing between
      // the two is not caught.)
      const stored = await store.get('cardProgress', last.cardId)
      if (!sameCardState(stored?.fsrs, last.next)) {
        setNotice('That card changed somewhere else, so undo was skipped.')
        setLast(undefined)
        return
      }
      await store.saveCardProgress(last.cardId, last.previous ?? null)
      setTally((t) => ({ ...t, [last.grade]: t[last.grade] - 1 }))
      setLast(undefined)
      show(last.index, true)
    } catch (e) {
      setError(`Could not undo: ${errorMessage(e)}`)
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const coarse = useCoarsePointer()
  const swipe = useSwipeGrade(revealed && !done && !pending, (g) => void grade(g))

  useReviewShortcuts(revealed, {
    onReveal: () => {
      if (!done) setRevealed(true)
    },
    canReveal: !done && items.length > 0,
    onGrade: (i) => void grade(CARD_GRADES[i]),
    onUndo: () => void undo(),
    canUndo: last !== undefined && !pending,
  })

  const undoButton = last && (
    <Button variant="ghost" onClick={() => void undo()} disabled={pending} aria-keyshortcuts="u">
      Undo last grade{' '}
      <span aria-hidden="true" className="ml-2 text-xs opacity-75">
        U
      </span>
    </Button>
  )
  const messages = (
    <>
      {error && (
        <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md border border-warning px-3 py-2 text-sm">
          {notice}
        </p>
      )}
    </>
  )

  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <EmptyState
          {...emptyState(
            summary.unseen,
            summary.nextDue,
            shownAt,
            'Nothing to review',
            'There are no cards to review for this selection.',
          )}
          action={<Button onClick={onExit}>Back to decks</Button>}
        />
      </div>
    )
  }

  if (done) {
    const reviewed = items.length - skipped
    return (
      <div className="flex flex-col gap-4">
        {messages}
        <Card className="flex flex-col gap-4">
          <h2 className="text-xl font-bold">Session complete</h2>
          <p className="text-text-muted">
            You reviewed {reviewed} {reviewed === 1 ? 'card' : 'cards'}.
          </p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Grades given">
            {CARD_GRADES.map((g) => (
              <li
                key={g}
                className={`flex flex-col items-center rounded-md border px-2 py-2 ${GRADE_STYLE[g]}`}
              >
                <span className="text-xl font-bold">{tally[g]}</span>
                <span className="text-xs text-text-muted">{GRADE_LABEL[g]}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-text-muted">
            {summary.counts.due} due now, {summary.counts.newAvailable} new available.{' '}
            {nextLine(summary.nextDue, shownAt)}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button onClick={onExit}>Back to decks</Button>
            {undoButton}
          </div>
        </Card>
      </div>
    )
  }

  const card = item!.card
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 text-sm text-text-muted">
          <span>
            Card {index + 1} of {items.length}
          </span>
          <Badge tone={item!.state ? 'neutral' : 'accent'}>{item!.state ? 'Review' : 'New'}</Badge>
        </div>
        <ProgressBar value={index} max={items.length} label="Session progress" />
      </div>

      {messages}

      <Card
        className="relative flex min-h-56 flex-col justify-center gap-4 p-6"
        onClick={() => setRevealed(true)}
        data-testid="flashcard"
        style={swipe.style}
        {...swipe.handlers}
      >
        {swipe.state.direction && (
          <span
            aria-hidden="true"
            data-testid="swipe-hint"
            style={{ opacity: swipe.state.progress }}
            className={`pointer-events-none absolute top-3 rounded-md border-2 px-2 py-1 text-sm font-bold ${
              swipe.state.direction === 'left'
                ? `left-3 ${GRADE_STYLE.again}`
                : `right-3 ${GRADE_STYLE.good}`
            }`}
          >
            {swipe.state.direction === 'left' ? GRADE_LABEL.again : GRADE_LABEL.good}
          </span>
        )}
        <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
          {card.topics?.[0] ?? 'Card'} &middot; Objective {card.objective}
        </p>
        <p className="text-xl font-semibold break-words">{card.front}</p>
        {revealed && (
          <div className="border-t border-border pt-4">
            <p className="text-base break-words whitespace-pre-line">{card.back}</p>
          </div>
        )}
      </Card>

      {!revealed ? (
        <Button className="min-h-14" onClick={() => setRevealed(true)}>
          Show answer <span className="ml-2 text-xs opacity-75">Space</span>
        </Button>
      ) : (
        <div
          role="group"
          aria-label="Grade this card"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {CARD_GRADES.map((g, i) => (
            <Button
              key={g}
              variant="secondary"
              disabled={pending}
              onClick={() => void grade(g)}
              className={`min-h-16 flex-col gap-0.5 border-2 ${GRADE_STYLE[g]}`}
              aria-keyshortcuts={String(i + 1)}
            >
              <span>{GRADE_LABEL[g]}</span>
              <span className="text-xs font-normal text-text-muted">
                {previews ? formatInterval(previews[g].due - shownAt) : ''}
              </span>
              <span className="hidden text-xs font-normal text-text-muted sm:inline">
                Key {i + 1}
              </span>
            </Button>
          ))}
        </div>
      )}

      {revealed && coarse && (
        <p className="text-center text-xs text-text-muted">
          Swipe the card left for Again or right for Good, or use the buttons.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {undoButton ?? <span />}
        {revealed && <FlagButton itemId={card.id} />}
        <Button variant="ghost" onClick={onExit}>
          End session
        </Button>
      </div>
    </div>
  )
}
