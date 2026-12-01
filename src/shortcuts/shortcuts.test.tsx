import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { GlobalShortcuts } from './GlobalShortcuts'
import { isTypingTarget, shouldIgnore } from './guard'
import { useShortcuts } from './useShortcuts'
import type { Shortcut } from './registry'

function Page({ shortcuts, enabled = true }: { shortcuts: Shortcut[]; enabled?: boolean }) {
  useShortcuts('Test page', shortcuts, enabled)
  return (
    <div>
      <button>Focusable</button>
      <input aria-label="Field" />
      <input type="checkbox" aria-label="Box" />
    </div>
  )
}

const sc = (over: Partial<Shortcut> = {}): Shortcut => ({
  keys: ['x'],
  label: 'X',
  description: 'Do x',
  run: () => {},
  ...over,
})

describe('guard', () => {
  it('treats text controls as typing but not checkboxes or buttons', () => {
    const mk = (html: string) => {
      const d = document.createElement('div')
      d.innerHTML = html
      return d.firstElementChild
    }
    expect(isTypingTarget(mk('<input type="text">'))).toBe(true)
    expect(isTypingTarget(mk('<textarea></textarea>'))).toBe(true)
    expect(isTypingTarget(mk('<select></select>'))).toBe(true)
    expect(isTypingTarget(mk('<input type="checkbox">'))).toBe(false)
    expect(isTypingTarget(mk('<input type="radio">'))).toBe(false)
    expect(isTypingTarget(mk('<button></button>'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })

  it('ignores modifiers and composition but allows shift', () => {
    expect(shouldIgnore(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))).toBe(true)
    expect(shouldIgnore(new KeyboardEvent('keydown', { key: 'a', metaKey: true }))).toBe(true)
    expect(shouldIgnore(new KeyboardEvent('keydown', { key: 'a', altKey: true }))).toBe(true)
    expect(shouldIgnore(new KeyboardEvent('keydown', { key: 'a', isComposing: true }))).toBe(true)
    expect(shouldIgnore(new KeyboardEvent('keydown', { key: '?', shiftKey: true }))).toBe(false)
  })
})

describe('useShortcuts dispatch', () => {
  it('runs a matching shortcut, claims the key and passes it through', () => {
    const run = vi.fn()
    render(<Page shortcuts={[sc({ keys: ['1', '2'], run })]} />)
    expect(fireEvent.keyDown(document.body, { key: '2' })).toBe(false)
    expect(run).toHaveBeenCalledWith('2', expect.any(KeyboardEvent))
    fireEvent.keyDown(document.body, { key: '3' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('matches letters in either case', () => {
    const run = vi.fn()
    render(<Page shortcuts={[sc({ keys: ['u'], run })]} />)
    fireEvent.keyDown(document.body, { key: 'U' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('ignores typing targets, modifiers and auto-repeat, but not checkboxes', () => {
    const run = vi.fn()
    render(<Page shortcuts={[sc({ run })]} />)
    fireEvent.keyDown(screen.getByLabelText('Field'), { key: 'x' })
    fireEvent.keyDown(document.body, { key: 'x', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'x', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'x', altKey: true })
    fireEvent.keyDown(document.body, { key: 'x', repeat: true })
    expect(run).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByLabelText('Box'), { key: 'x' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('allows repeat when asked', () => {
    const run = vi.fn()
    render(<Page shortcuts={[sc({ run, repeat: true })]} />)
    fireEvent.keyDown(document.body, { key: 'x', repeat: true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('leaves the key to a focused button when yieldToFocused', () => {
    const run = vi.fn()
    render(<Page shortcuts={[sc({ run, yieldToFocused: true })]} />)
    expect(fireEvent.keyDown(screen.getByRole('button'), { key: 'x' })).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('skips shortcuts whose `when` is false and stops listening when disabled or unmounted', () => {
    const run = vi.fn()
    const { rerender, unmount } = render(<Page shortcuts={[sc({ run, when: false })]} />)
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(run).not.toHaveBeenCalled()
    rerender(<Page shortcuts={[sc({ run })]} />)
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(run).toHaveBeenCalledTimes(1)
    rerender(<Page shortcuts={[sc({ run })]} enabled={false} />)
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(run).toHaveBeenCalledTimes(1)
    rerender(<Page shortcuts={[sc({ run })]} />)
    unmount()
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('uses the latest handler without re-registering', () => {
    const a = vi.fn()
    const b = vi.fn()
    const { rerender } = render(<Page shortcuts={[sc({ run: a })]} />)
    rerender(<Page shortcuts={[sc({ run: b })]} />)
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
  })
})

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <GlobalShortcuts />
      <Page shortcuts={[sc({ keys: ['x'], label: 'X', description: 'Page action' })]} />
      <Where />
    </MemoryRouter>,
  )
}

describe('navigation sequences', () => {
  it.each([
    ['h', '/'],
    ['q', '/quiz'],
    ['c', '/cards'],
    ['p', '/pbq'],
    ['o', '/objectives'],
    ['s', '/settings'],
  ])('g then %s goes to %s', (key, to) => {
    renderApp('/elsewhere')
    fireEvent.keyDown(document.body, { key: 'g' })
    fireEvent.keyDown(document.body, { key })
    expect(screen.getByTestId('where')).toHaveTextContent(to)
  })

  it('does nothing for the second key alone, a wrong second key, or a reversed pair', () => {
    renderApp('/start')
    fireEvent.keyDown(document.body, { key: 'q' })
    fireEvent.keyDown(document.body, { key: 'g' })
    fireEvent.keyDown(document.body, { key: 'z' })
    fireEvent.keyDown(document.body, { key: 'q' })
    expect(screen.getByTestId('where')).toHaveTextContent('/start')
  })

  it('lets the first key through and times the sequence out', () => {
    vi.useFakeTimers()
    try {
      renderApp('/start')
      expect(fireEvent.keyDown(document.body, { key: 'g' })).toBe(true)
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      fireEvent.keyDown(document.body, { key: 'q' })
      expect(screen.getByTestId('where')).toHaveTextContent('/start')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not navigate from a text field, with a modifier, or on a held g', () => {
    renderApp('/start')
    const field = screen.getByLabelText('Field')
    fireEvent.keyDown(field, { key: 'g' })
    fireEvent.keyDown(field, { key: 'q' })
    fireEvent.keyDown(document.body, { key: 'g', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'q' })
    fireEvent.keyDown(document.body, { key: 'g', repeat: true })
    fireEvent.keyDown(document.body, { key: 'q' })
    expect(screen.getByTestId('where')).toHaveTextContent('/start')
  })
})

describe('help overlay', () => {
  it('opens with ?, lists page and global shortcuts, and closes with Escape', async () => {
    const user = userEvent.setup()
    renderApp()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.keyboard('?')
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveTextContent('Test page')
    expect(dialog).toHaveTextContent('Page action')
    expect(dialog).toHaveTextContent('Everywhere')
    expect(dialog).toHaveTextContent('g then q')
    expect(dialog).toHaveTextContent('Go to Quiz')
    expect(dialog).toHaveTextContent('Show this list of shortcuts')
    // Page group comes before the global one.
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings).toEqual(['Test page', 'Everywhere'])

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('moves focus in, traps Tab, and restores focus on close', async () => {
    const user = userEvent.setup()
    renderApp()
    const opener = screen.getByRole('button', { name: 'Focusable' })
    opener.focus()
    await user.keyboard('?')
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus() // the only focusable element: wraps
    await user.tab({ shift: true })
    expect(close).toHaveFocus()
    await user.click(close)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('closes on ? again and on a backdrop click', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.keyboard('?')
    await user.keyboard('?')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.keyboard('?')
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('switches page shortcuts and navigation off while open', async () => {
    const user = userEvent.setup()
    renderApp('/start')
    await user.keyboard('?')
    await user.keyboard('gq')
    expect(screen.getByTestId('where')).toHaveTextContent('/start')
    await user.keyboard('{Escape}')
    await user.keyboard('gq')
    expect(screen.getByTestId('where')).toHaveTextContent('/quiz')
  })

  it('does not open from a text field', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(screen.getByLabelText('Field'))
    await user.keyboard('?')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
