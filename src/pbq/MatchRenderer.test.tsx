import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { MatchPbq } from '../lib/content/schema'
import { initialResponses, scorers, type PbqScore } from '../lib/pbq'
import { matchFixture } from '../lib/pbq/testing'
import { MatchRenderer } from './MatchRenderer'

function Harness({
  pbq = matchFixture,
  submitted = false,
}: {
  pbq?: MatchPbq
  submitted?: boolean
}) {
  const [response, setResponse] = useState(initialResponses.match(pbq, Math.random))
  const score: PbqScore | undefined = submitted ? scorers.match(pbq, response) : undefined
  return (
    <>
      <MatchRenderer
        pbq={pbq}
        response={response}
        onChange={setResponse}
        disabled={submitted}
        score={score}
      />
      <output data-testid="state">{JSON.stringify(response.placements)}</output>
    </>
  )
}

const zone = (name: string) => screen.getByRole('region', { name })
const state = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}')

describe('MatchRenderer click-to-place', () => {
  it('starts with every item in the pool', () => {
    render(<Harness />)
    const pool = within(zone('Pool'))
    for (const label of ['Door lock', 'Fence', 'Access control list', 'Coffee machine']) {
      expect(pool.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('selects an item, then places it on a target', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Door lock' }))
    expect(screen.getByRole('button', { name: 'Door lock' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Place Door lock in Physical' }))
    expect(within(zone('Physical')).getByRole('button', { name: 'Door lock' })).toBeInTheDocument()
    expect(within(zone('Pool')).queryByRole('button', { name: 'Door lock' })).toBeNull()
    expect(state()).toEqual({ lock: 'physical' })
  })

  it('returns a placed item to the pool', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Place Fence in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Return Fence to the pool' }))
    expect(within(zone('Pool')).getByRole('button', { name: 'Fence' })).toBeInTheDocument()
  })

  it('deselects on a second tap', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    expect(screen.queryByRole('button', { name: /^Place Fence/ })).toBeNull()
  })

  it('sends the occupant back when a single-slot target is taken', async () => {
    const user = userEvent.setup()
    const single: MatchPbq = {
      ...matchFixture,
      payload: { ...matchFixture.payload, allowMultiplePerTarget: false },
    }
    render(<Harness pbq={single} />)
    await user.click(screen.getByRole('button', { name: 'Door lock' }))
    await user.click(screen.getByRole('button', { name: 'Place Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Place Fence in Physical' }))
    expect(within(zone('Physical')).getAllByRole('button')).toHaveLength(1)
    expect(within(zone('Physical')).getByRole('button', { name: 'Fence' })).toBeInTheDocument()
    expect(within(zone('Pool')).getByRole('button', { name: 'Door lock' })).toBeInTheDocument()
  })
})

describe('MatchRenderer keyboard drag', () => {
  it('picks up with Space, moves with arrows and drops on a target', async () => {
    // jsdom has no layout: stack the zones 200px apart so arrow moves reach them.
    const tops: Record<string, number> = { pool: 0, physical: 200, technical: 400 }
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const z = this.getAttribute('data-zone')
      const top = z ? (tops[z] ?? 0) : 0
      const h = z ? 150 : 40
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 300,
        bottom: top + h,
        width: 300,
        height: h,
        toJSON: () => ({}),
      }
    })
    try {
      render(<Harness />)
      const chip = screen.getByRole('button', { name: 'Door lock' })
      chip.focus()
      fireEvent.keyDown(chip, { code: 'Space', key: ' ' })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
      for (let i = 0; i < 8; i++) {
        fireEvent.keyDown(document, { code: 'ArrowDown', key: 'ArrowDown' })
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0))
        })
      }
      fireEvent.keyDown(document, { code: 'Space', key: ' ' })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
      expect(state()).toEqual({ lock: 'physical' })
    } finally {
      spy.mockRestore()
    }
  })
})

describe('MatchRenderer after submit', () => {
  it('marks right, wrong and left-out items', () => {
    const pbq = matchFixture
    function Done() {
      const response = { placements: { lock: 'physical', fence: 'technical' } }
      return (
        <MatchRenderer
          pbq={pbq}
          response={response}
          onChange={() => {}}
          disabled
          score={scorers.match(pbq, response)}
        />
      )
    }
    render(<Done />)
    // lock right, fence wrong, acl left out (wrong), coffee left out (right: distractor)
    expect(within(zone('Physical')).getByText('Correct')).toBeInTheDocument()
    expect(within(zone('Technical')).getByText('Incorrect')).toBeInTheDocument()
    const pool = within(zone('Pool'))
    expect(pool.getByText('Incorrect (left out)')).toBeInTheDocument()
    expect(pool.getByText('Correct')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Place / })).toBeNull()
  })
})
