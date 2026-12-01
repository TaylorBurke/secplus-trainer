import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { OrderingPbq } from '../lib/content/schema'
import { scorers, type PbqResponse, type PbqScore } from '../lib/pbq'
import { orderingFixture } from '../lib/pbq/testing'
import { OrderingRenderer } from './OrderingRenderer'
import { reorderOnDrop } from './reorder'
import { pbqRegistry } from './registry'
import { PbqSchema } from '../lib/content/schema'
import ordering1 from '../../content/pbqs/pbq-ordering-001.json'
import ordering2 from '../../content/pbqs/pbq-ordering-002.json'

const fullPbq: OrderingPbq = {
  ...orderingFixture,
  payload: {
    items: [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Bravo' },
      { id: 'c', label: 'Charlie' },
    ],
  },
  solution: { order: ['a', 'b', 'c'] },
}

/** Holds the response like the shell does and shows the score once submitted. */
function Harness({
  pbq,
  start,
  submitted = false,
  onResponse,
}: {
  pbq: OrderingPbq
  start: string[]
  submitted?: boolean
  onResponse?: (r: PbqResponse<'ordering'>) => void
}) {
  const [response, setResponse] = useState<PbqResponse<'ordering'>>({ order: start })
  const score: PbqScore | undefined = submitted ? scorers.ordering(pbq, response) : undefined
  return (
    <OrderingRenderer
      pbq={pbq}
      response={response}
      onChange={(r) => {
        setResponse(r)
        onResponse?.(r)
      }}
      disabled={submitted}
      score={score}
    />
  )
}

const listLabels = () =>
  within(screen.getByRole('list', { name: 'Your order' }))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('span.flex-1')?.textContent)

describe('OrderingRenderer, full variant', () => {
  it('lists every item in the response order', () => {
    render(<Harness pbq={fullPbq} start={['c', 'a', 'b']} />)
    expect(listLabels()).toEqual(['Charlie', 'Alpha', 'Bravo'])
    expect(screen.queryByText('Available steps')).not.toBeInTheDocument()
  })

  it('reorders with the move buttons', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    await user.click(screen.getByRole('button', { name: 'Move Charlie up' }))
    expect(listLabels()).toEqual(['Alpha', 'Charlie', 'Bravo'])
    await user.click(screen.getByRole('button', { name: 'Move Alpha down' }))
    expect(listLabels()).toEqual(['Charlie', 'Alpha', 'Bravo'])
  })

  it('disables moving the first item up and the last item down', () => {
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    expect(screen.getByRole('button', { name: 'Move Alpha up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Charlie down' })).toBeDisabled()
  })

  it('reorders from the keyboard: Tab to a move button, Enter or Space to press it', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    screen.getByRole('button', { name: 'Drag Alpha' }).focus()
    // Alpha is first, so its Move up is disabled and skipped in the tab order.
    await user.tab()
    expect(screen.getByRole('button', { name: 'Move Alpha down' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(listLabels()).toEqual(['Bravo', 'Alpha', 'Charlie'])
    await user.keyboard(' ')
    expect(listLabels()).toEqual(['Bravo', 'Charlie', 'Alpha'])
  })

  it('exposes the drag handle as a keyboard-focusable sortable control', () => {
    // dnd-kit's own Space/arrow lift needs real layout (jsdom has none), so the
    // drag path is checked in a real browser; here we check the handle wiring.
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    const handle = screen.getByRole('button', { name: 'Drag Alpha' })
    handle.focus()
    expect(handle).toHaveFocus()
    expect(handle).toHaveAttribute('aria-roledescription', 'sortable')
  })

  it('keeps focus on a move button after it is used', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    await user.click(screen.getByRole('button', { name: 'Move Alpha down' }))
    expect(screen.getByRole('button', { name: 'Move Alpha down' })).toHaveFocus()
  })

  it('is read-only after submit and marks each position', () => {
    render(<Harness pbq={fullPbq} start={['a', 'c', 'b']} submitted />)
    expect(screen.queryByRole('button', { name: /Move/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Drag/ })).not.toBeInTheDocument()
    const rows = within(screen.getByRole('list', { name: 'Your order' })).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Correct')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Incorrect')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Incorrect')).toBeInTheDocument()
    const solution = within(screen.getByRole('list', { name: 'Correct order' })).getAllByRole(
      'listitem',
    )
    expect(solution.map((li) => li.textContent)).toEqual(['1.Alpha', '2.Bravo', '3.Charlie'])
  })
})

describe('OrderingRenderer, pick variant', () => {
  it('starts empty and offers every item in the pool', () => {
    render(<Harness pbq={orderingFixture} start={[]} />)
    expect(screen.getByText('Nothing chosen yet.')).toBeInTheDocument()
    expect(screen.getByText('Choose 3 to include. 0 of 3 chosen.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Add / })).toHaveLength(4)
  })

  it('adds items to the order, removes them, and caps at pick', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={orderingFixture} start={[]} />)
    await user.click(screen.getByRole('button', { name: 'Add Alert on deviations' }))
    await user.click(screen.getByRole('button', { name: 'Add Collect the logs' }))
    await user.click(screen.getByRole('button', { name: 'Add Ignore warnings' }))
    expect(listLabels()).toEqual(['Alert on deviations', 'Collect the logs', 'Ignore warnings'])
    // Full: the remaining Add button is disabled.
    expect(screen.getByRole('button', { name: 'Add Establish a baseline' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Remove Ignore warnings' }))
    expect(listLabels()).toEqual(['Alert on deviations', 'Collect the logs'])
    expect(screen.getByRole('button', { name: 'Add Ignore warnings' })).toBeEnabled()
  })

  it('reorders picked items with the move buttons', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={orderingFixture} start={['alert', 'collect', 'baseline']} />)
    await user.click(screen.getByRole('button', { name: 'Move Alert on deviations down' }))
    expect(listLabels()).toEqual([
      'Collect the logs',
      'Alert on deviations',
      'Establish a baseline',
    ])
  })

  it('shows per-position results and the correct order after submit', () => {
    render(<Harness pbq={orderingFixture} start={['collect', 'alert', 'ignore']} submitted />)
    expect(screen.queryByText('Available steps')).not.toBeInTheDocument()
    const rows = within(screen.getByRole('list', { name: 'Your order' })).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Correct')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Incorrect')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Incorrect')).toBeInTheDocument()
    expect(
      within(screen.getByRole('list', { name: 'Correct order' })).getAllByRole('listitem'),
    ).toHaveLength(3)
  })
})

describe('focus and edges', () => {
  it('moves focus to the next Add button after adding, and to the heading when the list is full', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={orderingFixture} start={[]} />)
    await user.click(screen.getByRole('button', { name: 'Add Collect the logs' }))
    expect(screen.getByRole('button', { name: 'Add Establish a baseline' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Add Establish a baseline' }))
    await user.click(screen.getByRole('button', { name: 'Add Alert on deviations' }))
    expect(screen.getByRole('heading', { name: 'Your order' })).toHaveFocus()
  })

  it('moves focus to the same-position Remove button after removing', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={orderingFixture} start={['collect', 'baseline', 'alert']} />)
    await user.click(screen.getByRole('button', { name: 'Remove Collect the logs' }))
    expect(screen.getByRole('button', { name: 'Remove Establish a baseline' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Remove Alert on deviations' }))
    expect(screen.getByRole('button', { name: 'Remove Establish a baseline' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Remove Establish a baseline' }))
    expect(screen.getByRole('heading', { name: 'Your order' })).toHaveFocus()
  })

  it('keeps focus in the row when the pressed move button becomes disabled', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    await user.click(screen.getByRole('button', { name: 'Move Bravo up' }))
    expect(screen.getByRole('button', { name: 'Move Bravo up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Bravo down' })).toHaveFocus()
  })
})

describe('reorderOnDrop', () => {
  const order = ['a', 'b', 'c']
  it('moves the dragged item to the target position', () => {
    expect(reorderOnDrop(order, 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(reorderOnDrop(order, 'c', 'a')).toEqual(['c', 'a', 'b'])
  })
  it('does nothing without a target, on itself, or for unknown IDs', () => {
    expect(reorderOnDrop(order, 'a', null)).toBeUndefined()
    expect(reorderOnDrop(order, 'a', undefined)).toBeUndefined()
    expect(reorderOnDrop(order, 'a', 'a')).toBeUndefined()
    expect(reorderOnDrop(order, 'a', 'x')).toBeUndefined()
    expect(reorderOnDrop(order, 'x', 'a')).toBeUndefined()
  })
})

describe('pick variant results', () => {
  it('maps badges by position for a partial selection', () => {
    render(<Harness pbq={orderingFixture} start={['collect', 'baseline']} submitted />)
    const rows = within(screen.getByRole('list', { name: 'Your order' })).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => within(r).queryByText('Correct'))).toBe(true)
  })

  it('marks a right item in the wrong position incorrect', () => {
    render(<Harness pbq={orderingFixture} start={['baseline', 'collect', 'alert']} submitted />)
    const rows = within(screen.getByRole('list', { name: 'Your order' })).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Incorrect')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Incorrect')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Correct')).toBeInTheDocument()
  })
})

describe('registry and seed content', () => {
  it('resolves ordering to OrderingRenderer', () => {
    expect(pbqRegistry.ordering.Renderer).toBe(OrderingRenderer)
    expect(pbqRegistry.ordering.placeholder).toBeUndefined()
  })

  it.each([ordering1, ordering2])('runs a seed PBQ end to end', async (raw) => {
    const pbq = PbqSchema.parse(raw) as OrderingPbq
    const user = userEvent.setup()
    render(<Harness pbq={pbq} start={[]} />)
    // Pick the solution's items in order, then check the score.
    for (const id of pbq.solution.order) {
      const label = pbq.payload.items.find((i) => i.id === id)!.label
      await user.click(screen.getByRole('button', { name: `Add ${label}` }))
    }
    const list = within(screen.getByRole('list', { name: 'Your order' })).getAllByRole('listitem')
    expect(list).toHaveLength(pbq.solution.order.length)
    expect(scorers.ordering(pbq, { order: pbq.solution.order }).earned).toBe(
      pbq.solution.order.length,
    )
  })
})
