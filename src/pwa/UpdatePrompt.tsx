import { useRegisterSW } from 'virtual:pwa-register/react'

interface UpdateBannerProps {
  onReload: () => void
  onDismiss: () => void
}

/** Accessible, non-blocking banner shown when a new version is waiting. */
export function UpdateBanner({ onReload, onDismiss }: UpdateBannerProps) {
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised p-3 text-sm text-text md:bottom-4"
    >
      <span>Update available.</span>
      <span className="flex gap-2">
        <button
          type="button"
          onClick={onReload}
          className="min-h-11 rounded-md bg-accent px-3 font-semibold text-accent-contrast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Reload
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-11 rounded-md px-3 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Later
        </button>
      </span>
    </div>
  )
}

/**
 * Registers the service worker and offers a reload when a new one is waiting.
 * The page is never reloaded automatically, so a quiz in progress is not lost.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()
  // "Later" clears needRefresh; a newer waiting worker sets it true again, so it re-prompts.
  if (!needRefresh) return null
  return (
    <UpdateBanner
      onReload={() => {
        void updateServiceWorker(true)
      }}
      onDismiss={() => {
        setNeedRefresh(false)
      }}
    />
  )
}
