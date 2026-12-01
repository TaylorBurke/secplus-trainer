import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { scoreConfigFill } from '../lib/pbq'
import type { ConfigFillResponse, PbqScore } from '../lib/pbq'
import { configFillFixture as fixture } from '../lib/pbq/testing'
import { own } from '../lib/content/schema'
import { ConfigFillRenderer } from './ConfigFillRenderer'
import { pbqRegistry } from './registry'

/** The fixture, optionally with the Port column turned into free text. */
function variant(free: boolean) {
  if (!free) return fixture
  return {
    ...fixture,
    payload: {
      ...fixture.payload,
      columns: fixture.payload.columns.map((c) =>
        c.id === 'port' ? { id: c.id, label: c.label } : c,
      ),
    },
  }
}

function Harness({ submit = false, free = false }: { submit?: boolean; free?: boolean }) {
  const pbq = variant(free)
  const [response, setResponse] = useState<ConfigFillResponse>({ blanks: {} })
  const [score, setScore] = useState<PbqScore>()
  return (
    <>
      <ConfigFillRenderer
        pbq={pbq}
        response={response}
        onChange={setResponse}
        disabled={!!score}
        score={score}
      />
      {submit && (
        <button onClick={() => setScore(scoreConfigFill(pbq.payload, pbq.solution, response))}>
          Submit
        </button>
      )}
    </>
  )
}

describe('ConfigFillRenderer', () => {
  it('renders an accessible table with labelled selects and fixed cells', () => {
    render(<Harness />)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Source',
      'Port',
      'Action',
    ])
    expect(screen.getByText(fixture.payload.scenario!)).toBeInTheDocument()
    const port = screen.getByRole('combobox', { name: 'Row 1, Port' })
    expect(
      within(port)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', '22', '80', '443'])
    expect(screen.getAllByRole('combobox')).toHaveLength(3)
  })

  it('is reachable by keyboard and selectable', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const port = screen.getByRole('combobox', { name: 'Row 1, Port' })
    await user.tab() // the scroll region
    await user.tab()
    expect(port).toHaveFocus()
    await user.selectOptions(port, '443')
    expect(port).toHaveValue('443')
  })

  it('marks blanks and shows accepted values after submit', async () => {
    const user = userEvent.setup()
    render(<Harness submit />)
    // 80 is the second accepted value for this blank.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row 1, Port' }), '80')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row 1, Action' }), 'Deny')
    await user.click(screen.getByRole('button', { name: 'Submit' }))

    const port = screen.getByTestId('blank-result-web-port')
    expect(port).toHaveTextContent('Correct')
    expect(port).toHaveTextContent('Accepted: 443 or 80')
    expect(screen.getByTestId('blank-result-web-action')).toHaveTextContent('Incorrect')
    expect(screen.getByTestId('blank-result-web-action')).toHaveTextContent('Accepted: Allow')
    expect(screen.getByTestId('blank-result-rest-action')).toHaveTextContent('Incorrect')
    for (const s of screen.getAllByRole('combobox')) expect(s).toBeDisabled()
  })

  it('uses a text input for a column without options', async () => {
    const user = userEvent.setup()
    render(<Harness submit free />)
    await user.type(screen.getByRole('textbox', { name: 'Row 1, Port' }), '443')
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByTestId('blank-result-web-port')).toHaveTextContent('Correct')
  })

  it('is the renderer the registry uses for config-fill', () => {
    const { Renderer } = pbqRegistry['config-fill']
    expect(Renderer).toBe(ConfigFillRenderer)
    render(
      <Renderer pbq={fixture} response={{ blanks: {} }} onChange={() => {}} disabled={false} />,
    )
    expect(screen.getAllByRole('combobox')).toHaveLength(3)
  })

  it('removes the blank when reset to Choose…', async () => {
    const user = userEvent.setup()
    const calls: ConfigFillResponse[] = []
    render(
      <ConfigFillRenderer
        pbq={fixture}
        response={{ blanks: { 'web-port': '443', 'rest-action': 'Deny' } }}
        onChange={(r) => calls.push(r)}
        disabled={false}
      />,
    )
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row 1, Port' }), 'Choose…')
    expect(calls[0].blanks).toEqual({ 'rest-action': 'Deny' })
  })

  it('shows a stored value that is not an option as disabled invalid', () => {
    render(
      <ConfigFillRenderer
        pbq={fixture}
        response={{ blanks: { 'web-port': '8080' } }}
        onChange={() => {}}
        disabled={false}
      />,
    )
    const opt = screen.getByRole('option', { name: '(invalid) 8080' })
    expect(opt).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Row 1, Port' })).toHaveValue('8080')
  })

  it('stores a __proto__ blank ID as an own key without touching the prototype', async () => {
    const user = userEvent.setup()
    const pbq = {
      ...fixture,
      payload: {
        ...fixture.payload,
        rows: [{ id: 'x', cells: ['any', { blank: '__proto__' }, 'any'] }],
      },
    }
    const calls: ConfigFillResponse[] = []
    render(
      <ConfigFillRenderer
        pbq={pbq}
        response={{ blanks: {} }}
        onChange={(r) => calls.push(r)}
        disabled={false}
      />,
    )
    await user.selectOptions(screen.getByRole('combobox'), '443')
    expect(Object.hasOwn(calls[0].blanks, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(calls[0].blanks)).toBeNull()
  })

  it('own() ignores inherited keys', () => {
    expect(own({ a: '1' }, 'toString')).toBeUndefined()
    expect(own({ a: '1' }, '__proto__')).toBeUndefined()
    expect(own({ a: '1' }, 'a')).toBe('1')
  })

  it('renders the image and falls back to "Column N" for a missing column', () => {
    const pbq = {
      ...fixture,
      payload: {
        ...fixture.payload,
        image: { src: '/net.png', alt: 'Network diagram' },
        rows: [{ id: 'x', cells: ['any', 'any', 'any', { blank: 'extra' }] }],
      },
    }
    render(
      <ConfigFillRenderer
        pbq={pbq}
        response={{ blanks: {} }}
        onChange={() => {}}
        disabled={false}
      />,
    )
    expect(screen.getByRole('img', { name: 'Network diagram' })).toHaveAttribute('src', '/net.png')
    expect(screen.getByRole('textbox', { name: 'Row 1, Column 4' })).toBeInTheDocument()
  })
})
