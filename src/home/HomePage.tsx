import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildCardCounts, indexCardStates, normaliseNewCardLimit } from '../lib/cards'
import type { Deck } from '../lib/content'
import { content } from '../lib/content/loader'
import {
  computeStreak,
  daysUntil,
  questionPool,
  questionTarget,
  weakestObjectives,
} from '../lib/dashboard'
import { localDateKey } from '../lib/localDate'
import type { Confidence } from '../lib/readiness'
import { rankWeak } from '../lib/quiz'
import { quizLink } from '../quiz/prefill'
import { activityTotals, useProgressList, usePbqStats, useReadiness, useSettings } from '../store'
import { Badge, Card, EmptyState, ProgressBar } from '../components/ui'
import { TodayRead } from '../reads/TodayRead'

export interface HomePageProps {
  /** Defaults to the bundled content; tests pass their own. */
  questions?: typeof content.questions
  pbqs?: typeof content.pbqs
  reads?: typeof content.reads
  decks?: readonly Deck[]
  domains?: NonNullable<typeof content.objectives>['domains']
  /** Epoch ms; defaults to the current time. */
  now?: number
}

const linkButton =
  'inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
const primaryLink = `${linkButton} bg-accent text-accent-contrast hover:opacity-90`
const secondaryLink = `${linkButton} border border-border bg-surface-raised text-text hover:border-text-muted`

const DISMISS_KEY = 'secplus.examDatePromptDismissed'
const readDismissed = () => {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}

const CONFIDENCE: Record<Confidence, { label: string; tone: 'warning' | 'neutral' | 'success' }> = {
  low: { label: 'Low confidence', tone: 'warning' },
  medium: { label: 'Medium confidence', tone: 'neutral' },
  high: { label: 'High confidence', tone: 'success' },
}

const pct = (v: number) => Math.round(v * 100)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function Stat({ label, done, goal }: { label: string; done: number; goal?: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-sm">
        <span>{label}</span>
        <span className="text-text-muted tabular-nums">
          {goal === undefined ? done : `${done} / ${goal}`}
        </span>
      </div>
      {goal !== undefined && goal > 0 && (
        <ProgressBar value={done} max={goal} label={`${label} today`} />
      )}
    </div>
  )
}

export function HomePage({
  questions = content.questions,
  pbqs = content.pbqs,
  reads = content.reads,
  decks = content.decks,
  domains = content.objectives?.domains ?? [],
  now: nowProp,
}: HomePageProps) {
  const clock = useClock(nowProp === undefined)
  const now = nowProp ?? clock
  const cards = useMemo(() => decks.flatMap((d) => d.cards), [decks])
  const readiness = useReadiness({ questions, pbqs, cards, domains }, { now: nowProp })
  const questionProgress = useProgressList('questionProgress')
  const cardProgress = useProgressList('cardProgress')
  const activity = useProgressList('activity')
  const settings = useSettings()
  const pbqStats = usePbqStats(pbqs, domains)
  const [dismissed, setDismissed] = useState(readDismissed)

  const titles = useMemo(
    () => new Map(domains.flatMap((d) => d.objectives.map((o) => [o.id, o.title] as const))),
    [domains],
  )
  const states = useMemo(() => indexCardStates(cardProgress.data ?? []), [cardProgress.data])
  const newLimit = normaliseNewCardLimit(settings.data?.newCardLimit)
  const counts = useMemo(
    () => buildCardCounts({ decks, states, now, newLimit }),
    [decks, states, now, newLimit],
  )

  const error =
    readiness.error ??
    questionProgress.error ??
    cardProgress.error ??
    activity.error ??
    settings.error ??
    pbqStats.error
  if (error) {
    return (
      <Shell>
        <p role="alert" className="rounded-md border border-danger px-3 py-2 text-danger">
          Could not load your progress: {error.message}
        </p>
      </Shell>
    )
  }
  if (
    !readiness.data ||
    !questionProgress.data ||
    !cardProgress.data ||
    !activity.data ||
    settings.loading ||
    !pbqStats.data
  ) {
    return (
      <Shell>
        <p className="text-text-muted">Loading your progress...</p>
      </Shell>
    )
  }

  const { overall, byDomain, byObjective } = readiness.data
  const todayKey = localDateKey(now)
  const byDay = new Map(activity.data.map((r) => [r.id, activityTotals(r)]))
  const today = byDay.get(todayKey) ?? { questions: 0, cards: 0, pbqs: 0 }
  const activeDates = new Set(
    [...byDay].filter(([, t]) => t.questions + t.cards + t.pbqs > 0).map(([k]) => k),
  )
  const streak = computeStreak(activeDates, now)
  const brandNew =
    overall.evidence === 0 && activeDates.size === 0 && (cardProgress.data?.length ?? 0) === 0

  const examDate = settings.data?.examDate
  const daysLeft = examDate ? daysUntil(examDate, now) : null
  const goals = settings.data?.dailyGoals ?? {}
  const pool = questionPool(
    questions.map((q) => q.id),
    questionProgress.data,
  )
  const questionGoal =
    goals.questions ?? (daysLeft !== null ? questionTarget(pool, daysLeft) : undefined)
  const cardGoal = goals.cards ?? (daysLeft !== null ? today.cards + counts.due : undefined)
  const pbqGoal = goals.pbqs

  const weakest = weakestObjectives(byObjective.values(), 3)
  const weakPool = rankWeak(
    questions,
    new Map(questionProgress.data.map((p) => [p.id, p.attempts] as const)),
    () => 0,
  ).length
  const pbqAttempted = [...pbqStats.data.byPbq.values()].filter((p) => p.attempts > 0).length
  const showPrompt = !examDate && !dismissed

  return (
    <Shell
      badge={
        daysLeft !== null &&
        (daysLeft >= 0 ? (
          <Badge tone="accent">
            {daysLeft === 0 ? 'Exam day' : `${plural(daysLeft, 'day')} to the exam`}
          </Badge>
        ) : (
          <Badge>Exam date has passed</Badge>
        ))
      }
    >
      <TodayRead now={now} reads={reads} />
      {brandNew ? (
        <EmptyState
          title="Start with a 10-question quiz"
          description="Your readiness estimate, weak areas and streak appear here once you have answered a few questions."
          action={
            <Link to={quizLink({ kind: 'all' }, 10)} className={primaryLink}>
              Start a 10-question quiz
            </Link>
          }
        />
      ) : (
        <Card className="flex flex-col gap-3" aria-labelledby="readiness-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="readiness-h" className="text-lg font-semibold">
              Estimated readiness
            </h2>
            <Badge tone={CONFIDENCE[overall.confidence].tone}>
              {CONFIDENCE[overall.confidence].label}
            </Badge>
          </div>
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-2xl font-bold tabular-nums" data-testid="readiness-figure">
              {pct(overall.mastery)}%
            </span>
            <span className="text-sm text-text-muted">
              likely range {pct(overall.band.low)}% to {pct(overall.band.high)}%
            </span>
          </p>
          <p className="text-xs text-text-muted">
            An estimate of how much of the blueprint you have recently shown you can answer, not a
            predicted exam score.
          </p>
          <ul className="flex flex-col gap-2" aria-label="Domains">
            {[...byDomain.values()].map((d) => {
              const title = domains.find((x) => x.id === d.id)?.title ?? ''
              return (
                <li key={d.id} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">
                      {d.id}. {title}{' '}
                      <span className="text-xs text-text-muted">({d.weight}% of exam)</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{pct(d.mastery)}%</span>
                  </div>
                  <ProgressBar value={d.mastery * 100} label={`Domain ${d.id} ${title}`} />
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      <Card className="flex flex-col gap-3" aria-labelledby="cards-h">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="cards-h" className="text-lg font-semibold">
              Cards due today
            </h2>
            <p className="text-sm text-text-muted">
              <span className="text-xl font-bold text-text tabular-nums">{counts.due}</span> due
              {' · '}
              {counts.newAvailable} new
            </p>
          </div>
          <Link to="/cards" className={primaryLink}>
            {counts.due + counts.newAvailable > 0 ? 'Start' : 'Open cards'}
          </Link>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" aria-label="Quick actions" role="group">
          {weakPool > 0 ? (
            <Link to={quizLink({ kind: 'weak' }, 10)} className={secondaryLink}>
              10 weak-area questions
            </Link>
          ) : (
            <UnavailableAction label="10 weak-area questions">
              Answer a few questions first; missed ones show up here.
            </UnavailableAction>
          )}
          {pbqs.length > 0 ? (
            <Link to="/pbq" className={secondaryLink}>
              Continue PBQs ({pbqAttempted} of {pbqs.length} tried)
            </Link>
          ) : (
            <UnavailableAction label="Continue PBQs">No PBQs available yet.</UnavailableAction>
          )}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-3" aria-labelledby="today-h">
          <div className="flex items-center justify-between gap-2">
            <h2 id="today-h" className="text-lg font-semibold">
              Today
            </h2>
            <span data-testid="streak" className="text-sm">
              <span className="font-semibold tabular-nums">{streak.days}</span>
              <span className="text-text-muted">
                {' '}
                day streak
                {streak.days > 0 && !streak.activeToday ? ' (study today to keep it)' : ''}
              </span>
            </span>
          </div>
          <Stat label="Questions" done={today.questions} goal={questionGoal} />
          <Stat label="Cards" done={today.cards} goal={cardGoal} />
          {(pbqGoal !== undefined || today.pbqs > 0) && (
            <Stat label="PBQs" done={today.pbqs} goal={pbqGoal} />
          )}
          {daysLeft !== null && daysLeft >= 0 && goals.questions === undefined && (
            <p className="text-xs text-text-muted">
              Question target: your unseen and missed questions spread over the days left.
            </p>
          )}
        </Card>

        {!brandNew && (
          <Card className="flex flex-col gap-3" aria-labelledby="weak-h">
            <h2 id="weak-h" className="text-lg font-semibold">
              Weakest objectives
            </h2>
            {weakest.length === 0 ? (
              <p className="text-sm text-text-muted">No objectives with questions yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {weakest.map((w) => (
                  <li key={w.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 text-sm">
                      <span className="font-semibold">{w.id}</span>{' '}
                      <span className="text-text-muted">{pct(w.mastery)}%</span>
                      <p className="line-clamp-2 text-text-muted break-words">{titles.get(w.id)}</p>
                      <Link
                        to={`/cards?objective=${encodeURIComponent(w.id)}`}
                        aria-label={`Review cards for objective ${w.id}`}
                        className="inline-flex min-h-11 items-center text-accent underline"
                      >
                        Review cards
                      </Link>
                    </div>
                    <Link
                      to={quizLink({ kind: 'objective', objective: w.id }, 10)}
                      aria-label={`Quiz objective ${w.id}`}
                      className={`${secondaryLink} shrink-0`}
                    >
                      Quiz this
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>

      {showPrompt && (
        <Card className="flex items-center justify-between gap-3">
          <p className="text-sm text-text-muted">
            Set your exam date in{' '}
            <Link
              to="/settings"
              className="inline-flex min-h-11 items-center text-accent underline"
            >
              Settings
            </Link>{' '}
            to get daily targets.
          </p>
          <button
            type="button"
            aria-label="Dismiss exam date prompt"
            className="min-h-11 shrink-0 rounded-md px-3 text-sm text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => {
              try {
                localStorage.setItem(DISMISS_KEY, '1')
              } catch {
                /* the prompt just comes back next time */
              }
              setDismissed(true)
            }}
          >
            Dismiss
          </button>
        </Card>
      )}
    </Shell>
  )
}

/** The current time, refreshed every minute and when the tab is shown again, so midnight rolls over. */
function useClock(enabled: boolean): number {
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const tick = () => setClock(Date.now())
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    const id = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
  return clock
}

function UnavailableAction({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex min-h-11 flex-col justify-center rounded-md border border-dashed border-border px-4 py-2 text-sm"
    >
      <span aria-disabled="true" className="font-semibold text-text-muted">
        {label}
      </span>
      <span className="text-xs text-text-muted">{children}</span>
    </div>
  )
}

function Shell({ badge, children }: { badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Home</h1>
        {badge}
      </div>
      {children}
    </section>
  )
}
