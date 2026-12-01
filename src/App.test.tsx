import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { routes } from './routes'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('App', () => {
  it.each(routes)('renders $path', ({ path, label }) => {
    renderAt(path)
    expect(screen.getByRole('heading', { level: 1, name: label })).toBeInTheDocument()
  })

  it('renders Not Found with a link home on unknown routes', () => {
    renderAt('/nope')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/')
  })

  describe('navigation', () => {
    it('has a sidebar with all six destinations', () => {
      renderAt('/')
      const side = screen.getByRole('navigation', { name: 'Sidebar' })
      expect(
        within(side)
          .getAllByRole('link')
          .map((l) => l.textContent),
      ).toEqual(routes.map((r) => r.label))
    })

    it('marks only the current link with aria-current, and not Home on other routes', () => {
      renderAt('/quiz')
      for (const name of ['Sidebar', 'Tab bar']) {
        const nav = screen.getByRole('navigation', { name })
        const current = within(nav)
          .getAllByRole('link')
          .filter((l) => l.getAttribute('aria-current') === 'page')
        expect(current.map((l) => l.textContent)).toEqual(['Quiz'])
        expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
      }
    })

    it('marks Home active at /', () => {
      renderAt('/')
      const nav = screen.getByRole('navigation', { name: 'Tab bar' })
      expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })

    it('opens the More menu with Objectives and Settings and closes on navigate', async () => {
      renderAt('/')
      const nav = screen.getByRole('navigation', { name: 'Tab bar' })
      const more = within(nav).getByRole('button', { name: 'More' })
      expect(more).toHaveAttribute('aria-expanded', 'false')
      await userEvent.click(more)
      expect(more).toHaveAttribute('aria-expanded', 'true')
      await userEvent.click(within(nav).getByRole('link', { name: 'Settings' }))
      expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
      expect(within(nav).getByRole('button', { name: 'More' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })
  })
})
