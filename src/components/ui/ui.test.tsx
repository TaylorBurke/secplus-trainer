import { render, screen } from '@testing-library/react'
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
