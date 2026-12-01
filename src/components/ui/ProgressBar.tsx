export function ProgressBar({
  value,
  max = 100,
  label,
}: {
  value: number
  max?: number
  label: string
}) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0
  const safeValue = Number.isFinite(value) ? Math.min(Math.max(value, 0), safeMax) : 0
  const pct = safeMax > 0 ? (safeValue / safeMax) * 100 : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={safeValue}
      className="h-2 w-full overflow-hidden rounded-md bg-surface-raised"
    >
      <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
    </div>
  )
}
