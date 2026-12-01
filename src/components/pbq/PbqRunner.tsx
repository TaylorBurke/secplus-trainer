import { useRef, useState } from 'react'
import type { Pbq } from '../../lib/content'
import { scoreFraction, type PbqResponse, type PbqScore } from '../../lib/pbq'
import type { Rng } from '../../lib/quiz/random'
import { pbqRegistry, pbqTypeDef, type PbqRegistry } from '../../pbq/registry'
import { recordPbqResult, useProgressStore } from '../../store'
import { requestSync } from '../../sync'
import { Badge, Button, Card } from '../ui'
import { FlagButton } from '../flag/FlagButton'
import { percent } from './format'

export interface PbqRunnerProps {
  pbq: Pbq
  onExit: () => void
  /** Defaults to the app registry; tests register stubs. */
  registry?: PbqRegistry
  /** Drives any shuffling in the starting response (default `Math.random`). */
  rng?: Rng
}

type Save = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string }

/**
 * The common PBQ shell: prompt, the type's renderer, Submit and Reset, then
 * the score breakdown, the solution and the explanation. Each submit records
 * exactly one attempt (and one `pbqs` activity) in the progress store.
 */
export function PbqRunner({ pbq, onExit, registry = pbqRegistry, rng }: PbqRunnerProps) {
  const def = pbqTypeDef(registry, pbq)
  const { store, error: storeError } = useProgressStore()
  const fresh = () => def.initialResponse(pbq, rng ?? Math.random)
  const [response, setResponse] = useState<PbqResponse>(fresh)
  const [submitted, setSubmitted] = useState<{ score: PbqScore; at: number }>()
  const score = submitted?.score
  const [save, setSave] = useState<Save>({ state: 'idle' })
  // Guards against a second click landing before the re-render hides Submit.
  const busy = useRef(false)

  /**
   * Saves one result. A retry passes the same `at`, so if the failed attempt
   * actually committed the store recognises it and writes nothing.
   */
  const record = async (s: PbqScore, at: number) => {
    if (!store || busy.current) return
    busy.current = true
    setSave({ state: 'saving' })
    try {
      await recordPbqResult(store, pbq.id, s, { now: at })
      setSave({ state: 'saved' })
      // Saved: sync it (debounced; does nothing without a passphrase).
      requestSync()
    } catch (e) {
      setSave({ state: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      busy.current = false
    }
  }

  const submit = () => {
    if (submitted || !store || def.placeholder || busy.current) return
    const next = { score: def.score(pbq, response), at: Date.now() }
    setSubmitted(next)
    void record(next.score, next.at)
  }

  const restart = () => {
    setResponse(fresh())
    setSubmitted(undefined)
    setSave({ state: 'idle' })
  }

  const { Renderer } = def
  const canSubmit = !!store && !def.placeholder

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={onExit}>
          Back to PBQs
        </Button>
        <Badge>{def.label}</Badge>
        <Badge>Objective {pbq.objective}</Badge>
      </div>

      <Card className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{pbq.prompt}</h2>
        {def.cramped && (
          <p
            data-testid="small-screen-note"
            className="rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-text-muted md:hidden"
          >
            This question is best on a larger screen. You can still answer it here by scrolling the
            table or log sideways.
          </p>
        )}
        <Renderer
          pbq={pbq}
          response={response}
          onChange={(next) => !score && setResponse(next)}
          disabled={score !== undefined}
          score={score}
        />
        {!score && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={submit} disabled={!canSubmit}>
              Submit
            </Button>
            <Button variant="secondary" onClick={() => setResponse(fresh())}>
              Reset
            </Button>
          </div>
        )}
        {!score && def.placeholder && (
          <p className="text-sm text-text-muted">
            Submitting opens once this exercise type is available.
          </p>
        )}
        {!score && storeError && (
          <p role="alert" className="text-sm text-danger">
            Results can't be saved: {storeError.message}
          </p>
        )}
      </Card>

      {submitted && (
        <ScoreBreakdown
          score={submitted.score}
          explanation={pbq.explanation}
          save={save}
          onRetrySave={() => void record(submitted.score, submitted.at)}
          onTryAgain={restart}
          onExit={onExit}
          pbqId={pbq.id}
        />
      )}
    </div>
  )
}

function ScoreBreakdown({
  score,
  explanation,
  save,
  onRetrySave,
  onTryAgain,
  onExit,
  pbqId,
}: {
  pbqId: string
  score: PbqScore
  explanation: string
  save: Save
  onRetrySave: () => void
  onTryAgain: () => void
  onExit: () => void
}) {
  return (
    <Card className="flex flex-col gap-4" aria-labelledby="pbq-result">
      <div className="flex flex-col gap-1">
        <h2 id="pbq-result" className="text-lg font-semibold">
          Result
        </h2>
        <p data-testid="pbq-score">
          You scored {score.earned} of {score.possible} ({percent(scoreFraction(score))}).
        </p>
        {save.state === 'saving' && <p className="text-sm text-text-muted">Saving...</p>}
        {save.state === 'saved' && (
          <p className="text-sm text-text-muted">Saved to your progress.</p>
        )}
        {save.state === 'error' && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
            <span>Could not save this result: {save.message}</span>
            <Button variant="secondary" onClick={onRetrySave}>
              Retry saving
            </Button>
          </div>
        )}
      </div>

      <ol aria-label="Score breakdown" className="flex flex-col gap-2">
        {score.items.map((item) => (
          <li
            key={item.id}
            className={`flex flex-col gap-1 rounded-md border px-3 py-2 ${
              item.correct ? 'border-success' : 'border-danger'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{item.label}</span>
              <Badge tone={item.correct ? 'success' : 'danger'}>
                {item.correct ? 'Correct' : 'Incorrect'}
              </Badge>
            </div>
            <p className="text-sm">
              <span className="text-text-muted">Your answer: </span>
              {item.response}
            </p>
            {!item.correct && (
              <p className="text-sm">
                <span className="text-text-muted">Correct answer: </span>
                {item.expected}
              </p>
            )}
            {item.explanation && <p className="text-sm text-text-muted">{item.explanation}</p>}
          </li>
        ))}
      </ol>

      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">Explanation</h3>
        <p>{explanation}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {/* Until the result is saved, Retry saving is the way on; Try again would drop it. */}
        <Button onClick={onTryAgain} disabled={save.state !== 'saved'}>
          Try again
        </Button>
        <Button variant="secondary" onClick={onExit}>
          Back to PBQs
        </Button>
        <FlagButton itemId={pbqId} />
      </div>
    </Card>
  )
}
