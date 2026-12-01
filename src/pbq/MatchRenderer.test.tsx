import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

/** jsdom has no layout: stack the zones 200px apart so arrow moves and drags reach them. */
function mockLayout() {
  const tops: Record<string, number> = { __pool__: 0, physical: 200, technical: 400 }
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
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
}

const live = () => document.querySelector('[aria-live]') as HTMLElement

const tick = (ms = 0) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })

async function keyboardPickUp(chip: HTMLElement) {
  chip.focus()
  fireEvent.keyDown(chip, { code: 'Space', key: ' ' })
  // dnd-kit attaches its document listeners on the next tick.
  await tick(20)
}

async function arrowDown(times: number) {
  for (let i = 0; i < times; i++) {
    fireEvent.keyDown(document, { code: 'ArrowDown', key: 'ArrowDown' })
    await tick()
  }
}

describe('MatchRenderer keyboard drag', () => {
  let spy: ReturnType<typeof mockLayout>
  beforeEach(() => {
    spy = mockLayout()
  })
  afterEach(() => spy.mockRestore())

  it('picks up with Space, moves with arrows and drops on a target', async () => {
    render(<Harness />)
    await keyboardPickUp(screen.getByRole('button', { name: 'Door lock' }))
    await arrowDown(8)
    fireEvent.keyDown(document, { code: 'Space', key: ' ' })
    await waitFor(() => expect(state()).toEqual({ lock: 'physical' }))
  })

  it('Escape cancels the drag and leaves the item where it was', async () => {
    render(<Harness />)
    await keyboardPickUp(screen.getByRole('button', { name: 'Door lock' }))
    await arrowDown(8)
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await tick(80) // dnd-kit swallows clicks for 50 ms after a pointer drag
    expect(state()).toEqual({})
    expect(within(zone('Pool')).getByRole('button', { name: 'Door lock' })).toBeInTheDocument()
  })

  it('a click right after a keyboard pick-up does not toggle selection', async () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    await keyboardPickUp(chip)
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: /^Place Door lock/ })).toBeNull()
  })

  async function mouseDrag(chip: HTMLElement, toY: number) {
    fireEvent.mouseDown(chip, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.mouseMove(document, { clientX: 10, clientY: toY - 10 })
    await tick()
    fireEvent.mouseMove(document, { clientX: 10, clientY: toY })
    await tick()
    fireEvent.mouseUp(document, { clientX: 10, clientY: toY })
    await tick(80) // dnd-kit swallows clicks for 50 ms after a pointer drag
  }

  it('a mouse drag onto a target places the item', async () => {
    render(<Harness />)
    await mouseDrag(screen.getByRole('button', { name: 'Door lock' }), 240)
    expect(state()).toEqual({ lock: 'physical' })
  })

  it('a mouse drag released outside every zone changes nothing', async () => {
    render(<Harness />)
    // y=175 is the gap between the pool (0-150) and Physical (200-350).
    await mouseDrag(screen.getByRole('button', { name: 'Door lock' }), 175)
    expect(state()).toEqual({})
    expect(within(zone('Pool')).getByRole('button', { name: 'Door lock' })).toBeInTheDocument()
  })

  it('ignores one click after a drag, then selects normally', async () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    await keyboardPickUp(chip)
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await tick(80) // dnd-kit swallows clicks for 50 ms after a pointer drag
    fireEvent.click(chip) // the click that follows the drag
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('a stale flag from a drag with no click does not eat the next real tap', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await mouseDrag(screen.getByRole('button', { name: 'Door lock' }), 175)
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    expect(screen.getByRole('button', { name: 'Fence' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('MatchRenderer focus after a move', () => {
  it('moves focus to the chip in its new zone after tap-to-place and Return to pool', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Place Fence in Physical' }))
    const placed = within(zone('Physical')).getByRole('button', { name: 'Fence' })
    expect(placed).toHaveFocus()
    await user.click(placed)
    await user.click(screen.getByRole('button', { name: 'Return Fence to the pool' }))
    expect(within(zone('Pool')).getByRole('button', { name: 'Fence' })).toHaveFocus()
  })

  it('moves focus to the chip after a keyboard drop', async () => {
    const spy = mockLayout()
    render(<Harness />)
    await keyboardPickUp(screen.getByRole('button', { name: 'Door lock' }))
    await arrowDown(8)
    fireEvent.keyDown(document, { code: 'Space', key: ' ' })
    await waitFor(() => expect(state()).toEqual({ lock: 'physical' }))
    await tick(50)
    expect(within(zone('Physical')).getByRole('button', { name: 'Door lock' })).toHaveFocus()
    spy.mockRestore()
  })
})

describe('MatchRenderer click guard', () => {
  let spy: ReturnType<typeof mockLayout>
  beforeEach(() => {
    spy = mockLayout()
  })
  afterEach(() => spy.mockRestore())

  it('never swallows a click when no drag came before it (an AT click)', () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('swallows exactly one click after a drag, however long it takes', async () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    await keyboardPickUp(chip)
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await tick(600) // no time window
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('a fresh pointerdown or keydown clears a stale flag', async () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    await keyboardPickUp(chip)
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await tick(10)
    fireEvent.keyDown(document, { code: 'Tab', key: 'Tab' })
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('swallows the click that follows a keyboard Space drop', async () => {
    render(<Harness />)
    await keyboardPickUp(screen.getByRole('button', { name: 'Door lock' }))
    await arrowDown(8)
    fireEvent.keyDown(document, { code: 'Space', key: ' ' })
    await waitFor(() => expect(state()).toEqual({ lock: 'physical' }))
    const moved = within(zone('Physical')).getByRole('button', { name: 'Door lock' })
    fireEvent.keyUp(moved, { code: 'Space', key: ' ' })
    fireEvent.click(moved) // the click that comes with the key release
    expect(moved).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: /^Return Door lock/ })).toBeNull()
  })

  it('a fresh pointerdown also clears a stale flag', async () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    await keyboardPickUp(chip)
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await tick(10)
    fireEvent.pointerDown(chip)
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('MatchRenderer back-to-back updates', () => {
  it('keeps both placements when onChange has not re-rendered yet', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <MatchRenderer
        pbq={matchFixture}
        response={{ placements: {} }}
        onChange={onChange}
        disabled={false}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Door lock' }))
    await user.click(screen.getByRole('button', { name: 'Place Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Fence' }))
    await user.click(screen.getByRole('button', { name: 'Place Fence in Physical' }))
    expect(onChange).toHaveBeenLastCalledWith({
      placements: { lock: 'physical', fence: 'physical' },
    })
  })
})

describe('MatchRenderer disabled', () => {
  it('chips neither select nor drag after submit', async () => {
    const user = userEvent.setup()
    render(<Harness submitted />)
    const chip = screen.getByRole('button', { name: 'Door lock' })
    expect(chip).not.toHaveAttribute('aria-pressed')
    await user.click(chip)
    expect(screen.queryByRole('button', { name: /^Place / })).toBeNull()
    chip.focus()
    fireEvent.keyDown(chip, { code: 'Space', key: ' ' })
    await tick(10)
    expect(live()).not.toHaveTextContent(/Picked up/)
    expect(state()).toEqual({})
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
