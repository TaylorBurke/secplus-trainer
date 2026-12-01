import { cleanup, render, screen } from '@testing-library/react'
import { Badge, Button, Card, EmptyState, ProgressBar } from '.'

describe('ui primitives', () => {
  it('Button renders as a button and defaults to type=button', () => {
    render(<Button>Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'button')
  })

  it('Button supports disabled', () => {
    render(<Button disabled>Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled()
  })

  it('Card renders children', () => {
    render(<Card>Inside</Card>)
    expect(screen.getByText('Inside')).toBeInTheDocument()
  })

  it('Badge renders text', () => {
    render(<Badge tone="success">Done</Badge>)
    expect(screen.getByText('Done')).toBeInTheDocument()
  })

  it('ProgressBar exposes value and clamps', () => {
    const { rerender } = render(<ProgressBar value={30} label="Coverage" />)
    expect(screen.getByRole('progressbar', { name: 'Coverage' })).toHaveAttribute(
      'aria-valuenow',
      '30',
    )
    rerender(<ProgressBar value={500} max={100} label="Coverage" />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  })

  it('ProgressBar clamps below zero and sets the fill width', () => {
    render(<ProgressBar value={-5} label="P" />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
    cleanup()
    const { container } = render(<ProgressBar value={25} max={50} label="P" />)
    expect(container.querySelector<HTMLElement>('[role=progressbar] > div')!.style.width).toBe(
      '50%',
    )
  })

  it.each([
    ['max=0', 5, 0],
    ['NaN value', NaN, 100],
    ['NaN max', 5, NaN],
    ['Infinity max', 5, Infinity],
  ])('ProgressBar treats %s as 0% with valid aria values', (_n, value, max) => {
    const { container } = render(<ProgressBar value={value} max={max} label="P" />)
    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('aria-valuenow', '0')
    expect(Number(bar.getAttribute('aria-valuemax'))).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(Number(bar.getAttribute('aria-valuemax')))).toBe(true)
    expect(container.querySelector<HTMLElement>('[role=progressbar] > div')!.style.width).toBe('0%')
  })

  it('EmptyState shows title, description and action', () => {
    render(
      <EmptyState
        title="Nothing yet"
        description="Start a quiz."
        action={<Button>Start</Button>}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Nothing yet' })).toBeInTheDocument()
    expect(screen.getByText('Start a quiz.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument()
  })
})
