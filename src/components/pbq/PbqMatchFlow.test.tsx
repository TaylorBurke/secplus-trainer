import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { PbqSchema, type MatchPbq } from '../../lib/content/schema'
import type { Domain } from '../../lib/content'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { PbqPage } from './PbqPage'

vi.mock('../../sync', () => ({ requestSync: vi.fn() }))

const modules = import.meta.glob<unknown>('/content/pbqs/pbq-match-001.json', {
  eager: true,
  import: 'default',
})
const seed = PbqSchema.parse(Object.values(modules)[0]) as MatchPbq

const domains: Domain[] = [
  {
    id: '1',
    title: 'General Security Concepts',
    weight: 100,
    objectives: [{ id: seed.objective, title: 'Compare security controls', topics: ['Controls'] }],
  },
]

let store: ProgressStore
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'pbq-match-flow' })
})
afterEach(() => store.close())

describe('seed match PBQ through the real registry', () => {
  it('opens, places items by tap, submits and shows the score', async () => {
    const user = userEvent.setup()
    render(
      <ProgressStoreProvider store={store}>
        <PbqPage pbqs={[seed]} domains={domains} />
      </ProgressStoreProvider>,
    )
    await user.click(await screen.findByRole('button', { name: `Start: ${seed.prompt}` }))
    await screen.findByRole('heading', { name: seed.prompt })

    // Place every item on its solution target except the last, which stays in the pool.
    const items = seed.payload.items
    const targetLabel = new Map(seed.payload.targets.map((t) => [t.id, t.label]))
    for (const item of items.slice(0, -1)) {
      const to = seed.solution.placements[item.id]!
      await user.click(screen.getByRole('button', { name: item.label }))
      await user.click(
        screen.getByRole('button', { name: `Place ${item.label} in ${targetLabel.get(to)}` }),
      )
    }
    const total = items.length
    await user.click(screen.getByRole('button', { name: 'Submit' }))

    expect(await screen.findByTestId('pbq-score')).toHaveTextContent(
      `You scored ${total - 1} of ${total}`,
    )
    expect(await screen.findByText('Saved to your progress.')).toBeInTheDocument()
    const rows = within(screen.getByRole('list', { name: 'Score breakdown' })).getAllByRole(
      'listitem',
    )
    expect(rows).toHaveLength(total)
    expect(rows.filter((r) => within(r).queryByText('Incorrect'))).toHaveLength(1)
    // Placed items are locked after submit.
    expect(screen.queryByRole('button', { name: /^Place / })).toBeNull()
  })
})
