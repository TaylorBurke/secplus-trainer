import { Badge, Button, Card, EmptyState, ProgressBar } from '../components/ui'
import type { QuizSession, QuizSummary } from '../lib/quiz'
import type { DomainInfo } from './types'

export function Summary({
  session,
  summary,
  domains,
  failedSaves = 0,
  onRetryMissed,
  onNewQuiz,
}: {
  session: QuizSession
  summary: QuizSummary
  domains: readonly DomainInfo[]
  /** Answers in this session that could not be saved to progress. */
  failedSaves?: number
  onRetryMissed: () => void
  onNewQuiz: () => void
}) {
  if (summary.answered === 0) {
    return (
      <EmptyState
        title="No questions answered"
        description="You ended the quiz before answering anything."
        action={<Button onClick={onNewQuiz}>New quiz</Button>}
      />
    )
  }
  const domainTitle = (id: string) => domains.find((d) => d.id === id)?.title
  const missedQuestions = summary.missed.flatMap((id) => {
    const q = session.questions.find((x) => x.id === id)
    return q ? [q] : []
  })

  return (
    <div className="flex flex-col gap-4">
      {failedSaves > 0 && (
        <p role="alert" className="text-sm text-warning">
          {failedSaves} {failedSaves === 1 ? 'answer' : 'answers'} couldn&apos;t be saved to your
          progress.
        </p>
      )}
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Score</h2>
        <p className="text-2xl font-bold">
          {summary.correct} of {summary.answered} correct ({summary.percent}%)
        </p>
        <ProgressBar value={summary.correct} max={summary.answered} label="Score" />
        {summary.answered < summary.questionCount && (
          <p className="text-sm text-text-muted">
            Ended early: {summary.answered} of {summary.questionCount} questions answered.
          </p>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">By domain</h2>
        <ul className="flex flex-col gap-3">
          {summary.byDomain.map((t) => (
            <li key={t.id} className="flex flex-col gap-1">
              <div className="flex justify-between gap-3 text-sm">
                <span className="[overflow-wrap:anywhere]">
                  Domain {t.id}
                  {domainTitle(t.id) ? `: ${domainTitle(t.id)}` : ''}
                </span>
                <span className="shrink-0 text-text-muted">
                  {t.correct}/{t.total}
                </span>
              </div>
              <ProgressBar value={t.correct} max={t.total} label={`Domain ${t.id} score`} />
            </li>
          ))}
        </ul>
        <h3 className="mt-2 text-sm font-semibold">By objective</h3>
        <ul className="flex flex-wrap gap-2">
          {summary.byObjective.map((t) => (
            <li key={t.id}>
              <Badge tone={t.correct === t.total ? 'success' : 'warning'}>
                {t.id}: {t.correct}/{t.total}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Missed questions</h2>
        {missedQuestions.length === 0 ? (
          <p className="text-sm text-text-muted">None. Every answer was correct.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {missedQuestions.map((q) => (
              <li
                key={q.id}
                className="flex flex-col gap-1 border-b border-border pb-3 last:border-0"
              >
                <Badge tone="accent" className="self-start">
                  Objective {q.objective}
                </Badge>
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{q.stem}</p>
                <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
                  Answer: {q.answers.map((a) => q.options[a]).join('; ')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row">
        {missedQuestions.length > 0 && (
          <Button onClick={onRetryMissed}>Retry missed ({missedQuestions.length})</Button>
        )}
        <Button variant="secondary" onClick={onNewQuiz}>
          New quiz
        </Button>
      </div>
    </div>
  )
}
