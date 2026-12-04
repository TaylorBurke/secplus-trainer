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

  it('preselects the objective from /quiz?objective=', async () => {
    renderAt('/quiz?objective=1.1')
    expect(await screen.findByRole('radio', { name: /By objective/ })).toBeChecked()
    expect(screen.getByLabelText('Objective')).toHaveValue('1.1')
  })

  it('preselects the objective from /cards?objective=', async () => {
    renderAt('/cards?objective=1.1')
    expect(await screen.findByLabelText('Objective')).toHaveValue('1.1')
  })

  it('opens a shipped read at /reads/:id', () => {
    renderAt('/reads/read-001')
    expect(
      screen.getByRole('heading', { level: 1, name: "The invoice that wasn't" }),
    ).toBeInTheDocument()
  })

  it('renders Not Found with a link home on unknown routes', () => {
    renderAt('/nope')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/')
  })

  it('Home offers a 10-question quiz to a new user', async () => {
    renderAt('/')
    expect(await screen.findByRole('link', { name: 'Start a 10-question quiz' })).toHaveAttribute(
      'href',
      '/quiz?mode=all&n=10&start=1',
    )
  })

  describe('More menu', () => {
    const tabBar = () => screen.getByRole('navigation', { name: 'Tab bar' })
    const moreBtn = () => within(tabBar()).getByRole('button', { name: 'More' })

    it.each(['/objectives', '/settings', '/settings/', '/reads', '/reads/read-001'])(
      'highlights More on %s',
      (p) => {
        renderAt(p)
        expect(moreBtn()).toHaveClass('text-accent')
      },
    )

    it('does not highlight More on other routes', () => {
      renderAt('/quiz')
      expect(moreBtn()).not.toHaveClass('text-accent')
    })

    it('toggles closed on a second click and keeps aria-expanded in sync', async () => {
      renderAt('/')
      await userEvent.click(moreBtn())
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'true')
      expect(within(tabBar()).getByRole('link', { name: 'Objectives' })).toBeInTheDocument()
      await userEvent.click(moreBtn())
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
      expect(within(tabBar()).queryByRole('link', { name: 'Objectives' })).toBeNull()
    })

    it('closes on Escape', async () => {
      renderAt('/')
      await userEvent.click(moreBtn())
      await userEvent.keyboard('{Escape}')
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes on an outside click', async () => {
      renderAt('/')
      await userEvent.click(moreBtn())
      await userEvent.click(screen.getByRole('heading', { level: 1, name: 'Home' }))
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes on route change from a tab link', async () => {
      renderAt('/')
      await userEvent.click(moreBtn())
      await userEvent.click(within(tabBar()).getByRole('link', { name: 'Quiz' }))
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
    })

    it('stays closed after navigating back to the route it was opened on', async () => {
      renderAt('/')
      await userEvent.click(moreBtn())
      await userEvent.click(within(tabBar()).getByRole('link', { name: 'Quiz' }))
      await userEvent.click(within(tabBar()).getByRole('link', { name: 'Home' }))
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
      expect(within(tabBar()).queryByRole('link', { name: 'Objectives' })).toBeNull()
      await userEvent.click(moreBtn())
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'true')
    })

    it('closes when the menu link for the current route is chosen', async () => {
      renderAt('/objectives')
      await userEvent.click(moreBtn())
      await userEvent.click(within(tabBar()).getByRole('link', { name: 'Objectives' }))
      expect(moreBtn()).toHaveAttribute('aria-expanded', 'false')
    })
  })

  describe('navigation', () => {
    it('has a sidebar with every destination', () => {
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

    it('keeps Reads current in the sidebar while reading one', () => {
      renderAt('/reads/read-002')
      const side = screen.getByRole('navigation', { name: 'Sidebar' })
      expect(within(side).getByRole('link', { name: 'Reads' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(within(side).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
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
