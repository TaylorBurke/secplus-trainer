import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { routes } from '../routes'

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
  const [moreOpen, setMoreOpen] = useState(false)
  const { pathname } = useLocation()
  const moreActive = more.some((r) => r.path === pathname)

  return (
    <div className="min-h-screen bg-background text-text md:flex">
      <nav
        aria-label="Sidebar"
        className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-surface p-3 md:flex"
      >
        {routes.map((r) => (
          <NavLink key={r.path} to={r.path} end className={sideClass}>
            {r.label}
          </NavLink>
        ))}
      </nav>

      <main className="mx-auto w-full max-w-3xl flex-1 p-4 pb-24 md:p-8 md:pb-8">
        <Outlet />
      </main>

      <nav
        aria-label="Tab bar"
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {moreOpen && (
          <div
            id="more-menu"
            className="absolute right-2 bottom-full mb-2 flex min-w-44 flex-col gap-1 rounded-lg border border-border bg-surface-raised p-2"
          >
            {more.map((r) => (
              <NavLink
                key={r.path}
                to={r.path}
                end
                className={sideClass}
                onClick={() => setMoreOpen(false)}
              >
                {r.label}
              </NavLink>
            ))}
          </div>
        )}
        <div className="flex">
          {tabs.map((r) => (
            <NavLink
              key={r.path}
              to={r.path}
              end
              className={tabClass}
              onClick={() => setMoreOpen(false)}
            >
              {r.label}
            </NavLink>
          ))}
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
      </nav>
    </div>
  )
}
