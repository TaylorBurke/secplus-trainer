/** A 0 to 1 fraction as a whole percentage, e.g. `75%`. */
export const percent = (f: number) => `${Math.round(f * 100)}%`

/** Epoch ms as a short local date, e.g. `1 Dec 2026`. */
export const shortDate = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
