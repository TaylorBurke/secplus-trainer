import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { OrderingPbq } from '../lib/content/schema'
import { scorers, type PbqResponse, type PbqScore } from '../lib/pbq'
import { orderingFixture } from '../lib/pbq/testing'
import { OrderingRenderer } from './OrderingRenderer'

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

  it('ignores moving the first item up and the last item down', async () => {
    const user = userEvent.setup()
    const seen: string[][] = []
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} onResponse={(r) => seen.push(r.order)} />)
    await user.click(screen.getByRole('button', { name: 'Move Alpha up' }))
    await user.click(screen.getByRole('button', { name: 'Move Charlie down' }))
    expect(seen).toEqual([])
    expect(screen.getByRole('button', { name: 'Move Alpha up' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('reorders from the keyboard: Tab to a move button, Enter or Space to press it', async () => {
    const user = userEvent.setup()
    render(<Harness pbq={fullPbq} start={['a', 'b', 'c']} />)
    screen.getByRole('button', { name: 'Drag Alpha' }).focus()
    await user.tab() // number and label are not focusable: next stop is Move Alpha up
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
    const btn = screen.getByRole('button', { name: 'Move Bravo down' })
    await user.click(btn)
    expect(screen.getByRole('button', { name: 'Move Bravo down' })).toHaveFocus()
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
