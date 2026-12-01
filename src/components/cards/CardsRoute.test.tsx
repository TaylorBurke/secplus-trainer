import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { content } from '../../lib/content/loader'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { Cards } from '../../pages'

let store: ProgressStore
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'cards-route' })
})
afterEach(() => store.close())

describe('Cards route', () => {
  it('remounts when a new ?objective= link is followed', async () => {
    const objectives = [...new Set(content.decks.flatMap((d) => d.cards.map((c) => c.objective)))]
    expect(objectives.length).toBeGreaterThan(1)
    const [a, b] = objectives
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[`/cards?objective=${a}`]}>
        <ProgressStoreProvider store={store}>
          <Link to={`/cards?objective=${b}`}>other</Link>
          <Routes>
            <Route path="/cards" element={<Cards />} />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByLabelText('Objective')).toHaveValue(a)
    await user.click(screen.getByRole('link', { name: 'other' }))
    expect(await screen.findByLabelText('Objective')).toHaveValue(b)
  })
})
