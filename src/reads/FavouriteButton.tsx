import { useState } from 'react'
import { useProgressStore } from '../store'
import { requestSync } from '../sync'

/** Star toggle for a read. Disabled until the progress store is open. */
export function FavouriteButton({
  id,
  title,
  favourite,
  className = '',
}: {
  id: string
  /** The read's title, for the accessible name. */
  title: string
  favourite: boolean
  className?: string
}) {
  const { store } = useProgressStore()
  const [failed, setFailed] = useState(false)
  const toggle = () => {
    setFailed(false)
    store?.setFavourite(id, !favourite).then(
      () => requestSync(),
      () => setFailed(true),
    )
  }
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <button
        type="button"
        aria-pressed={favourite}
        aria-label={`Favourite: ${title}`}
        title={favourite ? 'Remove from favourites' : 'Add to favourites'}
        disabled={!store}
        onClick={toggle}
        className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md text-2xl leading-none hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 ${
          favourite ? 'text-warning' : 'text-text-muted'
        }`}
      >
        <span aria-hidden="true">{favourite ? '★' : '☆'}</span>
      </button>
      {failed && (
        <span role="alert" className="text-xs text-danger">
          Not saved
        </span>
      )}
    </span>
  )
}
