import { useEffect, useMemo, useRef, useState } from 'react'
import { content } from '../lib/content/loader'
import type { Question } from '../lib/content/schema'
import {
  buildSession,
  currentQuestion,
  currentResponse,
  finish,
  next,
  submit,
  summarize,
  type QuizFilter,
  type QuizSession,
  type Rng,
} from '../lib/quiz'
import { recordAnswer, useProgressList, useProgressStore } from '../store'
import { requestSync } from '../sync'
import { Button, Card, EmptyState } from '../components/ui'
import { holdShortcuts } from '../shortcuts'
import { QuestionView } from './QuestionView'
import { Setup } from './Setup'
import { Summary } from './Summary'
import { validatePrefill, type QuizPrefill } from './prefill'
import type { DomainInfo } from './types'

const LEAVE_MESSAGE = 'Leave the quiz? Answered questions are already saved.'

const bundledDomains: DomainInfo[] = (content.objectives?.domains ?? []).map((d) => ({
  id: d.id,
  weight: d.weight,
  title: d.title,
  objectives: d.objectives.map((o) => ({ id: o.id, title: o.title })),
}))

export function QuizPage({
  questions = content.questions,
  domains = bundledDomains,
  rng,
  prefill: requested,
}: {
  prefill?: QuizPrefill
  questions?: readonly Question[]
  domains?: readonly DomainInfo[]
  rng?: Rng | number | string
}) {
  const prefill = useMemo(() => validatePrefill(requested, questions), [requested, questions])
  const { store, error: storeError } = useProgressStore()
  const progress = useProgressList('questionProgress')
  const [session, setSession] = useState<QuizSession | null>(null)
  const [confirmFinish, setConfirmFinish] = useState(false)
  useEffect(() => (confirmFinish ? holdShortcuts() : undefined), [confirmFinish])
  // Answers that failed to save in the current session; stale failures from an earlier
  // session are ignored via the session counter.
  const [failedSaves, setFailedSaves] = useState(0)
  const sessionNo = useRef(0)
  const newSession = (next: QuizSession) => {
    sessionNo.current++
    setFailedSaves(0)
    commit(next)
  }
  const noteFailure = (no: number) => {
    if (no === sessionNo.current) setFailedSaves((n) => n + 1)
  }

  // The session as of the latest transition, so a repeated key press can't act on a stale render.
  const live = useRef<QuizSession | null>(null)
  const commit = (next: QuizSession | null) => {
    live.current = next
    setSession(next)
  }

  // Session over: sync the answers (debounced, so the last save lands first; does nothing
  // without a passphrase).
  const finished = session?.phase === 'summary'
  useEffect(() => {
    if (finished) requestSync()
  }, [finished])

  // A guard only matters once a question is on screen.
  const active = session !== null && session.questions.length > 0 && session.phase !== 'summary'

  // Leaving mid-session (reload, close, or following an app link) asks first. Browser Back is
  // not intercepted: BrowserRouter has no blocker, and a popstate/pushState sentinel would
  // fight the router's history. Answered questions are saved either way.
  useEffect(() => {
    if (!active) return
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!a || e.defaultPrevented || e.button !== 0) return
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const target = a.getAttribute('target')
      if ((target && target !== '_self') || a.hasAttribute('download')) return
      const url = new URL((a as HTMLAnchorElement).href, window.location.href)
      // In-app navigation away from this page, including the same path with a different
      // search (a new quiz link); hash-only links stay, other origins are covered by beforeunload.
      if (
        url.origin !== window.location.origin ||
        (url.pathname === window.location.pathname && url.search === window.location.search)
      ) {
        return
      }
      if (!window.confirm(LEAVE_MESSAGE)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [active])

  const start = (filter: QuizFilter, length: number) => {
    setConfirmFinish(false)
    newSession(
      buildSession({
        questions,
        filter,
        length,
        domains,
        progress: progress.data ?? [],
        rng,
      }),
    )
  }

  // A link that asks to start (the Home quick actions) starts once progress has loaded. Weak and
  // unseen depend on history, so with a store error they wait on the setup screen instead of
  // running against an empty history. Navigating to a new link remounts this page (see `Quiz`).
  const autoStarted = useRef(false)
  const [autoDone, setAutoDone] = useState(false)
  const progressReady = !progress.loading || storeError !== undefined
  const needsHistory = prefill?.filter.kind === 'weak' || prefill?.filter.kind === 'unseen'
  const autoBlocked = storeError !== undefined && needsHistory
  useEffect(() => {
    if (autoStarted.current || !prefill?.start || !progressReady || autoBlocked) return
    autoStarted.current = true
    setAutoDone(true)
    start(prefill.filter, prefill.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill, progressReady, autoBlocked])

  const onSubmit = (selected: number[]) => {
    const current = live.current
    if (!current || current.phase !== 'answering') return
    const revealed = submit(current, selected)
    commit(revealed)
    const response = currentResponse(revealed)
    if (!response) return
    if (!store) {
      noteFailure(sessionNo.current)
      return
    }
    const no = sessionNo.current
    recordAnswer(store, response).catch(() => noteFailure(no))
  }

  if (!session && prefill?.start && !autoDone && !autoBlocked) {
    return <p className="text-text-muted">Starting...</p>
  }

  if (!session) {
    return (
      <Setup
        questions={questions}
        domains={domains}
        ready={!progress.loading || storeError !== undefined}
        storeError={storeError?.message}
        onStart={start}
        initial={prefill}
      />
    )
  }

  if (session.questions.length === 0) {
    return (
      <EmptyState
        title="No questions match"
        description={
          session.filter.kind === 'unseen'
            ? 'You have answered every question at least once.'
            : session.filter.kind === 'weak'
              ? 'No weak areas yet. Answer some questions first, or pick another mode.'
              : 'There are no questions for that choice.'
        }
        action={<Button onClick={() => commit(null)}>Change settings</Button>}
      />
    )
  }

  if (session.phase === 'summary') {
    const summary = summarize(session)
    return (
      <Summary
        session={session}
        summary={summary}
        failedSaves={failedSaves}
        domains={domains}
        onNewQuiz={() => commit(null)}
        onRetryMissed={() =>
          newSession(
            buildSession({
              questions,
              filter: { kind: 'questions', ids: summary.missed },
              length: summary.missed.length,
              domains,
              rng,
            }),
          )
        }
      />
    )
  }

  const question = currentQuestion(session)!
  return (
    <div className="flex flex-col gap-4">
      {failedSaves > 0 && (
        <p role="alert" className="text-sm text-warning">
          Some answers could not be saved to your progress.
        </p>
      )}
      {confirmFinish && (
        <Card role="alertdialog" aria-label="Finish quiz early" className="flex flex-col gap-3">
          <p className="text-sm">{finishCopy(session.responses.length, failedSaves)}</p>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setConfirmFinish(false)
                commit(finish(session))
              }}
            >
              End quiz
            </Button>
            <Button variant="secondary" onClick={() => setConfirmFinish(false)}>
              Keep going
            </Button>
          </div>
        </Card>
      )}
      <QuestionView
        key={session.index}
        question={question}
        position={session.index + 1}
        total={session.questions.length}
        answered={session.responses.length}
        response={currentResponse(session)}
        paused={confirmFinish}
        onSubmit={onSubmit}
        onNext={() => {
          const current = live.current
          if (current?.phase === 'revealed') commit(next(current))
        }}
        onFinish={() => setConfirmFinish(true)}
      />
    </div>
  )
}

function finishCopy(answered: number, failed: number): string {
  if (answered === 0)
    return 'End the quiz now? You have not answered anything yet, so nothing is counted.'
  const failedNow = Math.min(failed, answered)
  const saved = answered - failedNow
  const head = `End the quiz now? You answered ${answered} so far.`
  if (failedNow > 0) {
    return `${head} ${failedNow} could not be saved to your progress${saved > 0 ? `; the other ${saved} ${saved === 1 ? 'is' : 'are'} saved and counted` : ''}. The rest are skipped.`
  }
  return `${head} They are saved and counted; the rest are skipped.`
}
