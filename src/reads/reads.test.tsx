import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Read } from '../lib/content'
import { openProgressStore } from '../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { ReaderPage } from './ReaderPage'
import { ReadsPage } from './ReadsPage'
import { TodayRead } from './TodayRead'

const { requestSync } = vi.hoisted(() => ({ requestSync: vi.fn() }))
vi.mock('../sync', () => ({ requestSync }))

const NOW = new Date(2026, 11, 3, 12).getTime()

const check = (prompt: string): Read['check'][number] => ({
  prompt,
  options: ['Right', 'Wrong', 'Also wrong'],
  answer: 0,
  explanation: `Because ${prompt}`,
})

function read(id: string, extra: Partial<Read> = {}): Read {
  return {
    id,
    title: `Title ${id}`,
    summary: `Summary ${id}`,
    objectives: ['1.1'],
    body: [{ type: 'paragraph', text: `Body of ${id}.` }],
    check: [check('first'), check('second')],
    reveal: { kind: 'fictional' },
    ...extra,
  }
}

const standalone = read('read-001', {
  title: 'The invoice',
  summary: 'An urgent payment request.',
  body: [
    { type: 'paragraph', text: 'It was **business email compromise** all along.' },
    { type: 'heading', text: 'What went wrong' },
    { type: 'list', items: ['One', 'Two'], ordered: true },
    { type: 'callout', label: 'Exam tip', text: 'Verify out of band.' },
  ],
  reveal: {
    kind: 'real',
    incident: 'Secret Corp breach (2020)',
    text: 'This was **Secret Corp**.',
    sources: [{ label: 'The report', url: 'https://example.com/report' }],
  },
})
const part1 = read('read-002', {
  title: 'Night one',
  objectives: ['4.8', '2.4'],
  series: { id: 'night', title: 'Night shift', part: 1 },
})
const part2 = read('read-003', {
  title: 'Night two',
  series: { id: 'night', title: 'Night shift', part: 2 },
})
const reads = [standalone, part1, part2]

let store: ProgressStore
beforeEach(async () => {
  requestSync.mockClear()
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'reads-ui', now: () => NOW })
})
afterEach(() => store.close())

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname + l.search}</p>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ProgressStoreProvider store={store}>
        <Routes>
          <Route path="/reads" element={<ReadsPage reads={reads} now={NOW} />} />
          <Route path="/reads/:id" element={<ReaderFromRoute />} />
          <Route path="/" element={<TodayRead now={NOW} reads={reads} />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
}

function ReaderFromRoute() {
  const id = useLocation().pathname.split('/').pop()!
  return <ReaderPage id={id} reads={reads} quizzable={new Set(['4.8'])} />
}

const titles = () => screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent)

describe('ReadsPage', () => {
  it("lists every read with series position and marks today's read", async () => {
    renderAt('/reads')
    expect(await screen.findByText(/3 reads shown · 0 of 3 finished/)).toBeInTheDocument()
    expect(titles()).toEqual(['The invoice', 'Night one', 'Night two'])
    expect(screen.getAllByText('Night shift · Part 2 of 2')).toHaveLength(1)
    const first = screen.getByRole('link', { name: 'The invoice' }).closest('li')!
    expect(within(first).getByText("Today's read")).toBeInTheDocument()
  })

  it('searches and keeps the query in the URL', async () => {
    const user = userEvent.setup()
    renderAt('/reads')
    await screen.findByText(/3 reads shown/)
    await user.type(screen.getByRole('searchbox', { name: 'Search reads' }), 'night two')
    expect(titles()).toEqual(['Night two'])
    expect(screen.getByTestId('where')).toHaveTextContent('/reads?q=night+two')
    await user.clear(screen.getByRole('searchbox'))
    await user.type(screen.getByRole('searchbox'), 'zebra')
    expect(screen.getByText('No reads match')).toBeInTheDocument()
  })

  it('does not find a real read by the name in its reveal', async () => {
    renderAt('/reads?q=secret')
    expect(await screen.findByText('No reads match')).toBeInTheDocument()
  })

  it('filters by unread and favourites, and stars a read', async () => {
    const user = userEvent.setup()
    await store.setReadDone('read-001', true)
    renderAt('/reads')
    await screen.findByText(/3 reads shown · 1 of 3 finished/)

    await user.click(screen.getByRole('button', { name: 'Unread' }))
    expect(titles()).toEqual(['Night one', 'Night two'])
    expect(screen.getByTestId('where')).toHaveTextContent('/reads?show=unread')

    await user.click(screen.getByRole('button', { name: 'Favourites' }))
    expect(screen.getByText('No favourites yet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'All' }))
    const star = screen.getByRole('button', { name: 'Favourite: Night two' })
    expect(star).toHaveAttribute('aria-pressed', 'false')
    await user.click(star)
    await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'true'))
    expect((await store.get('favourites', 'read-003'))?.favourite).toBe(true)
    expect(requestSync).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Favourites' }))
    expect(titles()).toEqual(['Night two'])
  })

  it('ignores an unknown filter in the URL', async () => {
    renderAt('/reads?show=bogus')
    expect(await screen.findByText(/3 reads shown/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('ReaderPage', () => {
  it('renders the body with bold text, lists and callouts', async () => {
    renderAt('/reads/read-001')
    expect(await screen.findByRole('heading', { level: 1, name: 'The invoice' })).toHaveFocus()
    expect(screen.getByText('business email compromise').tagName).toBe('STRONG')
    expect(screen.getByRole('heading', { level: 2, name: 'What went wrong' })).toBeInTheDocument()
    expect(screen.getByRole('list').tagName).toBe('OL')
    expect(screen.getByText('Exam tip')).toBeInTheDocument()
    expect(screen.getByText('1 min read')).toBeInTheDocument()
  })

  it('reveals a real incident only after the check, and marks the read finished', async () => {
    const user = userEvent.setup()
    renderAt('/reads/read-001')
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText('Secret Corp breach (2020)')).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('radio', { name: 'Right' })[0])
    expect(screen.getByText('Correct')).toBeInTheDocument()
    expect(screen.getByText('Because first')).toBeInTheDocument()
    expect(screen.queryByText('Secret Corp breach (2020)')).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('radio', { name: 'Wrong' })[1])
    expect(screen.getByText('Not quite')).toBeInTheDocument()
    expect(await screen.findByText(/1 of 2\. Good effort/)).toBeInTheDocument()
    expect(screen.getByText('Secret Corp breach (2020)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'The report' })).toHaveAttribute(
      'href',
      'https://example.com/report',
    )
    // Answers lock after the first pick.
    // (The right option's name now includes its "Answer" badge.)
    expect(screen.getAllByRole('radio', { name: /^Right/ })[1]).toBeDisabled()

    await waitFor(async () =>
      expect((await store.get('readProgress', 'read-001'))?.readAt).toBe(NOW),
    )
    await waitFor(() => expect(requestSync).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('link', { name: 'Back to reads' })).toBeInTheDocument()
    // 1.1 has no questions in this test, so there is no practice link.
    expect(screen.queryByRole('link', { name: /Practise/ })).not.toBeInTheDocument()
  })

  it('offers the next part and a practice quiz after a series part', async () => {
    const user = userEvent.setup()
    renderAt('/reads/read-002')
    expect(await screen.findByText('Night shift · Part 1 of 2')).toBeInTheDocument()
    for (const radio of screen.getAllByRole('radio', { name: 'Right' })) await user.click(radio)
    expect(await screen.findByText('2 of 2. Nice work!')).toBeInTheDocument()
    expect(screen.getByText('Fictional')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Practise objective 4.8' })).toHaveAttribute(
      'href',
      '/quiz?mode=objective&objective=4.8&n=10&start=1',
    )
    await user.click(screen.getByRole('link', { name: 'Continue: Part 2' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Night two' })).toHaveFocus()
    // The new part starts with a fresh check.
    expect(screen.queryByText(/of 2\./)).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: 'Right' })[0]).toBeEnabled()
  })

  it('shows when a read was finished and marks it unread, restarting the check', async () => {
    const user = userEvent.setup()
    await store.setReadDone('read-003', true)
    renderAt('/reads/read-003')
    expect(await screen.findByText(/^Read /)).toBeInTheDocument()
    for (const radio of screen.getAllByRole('radio', { name: 'Right' })) await user.click(radio)
    expect(await screen.findByText('2 of 2. Nice work!')).toBeInTheDocument()
    requestSync.mockClear()
    await user.click(screen.getByRole('button', { name: 'Mark as unread' }))
    await waitFor(async () =>
      expect((await store.get('readProgress', 'read-003'))?.readAt).toBeNull(),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Mark as unread' })).not.toBeInTheDocument(),
    )
    expect(requestSync).toHaveBeenCalled()
    expect(screen.queryByText(/of 2\./)).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: 'Right' })[0]).toBeEnabled()
    expect(screen.getAllByRole('radio', { name: 'Right' })[0]).not.toBeChecked()
  })

  it('shows a not-found page for an unknown read', () => {
    renderAt('/reads/read-999')
    expect(screen.getByRole('heading', { level: 1, name: 'Read not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All reads' })).toHaveAttribute('href', '/reads')
  })
})

describe('TodayRead', () => {
  it('suggests the first unread read', async () => {
    renderAt('/')
    expect(await screen.findByText('The invoice')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start reading' })).toHaveAttribute(
      'href',
      '/reads/read-001',
    )
  })

  it('shows done for today with the next read once one is finished today', async () => {
    await store.setReadDone('read-001', true, NOW - 60_000)
    renderAt('/')
    expect(await screen.findByText('Done for today')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Read another: Night one' })).toHaveAttribute(
      'href',
      '/reads/read-002',
    )
  })

  it('shows the series position of a suggested part', async () => {
    await store.setReadDone('read-001', true, NOW - 2 * 24 * 60 * 60 * 1000)
    renderAt('/')
    expect(await screen.findByText('Night shift · Part 1 of 2')).toBeInTheDocument()
  })
})
