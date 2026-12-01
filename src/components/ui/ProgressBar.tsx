export function ProgressBar({
  value,
  max = 100,
  label,
}: {
  value: number
  max?: number
  label: string
}) {
  const clamped = Math.min(Math.max(value, 0), max)
  const pct = max > 0 ? (clamped / max) * 100 : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={clamped}
      className="h-2 w-full overflow-hidden rounded-md bg-surface-raised"
    >
      <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
    </div>
  )
}
