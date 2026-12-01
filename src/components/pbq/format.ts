/**
 * A 0 to 1 fraction as a whole percentage, e.g. `75%`. Rounded, but never
 * 100% unless the fraction is exactly 1 (so 199/200 shows 99%).
 */
export const percent = (f: number) => {
  const p = Math.round(f * 100)
  return `${f < 1 ? Math.min(p, 99) : p}%`
}

/** Epoch ms as a short local date, e.g. `1 Dec 2026`. */
export const shortDate = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
