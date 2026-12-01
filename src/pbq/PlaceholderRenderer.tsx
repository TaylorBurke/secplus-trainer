import type { PbqType } from '../lib/content/schema'
import type { PbqRendererProps } from './types'

/** Stands in for a type whose renderer isn't built yet (#15 to #18). */
export function PlaceholderRenderer<T extends PbqType>({ pbq }: PbqRendererProps<T>) {
  return (
    <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-text-muted">
      The interactive view for this exercise type ({pbq.type}) is not available yet.
    </p>
  )
}
