import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { scoreConfigFill } from '../lib/pbq'
import type { ConfigFillResponse, PbqScore } from '../lib/pbq'
import { configFillFixture as fixture } from '../lib/pbq/testing'
import { ConfigFillRenderer } from './ConfigFillRenderer'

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
})
