import { Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { NotFound, Reader } from './pages'
import { routes } from './routes'

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {routes.map((r) => (
          <Route key={r.path} path={r.path} element={<r.Component />} />
        ))}
        <Route path="/reads/:id" element={<Reader />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
