import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateBanner, UpdatePrompt } from './UpdatePrompt'

const sw = vi.hoisted(() => ({ needRefresh: false, update: vi.fn(), setNeed: vi.fn() }))
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [sw.needRefresh, sw.setNeed],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: sw.update,
  }),
}))

describe('UpdateBanner', () => {
  it('announces the update and wires both buttons', async () => {
    const onReload = vi.fn()
    const onDismiss = vi.fn()
    render(<UpdateBanner onReload={onReload} onDismiss={onDismiss} />)
    expect(screen.getByRole('status')).toHaveTextContent('Update available')
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await userEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(onReload).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})

describe('UpdatePrompt', () => {
  beforeEach(() => {
    sw.needRefresh = false
    sw.update.mockReset()
    sw.setNeed.mockReset()
  })

  it('renders nothing while no update is waiting', () => {
    sw.needRefresh = false
    const { container } = render(<UpdatePrompt />)
    expect(container).toBeEmptyDOMElement()
  })

  it('reloads only when the user asks', async () => {
    sw.needRefresh = true
    render(<UpdatePrompt />)
    expect(sw.update).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(sw.update).toHaveBeenCalledWith(true)
  })

  it('hides after "Later" without reloading', async () => {
    sw.needRefresh = true
    render(<UpdatePrompt />)
    await userEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(sw.setNeed).toHaveBeenCalledWith(false)
    expect(sw.update).not.toHaveBeenCalled()
  })
})
