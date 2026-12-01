import { fireEvent, render, screen } from '@testing-library/react'
import { useReviewShortcuts } from './useReviewShortcuts'

function Harness({
  revealed,
  onReveal,
  onGrade,
  canReveal,
}: {
  canReveal?: boolean
  revealed: boolean
  onReveal: () => void
  onGrade: (i: number) => void
}) {
  useReviewShortcuts(revealed, { onReveal, onGrade, canReveal })
  return (
    <div>
      <button>Focusable</button>
      <a href="#x">Link</a>
      <input aria-label="Field" />
    </div>
  )
}

function setup(revealed: boolean) {
  const onReveal = vi.fn()
  const onGrade = vi.fn()
  render(<Harness revealed={revealed} onReveal={onReveal} onGrade={onGrade} />)
  return { onReveal, onGrade }
}

describe('useReviewShortcuts', () => {
  it('reveals on Space from the page and claims the key', () => {
    const { onReveal } = setup(false)
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(false) // default prevented
    expect(onReveal).toHaveBeenCalledTimes(1)
  })

  it('does not register Space when the session is done or empty', () => {
    const onReveal = vi.fn()
    render(<Harness revealed={false} onReveal={onReveal} onGrade={vi.fn()} canReveal={false} />)
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true) // not claimed
    expect(onReveal).not.toHaveBeenCalled()
  })

  it('leaves Space to a focused button or link', () => {
    const { onReveal } = setup(false)
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' })
    fireEvent.keyDown(screen.getByRole('link'), { key: ' ' })
    expect(onReveal).not.toHaveBeenCalled()
  })

  it('does not reveal again once the answer is shown', () => {
    const { onReveal } = setup(true)
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(onReveal).not.toHaveBeenCalled()
  })

  it('does not grade while the answer is hidden', () => {
    const { onGrade } = setup(false)
    fireEvent.keyDown(document.body, { key: '1' })
    expect(onGrade).not.toHaveBeenCalled()
  })

  it('grades with 1 to 4 once the answer is shown', () => {
    const { onGrade } = setup(true)
    for (const k of ['1', '2', '3', '4', '5', '0']) fireEvent.keyDown(document.body, { key: k })
    expect(onGrade.mock.calls).toEqual([[0], [1], [2], [3]])
  })

  it('still grades from a focused button', () => {
    const { onGrade } = setup(true)
    fireEvent.keyDown(screen.getByRole('button'), { key: '3' })
    expect(onGrade).toHaveBeenCalledWith(2)
  })

  it.each(['ctrlKey', 'metaKey', 'altKey'])('ignores %s plus a digit', (mod) => {
    const { onGrade } = setup(true)
    fireEvent.keyDown(document.body, { key: '2', [mod]: true })
    expect(onGrade).not.toHaveBeenCalled()
  })

  it('ignores digits typed into an input', () => {
    const { onGrade } = setup(true)
    fireEvent.keyDown(screen.getByLabelText('Field'), { key: '2' })
    expect(onGrade).not.toHaveBeenCalled()
  })

  it('ignores Space typed into an input', () => {
    const { onReveal } = setup(false)
    fireEvent.keyDown(screen.getByLabelText('Field'), { key: ' ' })
    expect(onReveal).not.toHaveBeenCalled()
  })

  it('ignores auto-repeat digits', () => {
    const { onGrade } = setup(true)
    fireEvent.keyDown(document.body, { key: '3', repeat: true })
    expect(onGrade).not.toHaveBeenCalled()
  })
})
