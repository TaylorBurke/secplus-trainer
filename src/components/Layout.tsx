import { useEffect, useRef, useState } from 'react'
import { matchPath, NavLink, Outlet, useLocation } from 'react-router-dom'
import { routes } from '../routes'
import { GlobalShortcuts } from '../shortcuts'
import { UpdatePrompt } from '../pwa/UpdatePrompt'
import { SyncIndicator } from './SyncIndicator'

const tabPaths = ['/', '/quiz', '/cards', '/pbq']
const tabs = routes.filter((r) => tabPaths.includes(r.path))
const more = routes.filter((r) => !tabPaths.includes(r.path))

const linkBase =
  'flex items-center rounded-md text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
const sideClass = ({ isActive }: { isActive: boolean }) =>
  `${linkBase} min-h-11 px-3 ${
    isActive
      ? 'bg-surface-raised font-semibold text-accent'
      : 'text-text-muted hover:bg-surface-raised hover:text-text'
  }`
const tabClass = ({ isActive }: { isActive: boolean }) =>
  `${linkBase} min-h-14 flex-1 justify-center ${
    isActive ? 'font-semibold text-accent' : 'text-text-muted'
  }`

export function Layout() {
  const { pathname } = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  // Close the menu on any route change (adjusting state during render, per the React docs).
  const [lastPath, setLastPath] = useState(pathname)
  if (lastPath !== pathname) {
    setLastPath(pathname)
    setMoreOpen(false)
  }
  const moreRef = useRef<HTMLDivElement>(null)
  // A section stays highlighted on its sub-pages (such as /reads/read-001); Home only on /.
  const moreActive = more.some(
    (r) => matchPath({ path: r.path, end: r.path === '/' }, pathname) !== null,
  )

  useEffect(() => {
    if (!moreOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    const onPointer = (e: Event) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [moreOpen])

  return (
    <div className="min-h-screen bg-background text-text md:flex">
      <nav
        aria-label="Sidebar"
        className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-surface p-3 md:flex"
      >
        {routes.map((r) => (
          <NavLink key={r.path} to={r.path} end={r.path === '/'} className={sideClass}>
            {r.label}
          </NavLink>
        ))}
      </nav>

      <GlobalShortcuts />
      <UpdatePrompt />
      <main className="mx-auto w-full max-w-3xl flex-1 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:p-8 md:pb-8">
        <SyncIndicator />
        <Outlet />
      </main>

      <nav
        aria-label="Tab bar"
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="flex">
          {tabs.map((r) => (
            <NavLink key={r.path} to={r.path} end className={tabClass}>
              {r.label}
            </NavLink>
          ))}
          <div ref={moreRef} className="relative flex flex-1">
            {moreOpen && (
              <div
                id="more-menu"
                className="absolute right-2 bottom-full mb-2 flex min-w-44 flex-col gap-1 rounded-lg border border-border bg-surface-raised p-2"
              >
                {more.map((r) => (
                  <NavLink
                    key={r.path}
                    to={r.path}
                    className={sideClass}
                    onClick={() => setMoreOpen(false)}
                  >
                    {r.label}
                  </NavLink>
                ))}
              </div>
            )}
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreOpen ? 'more-menu' : undefined}
              onClick={() => setMoreOpen((o) => !o)}
              className={`${linkBase} min-h-14 flex-1 justify-center ${
                moreActive || moreOpen ? 'font-semibold text-accent' : 'text-text-muted'
              }`}
            >
              More
            </button>
          </div>
        </div>
      </nav>
    </div>
  )
}
