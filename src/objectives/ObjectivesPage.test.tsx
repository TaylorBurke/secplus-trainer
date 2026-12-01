import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryRouter } from 'react-router-dom'
import { openProgressStore } from '../lib/store'
import type { DomainInfo } from '../lib/objectives'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { ObjectivesPage } from './ObjectivesPage'

const domains: DomainInfo[] = [
  {
    id: '1',
    title: 'Concepts',
    weight: 30,
    objectives: [
      { id: '1.1', title: 'Controls', topics: ['Preventive', 'Detective'] },
      { id: '1.2', title: 'Fundamentals', topics: ['CIA'] },
    ],
  },
  {
    id: '2',
    title: 'Threats',
    weight: 70,
    objectives: [{ id: '2.1', title: 'Actors', topics: ['APT'] }],
  },
]
const questions = [
  { id: 'q1', objective: '1.1' },
  { id: 'q2', objective: '1.1' },
  { id: 'q3', objective: '1.2' },
  { id: 'q4', objective: '2.1' },
]
const pbqs = [{ id: 'p1', objective: '2.1' }]
const cards = [
  { id: 'c1', objective: '1.1' },
  { id: 'c2', objective: '1.1' },
  { id: 'c3', objective: '1.2' },
]

let store: ProgressStore
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'objectives-ui' })
})
afterEach(() => store.close())

async function renderPage(qs = questions) {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <ProgressStoreProvider store={store}>
        <ObjectivesPage domains={domains} questions={qs} pbqs={pbqs} cards={cards} />
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
  await screen.findByRole('list', { name: 'Domains' })
  return user
}

const domainButton = (n: string) =>
  screen.getByRole('button', { name: new RegExp(`^Domain ${n}:`) })
const objectiveIds = () =>
  screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent?.slice(0, 3))

describe('ObjectivesPage', () => {
  it('lists every domain collapsed, with weight', async () => {
    await renderPage()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2)
    expect(domainButton('1')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('30% of the exam')).toBeInTheDocument()
    expect(screen.getByText(/Showing 3 objectives in 2 domains/)).toBeInTheDocument()
  })

  it('expands a domain and an objective with figures, topics and actions', async () => {
    await store.answerQuestion('q1', { correct: true })
    await store.answerQuestion('q2', { correct: false })
    const user = await renderPage()
    await user.click(domainButton('1'))
    expect(domainButton('1')).toHaveAttribute('aria-expanded', 'true')
    const obj = screen.getByRole('button', { name: /^1\.1 Controls/ })
    expect(obj).toHaveAttribute('aria-expanded', 'false')
    await user.click(obj)
    const panel = document.getElementById(obj.getAttribute('aria-controls')!)!
    expect(panel).toBeVisible()
    const p = within(panel)
    await waitFor(() => expect(p.getByText('2 / 2')).toBeInTheDocument())
    expect(p.getByText('Accuracy').nextSibling).toHaveTextContent('50%')
    expect(p.getByText('Cards').nextSibling).toHaveTextContent('2')
    expect(p.getByText('PBQs').nextSibling).toHaveTextContent('0')
    expect(p.getByText('Preventive')).toBeInTheDocument()
    expect(p.getByText(/confidence/)).toBeInTheDocument()
    expect(p.getByRole('link', { name: /Quiz this objective/ })).toHaveAttribute(
      'href',
      '/quiz?objective=1.1',
    )
    expect(p.getByRole('link', { name: /Study cards/ })).toHaveAttribute(
      'href',
      '/cards?objective=1.1',
    )
  })

  it('hides Quiz this objective when the objective has no questions', async () => {
    const user = await renderPage(questions.filter((q) => q.objective !== '1.2'))
    await user.click(domainButton('1'))
    const obj = screen.getByRole('button', { name: /^1\.2 Fundamentals/ })
    await user.click(obj)
    const p = within(document.getElementById(obj.getAttribute('aria-controls')!)!)
    expect(p.queryByRole('link', { name: /Quiz this objective/ })).not.toBeInTheDocument()
    expect(p.getByRole('link', { name: /Study cards/ })).toBeInTheDocument()
  })

  it('shows no-attempts accuracy and the PBQ count for an unseen objective', async () => {
    const user = await renderPage()
    await user.click(domainButton('2'))
    const obj = screen.getByRole('button', { name: /^2\.1 Actors/ })
    await user.click(obj)
    const p = within(document.getElementById(obj.getAttribute('aria-controls')!)!)
    expect(p.getByText('No attempts')).toBeInTheDocument()
    expect(p.getByText('PBQs').nextSibling).toHaveTextContent('1')
  })

  it('sorts weakest first and filters unseen', async () => {
    await store.answerQuestion('q1', { correct: true })
    const user = await renderPage()
    await user.click(screen.getByRole('button', { name: 'Expand domains' }))
    await user.selectOptions(screen.getByLabelText('Sort'), 'weakest')
    // 1.1 has progress so it is the strongest; the zero-mastery ones come first.
    expect(objectiveIds()[0]).not.toBe('1.1')
    expect(objectiveIds()).toContain('1.1')
    await user.selectOptions(screen.getByLabelText('Show'), 'unseen')
    expect(objectiveIds().sort()).toEqual(['1.2', '2.1'])
    expect(screen.getByText(/Showing 2 objectives in 2 domains/)).toBeInTheDocument()
  })

  it('shows an empty state when the filter matches nothing', async () => {
    for (const id of ['q1', 'q2', 'q3', 'q4']) await store.answerQuestion(id, { correct: true })
    const user = await renderPage()
    await user.selectOptions(screen.getByLabelText('Show'), 'unseen')
    expect(screen.getByText('No objectives match')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show all objectives' }))
    expect(screen.getByRole('list', { name: 'Domains' })).toBeInTheDocument()
  })

  it('expand and collapse all toggles every domain', async () => {
    const user = await renderPage()
    await user.click(screen.getByRole('button', { name: 'Expand domains' }))
    expect(domainButton('1')).toHaveAttribute('aria-expanded', 'true')
    expect(domainButton('2')).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Collapse domains' }))
    expect(domainButton('2')).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps the expand/collapse button in step with the open domains', async () => {
    const user = await renderPage()
    expect(screen.getByRole('button', { name: 'Expand domains' })).toBeInTheDocument()
    await user.click(domainButton('1'))
    expect(screen.getByRole('button', { name: 'Expand domains' })).toBeInTheDocument()
    await user.click(domainButton('2'))
    expect(screen.getByRole('button', { name: 'Collapse domains' })).toBeInTheDocument()
    await user.click(domainButton('1'))
    expect(screen.getByRole('button', { name: 'Expand domains' })).toBeInTheDocument()
  })

  it('keeps open domains open when sorting', async () => {
    const user = await renderPage()
    await user.click(domainButton('1'))
    await user.selectOptions(screen.getByLabelText('Sort'), 'weakest')
    expect(domainButton('1')).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves objectives with no questions out of the below 60% filter', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ProgressStoreProvider store={store}>
          <ObjectivesPage
            domains={domains}
            questions={questions.filter((q) => q.objective !== '1.2')}
            pbqs={pbqs}
            cards={cards}
          />
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    await screen.findByRole('list', { name: 'Domains' })
    await user.click(screen.getByRole('button', { name: 'Expand domains' }))
    await user.selectOptions(screen.getByLabelText('Show'), 'below60')
    expect(objectiveIds().sort()).toEqual(['1.1', '2.1'])
  })

  it('shows an alert when the store fails', async () => {
    const failing = Promise.reject(new Error('store is broken'))
    failing.catch(() => {})
    render(
      <MemoryRouter>
        <ProgressStoreProvider store={failing}>
          <ObjectivesPage domains={domains} questions={questions} pbqs={pbqs} cards={cards} />
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('store is broken')
  })
})
