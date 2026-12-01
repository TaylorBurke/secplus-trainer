import { NavLink, Route, Routes } from 'react-router-dom'
import { routes } from './routes'

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <nav className="flex flex-wrap gap-4 border-b border-slate-200 bg-white px-4 py-3">
        {routes.map((r) => (
          <NavLink
            key={r.path}
            to={r.path}
            end
            className={({ isActive }) =>
              isActive ? 'font-semibold text-indigo-700' : 'text-slate-600 hover:text-slate-900'
            }
          >
            {r.label}
          </NavLink>
        ))}
      </nav>
      <main className="mx-auto max-w-3xl p-4">
        <Routes>
          {routes.map((r) => (
            <Route key={r.path} path={r.path} element={<r.Component />} />
          ))}
        </Routes>
      </main>
    </div>
  )
}
