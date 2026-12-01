import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { openProgressStore } from '../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { Quiz } from '../pages'

let store: ProgressStore
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'quiz-route' })
})
afterEach(() => store.close())

describe('Quiz route', () => {
  it('starts a session when in-app navigation reaches a start link', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true) // leaving a running quiz asks first
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/quiz']}>
        <ProgressStoreProvider store={store}>
          <Link to="/quiz?mode=all&n=10&start=1">go</Link>
          <Link to="/quiz?mode=weak&n=10&start=1">weak</Link>
          <Routes>
            <Route path="/quiz" element={<Quiz />} />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'go' }))
    expect(await screen.findByText(/Question 1 of 10/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start quiz' })).not.toBeInTheDocument()
    // A second link replaces the running session instead of being ignored.
    await user.click(screen.getByRole('link', { name: 'weak' }))
    expect(await screen.findByText('No questions match')).toBeInTheDocument()
  })
})
