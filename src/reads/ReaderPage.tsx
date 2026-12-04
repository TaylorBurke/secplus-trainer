import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Read } from '../lib/content'
import { content } from '../lib/content/loader'
import { minutesFor, seriesPosition } from '../lib/reads'
import { quizLink } from '../quiz/prefill'
import { useProgressStore, useReadStates } from '../store'
import { requestSync } from '../sync'
import { Badge, Button, Card, EmptyState } from '../components/ui'
import { FavouriteButton } from './FavouriteButton'
import { ReadBody, RichText } from './ReadBody'
import { ReadCheck } from './ReadCheck'
import { primaryLink, secondaryLink } from './links'

export interface ReaderPageProps {
  id: string
  /** Defaults to the bundled content; tests pass their own. */
  reads?: readonly Read[]
  /** Objectives that have quiz questions (for the practice link). */
  quizzable?: ReadonlySet<string>
}

const bundledQuizzable = new Set(content.questions.map((q) => q.objective))

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })

function Reveal({ read }: { read: Read }) {
  const r = read.reveal
  if (r.kind === 'fictional') {
    return (
      <Card className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">The scenario</h2>
        <p>
          <Badge>Fictional</Badge>
        </p>
        <p className="text-text-muted">
          <RichText
            text={
              r.text ??
              'The people and organisations in this story are made up, but every control and attack in it is real.'
            }
          />
        </p>
      </Card>
    )
  }
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">The reveal: this really happened</h2>
      <p className="font-semibold text-accent">{r.incident}</p>
      <p>
        <RichText text={r.text} />
      </p>
      <div>
        <p className="text-sm font-semibold text-text-muted">Sources</p>
        <ul className="flex flex-col gap-1 text-sm">
          {r.sources.map((s) => (
            <li key={s.url}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline underline-offset-2 [overflow-wrap:anywhere]"
              >
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  )
}

export function ReaderPage({
  id,
  reads = content.reads,
  quizzable = bundledQuizzable,
}: ReaderPageProps) {
  const read = reads.find((r) => r.id === id)
  const { store } = useProgressStore()
  const { data: states } = useReadStates()
  const state = states?.get(id)
  const position = useMemo(() => read && seriesPosition(reads, read), [reads, read])
  const heading = useRef<HTMLHeadingElement>(null)
  // Kept per read ID, so moving on to another read starts without a result.
  const [result, setResult] = useState<{ id: string; correct: number; saved?: boolean }>()
  const finished = result?.id === id ? result : undefined
  const [unreadFailed, setUnreadFailed] = useState<string>()
  // Bumped by "Mark as unread" so the check starts again.
  const [attempt, setAttempt] = useState(0)
  // The check on screen (read and attempt); a save that finishes after the
  // reader moved on, or after "Mark as unread", must not bring its result back.
  const current = useRef('')
  useEffect(() => {
    current.current = `${id}-${attempt}`
  }, [id, attempt])

  useEffect(() => {
    heading.current?.focus()
  }, [id])

  if (!read) {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">Read not found</h1>
        <EmptyState
          title="Nothing here"
          description="That read does not exist, or it has been renamed."
          action={
            <Link to="/reads" className={primaryLink}>
              All reads
            </Link>
          }
        />
      </section>
    )
  }

  const complete = (correct: number) => {
    const token = current.current
    const settle = (saved: boolean) => {
      if (current.current === token) setResult({ id, correct, saved })
    }
    setResult({ id, correct })
    if (!store) {
      setResult({ id, correct, saved: false })
      return
    }
    store.setReadDone(id, true).then(
      () => {
        settle(true)
        requestSync()
      },
      () => settle(false),
    )
  }

  const main = read.objectives[0]
  const total = read.check.length

  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          to="/reads"
          className="self-start text-sm text-text-muted underline-offset-2 hover:text-text hover:underline"
        >
          ← All reads
        </Link>
        {position && read.series && (
          <p className="text-sm font-semibold text-accent">
            {read.series.title} · Part {position.part} of {position.total}
          </p>
        )}
        <div className="flex items-start justify-between gap-2">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-2xl font-bold outline-none [overflow-wrap:anywhere] md:text-3xl"
          >
            {read.title}
          </h1>
          <FavouriteButton id={id} title={read.title} favourite={state?.favourite ?? false} />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          <span>{minutesFor(read)} min read</span>
          {read.objectives.map((o) => (
            <Badge key={o}>Objective {o}</Badge>
          ))}
          {state?.readAt != null && (
            <Badge tone="success">Read {dateFormat.format(state.readAt)}</Badge>
          )}
        </div>
      </header>

      <ReadBody body={read.body} />

      <section aria-labelledby="check-heading" className="flex flex-col gap-3">
        <h2 id="check-heading" className="text-xl font-semibold">
          Quick check
        </h2>
        <p className="text-sm text-text-muted">
          {total} quick questions on what you just read. Pick an answer to see if you got it.
        </p>
        <Card>
          <ReadCheck
            key={`${id}-${attempt}`}
            readId={id}
            checks={read.check}
            onComplete={complete}
          />
        </Card>
      </section>

      {finished && (
        <section aria-label="Finished" className="flex flex-col gap-4">
          <p role="status" className="text-lg font-semibold">
            {finished.correct === total
              ? `${finished.correct} of ${total}. Nice work!`
              : `${finished.correct} of ${total}. Good effort, and the explanations are above.`}
            {finished.saved === false && (
              <span className="block text-sm font-normal text-danger">
                Couldn&apos;t save this read as finished on this device.
              </span>
            )}
          </p>
          <Reveal read={read} />
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {position?.next ? (
              <Link to={`/reads/${position.next.id}`} className={primaryLink}>
                Continue: Part {position.part + 1}
              </Link>
            ) : (
              <Link to="/reads" className={primaryLink}>
                Back to reads
              </Link>
            )}
            {quizzable.has(main) && (
              <Link to={quizLink({ kind: 'objective', objective: main })} className={secondaryLink}>
                Practise objective {main}
              </Link>
            )}
          </div>
        </section>
      )}

      {state?.readAt != null && (
        <Button
          variant="ghost"
          className="self-start"
          disabled={!store}
          onClick={() => {
            setResult(undefined)
            setUnreadFailed(undefined)
            setAttempt((n) => n + 1)
            store?.setReadDone(id, false).then(
              () => requestSync(),
              () => setUnreadFailed(id),
            )
          }}
        >
          Mark as unread
        </Button>
      )}
      {unreadFailed === id && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t mark this read as unread.
        </p>
      )}
    </article>
  )
}
