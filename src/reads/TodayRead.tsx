import { Link } from 'react-router-dom'
import type { Read } from '../lib/content'
import { content } from '../lib/content/loader'
import { dailyRead, minutesFor, seriesPosition } from '../lib/reads'
import { useReadStates } from '../store'
import { Badge, Card } from '../components/ui'
import { primaryLink, secondaryLink } from './links'

/** The Home card for today's case-study read. Renders nothing until progress loads. */
export function TodayRead({
  now,
  reads = content.reads,
}: {
  now: number
  reads?: readonly Read[]
}) {
  const { data: states } = useReadStates()
  if (!states) return null
  const daily = dailyRead(reads, states, now)
  if (!daily) return null
  const { read, done, next } = daily
  const pos = seriesPosition(reads, read)

  return (
    <Card className="flex flex-col gap-2" aria-labelledby="today-read-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="today-read-h" className="text-lg font-semibold">
          Today&apos;s read
        </h2>
        {done ? (
          <Badge tone="success">Done for today</Badge>
        ) : (
          <span className="text-sm text-text-muted">{minutesFor(read)} min</span>
        )}
      </div>
      {pos && read.series && (
        <p className="text-xs font-semibold text-accent">
          {read.series.title} · Part {pos.part} of {pos.total}
        </p>
      )}
      <p className="font-semibold [overflow-wrap:anywhere]">{read.title}</p>
      <p className="text-sm text-text-muted">{read.summary}</p>
      <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {done ? (
          next && (
            <Link to={`/reads/${next.id}`} className={secondaryLink}>
              Read another: {next.title}
            </Link>
          )
        ) : (
          <Link to={`/reads/${read.id}`} className={primaryLink}>
            Start reading
          </Link>
        )}
        <Link
          to="/reads"
          className="self-center text-sm text-text-muted underline-offset-2 hover:text-text hover:underline"
        >
          All reads
        </Link>
      </div>
    </Card>
  )
}
