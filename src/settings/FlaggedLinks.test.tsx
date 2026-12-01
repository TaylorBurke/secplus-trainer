import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { content } from '../lib/content/loader'
import { openProgressStore } from '../lib/store'
import { Cards, Quiz } from '../pages'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { FlaggedSection } from './FlaggedSection'

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'flagged-links' })
})
afterEach(() => store.close())

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/settings']}>
      <ProgressStoreProvider store={store}>
        <Routes>
          <Route path="/settings" element={<FlaggedSection />} />
          <Route path="/quiz" element={<Quiz />} />
          <Route path="/cards" element={<Cards />} />
        </Routes>
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
}

describe('flag objective links open the preselected page', () => {
  it('a question flag opens the quiz setup on its objective', async () => {
    // Pick an objective other than the first, so a default selection can't pass by luck.
    const q = content.questions.find((x) => !x.id.startsWith('q-1.1-'))!
    await store.saveFlag(q.id, { reason: 'typo' })
    const user = userEvent.setup()
    renderApp()
    await user.click(
      await screen.findByRole('link', { name: `Objective ${q.objective} for ${q.id}` }),
    )
    expect(await screen.findByRole('radio', { name: /By objective/ })).toBeChecked()
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Objective' })).toHaveValue(q.objective),
    )
  })

  it('a card flag opens the cards page on its objective', async () => {
    const c = content.cards.find((x) => x.objective !== content.cards[0].objective)!
    await store.saveFlag(c.id, { reason: 'unclear' })
    const user = userEvent.setup()
    renderApp()
    await user.click(
      await screen.findByRole('link', { name: `Objective ${c.objective} for ${c.id}` }),
    )
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Objective' })).toHaveValue(c.objective),
    )
  })
})
