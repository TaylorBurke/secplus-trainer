import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { PbqSchema } from '../lib/content/schema'
import { scoreLogAnalysis, type PbqResponse } from '../lib/pbq'
import { logAnalysisFixture } from '../lib/pbq/testing'
import { LogAnalysisRenderer } from './LogAnalysisRenderer'
import { pbqRegistry } from './registry'

function Harness({ pbq = logAnalysisFixture }: { pbq?: typeof logAnalysisFixture }) {
  const [response, setResponse] = useState<PbqResponse<'log-analysis'>>({ answers: {} })
  const [score, setScore] = useState<ReturnType<typeof scoreLogAnalysis>>()
  return (
    <>
      <LogAnalysisRenderer
        pbq={pbq}
        response={response}
        onChange={setResponse}
        disabled={!!score}
        score={score}
      />
      <button onClick={() => setScore(scoreLogAnalysis(pbq.payload, pbq.solution, response))}>
        grade
      </button>
      <output data-testid="resp">{JSON.stringify(response.answers)}</output>
    </>
  )
}

const resp = () => JSON.parse(screen.getByTestId('resp').textContent ?? '{}')

describe('LogAnalysisRenderer', () => {
  it('is registered as a real renderer', () => {
    expect(pbqRegistry['log-analysis'].Renderer).toBe(LogAnalysisRenderer)
    expect(pbqRegistry['log-analysis'].placeholder).toBeUndefined()
  })

  it('shows the exhibit with line numbers', () => {
    render(<Harness />)
    const viewer = screen.getByRole('group', { name: 'Exhibit auth.log' })
    expect(within(viewer).getByText('1')).toBeInTheDocument()
    expect(within(viewer).getByText(/09:00:12 login ok/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('records single, multi and dropdown answers', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('radio', { name: 'Password guessing' }))
    await user.click(screen.getByRole('checkbox', { name: 'amy' }))
    await user.click(screen.getByRole('checkbox', { name: 'bob' }))
    await user.selectOptions(screen.getByRole('combobox'), '203.0.113.9')
    expect(resp()).toEqual({ kind: 0, which: [0, 2], src: 1 })
    await user.click(screen.getByRole('checkbox', { name: 'amy' }))
    expect(resp().which).toEqual([2])
    await user.click(screen.getByRole('checkbox', { name: 'bob' }))
    expect(resp().which).toBeUndefined()
  })

  it('toggles lines by click and keyboard', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const line = (n: number) => screen.getByRole('button', { name: new RegExp(`^Line ${n}:`) })
    await user.click(line(3))
    expect(line(3)).toHaveAttribute('aria-pressed', 'true')
    line(2).focus()
    await user.keyboard('{Enter}')
    expect(resp().bad).toEqual([2, 3])
    await user.keyboard(' ')
    expect(line(2)).toHaveAttribute('aria-pressed', 'false')
    expect(resp().bad).toEqual([3])
  })

  it('marks correct, incorrect and missed answers after grading', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('radio', { name: 'Normal use' }))
    await user.click(screen.getByRole('checkbox', { name: 'amy' }))
    await user.click(screen.getByRole('checkbox', { name: 'bob' }))
    await user.click(screen.getByRole('button', { name: /^Line 1:/ }))
    await user.click(screen.getByRole('button', { name: /^Line 3:/ }))
    await user.click(screen.getByRole('button', { name: 'grade' }))

    expect(screen.getByRole('radio', { name: /Normal use/ })).toBeDisabled()
    expect(screen.getAllByText('Correct', { selector: 'label span' })).toHaveLength(2)
    expect(screen.getByText('Missed', { selector: 'label span' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Line 1, incorrect/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Line 3, correct/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Line 2, missed/ })).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toBeDisabled()
  })

  it('shows tabs for several exhibits and switches between them', async () => {
    const user = userEvent.setup()
    const pbq = PbqSchema.parse({
      ...logAnalysisFixture,
      payload: {
        ...logAnalysisFixture.payload,
        exhibits: [
          ...logAnalysisFixture.payload.exhibits,
          { id: 'scan', title: 'nmap output', lines: ['22/tcp open ssh'] },
        ],
      },
    }) as typeof logAnalysisFixture
    render(<Harness pbq={pbq} />)
    expect(screen.getByRole('tab', { name: 'auth.log' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'nmap output' }))
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText('22/tcp open ssh')).toBeInTheDocument()
    expect(within(panel).queryByText(/login ok/)).toBeNull()
  })

  it('tabs use a roving tabindex with arrow, Home and End keys, and the panel is focusable', async () => {
    const user = userEvent.setup()
    const pbq = PbqSchema.parse({
      ...logAnalysisFixture,
      payload: {
        ...logAnalysisFixture.payload,
        exhibits: [
          ...logAnalysisFixture.payload.exhibits,
          { id: 'scan', title: 'nmap output', lines: ['22/tcp open ssh'] },
        ],
      },
    }) as typeof logAnalysisFixture
    render(<Harness pbq={pbq} />)
    const first = screen.getByRole('tab', { name: 'auth.log' })
    const second = screen.getByRole('tab', { name: 'nmap output' })
    expect(first).toHaveAttribute('tabindex', '0')
    expect(second).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel')).toHaveAttribute('tabindex', '0')
    first.focus()
    await user.keyboard('{ArrowRight}')
    expect(second).toHaveFocus()
    expect(second).toHaveAttribute('aria-selected', 'true')
    expect(second).toHaveAttribute('tabindex', '0')
    expect(first).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{ArrowRight}')
    expect(first).toHaveFocus()
    await user.keyboard('{End}')
    expect(second).toHaveFocus()
    await user.keyboard('{Home}')
    expect(first).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(second).toHaveFocus()
  })

  it('binds a lines question to its own, non-first exhibit', () => {
    const pbq = {
      ...logAnalysisFixture,
      payload: {
        exhibits: [
          ...logAnalysisFixture.payload.exhibits,
          { id: 'scan', title: 'nmap output', lines: ['22/tcp open ssh', '80/tcp open http'] },
        ],
        questions: [
          { id: 'bad', kind: 'lines' as const, prompt: 'Pick the open web port.', exhibit: 'scan' },
        ],
      },
      solution: { answers: { bad: [2] } },
    }
    render(<Harness pbq={pbq} />)
    const picker = screen.getByRole('group', { name: 'Select lines in nmap output' })
    expect(within(picker).getByText('80/tcp open http')).toBeInTheDocument()
    expect(within(picker).queryByText(/login ok/)).toBeNull()
  })

  it('says so when a lines question names a missing exhibit', () => {
    const pbq = {
      ...logAnalysisFixture,
      payload: {
        ...logAnalysisFixture.payload,
        questions: [{ id: 'bad', kind: 'lines' as const, prompt: 'Pick.', exhibit: 'nope' }],
      },
      solution: { answers: { bad: [1] } },
    }
    render(<Harness pbq={pbq} />)
    expect(screen.getByText('Exhibit not found.')).toBeInTheDocument()
  })

  it('clears a dropdown back to Choose...', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.selectOptions(screen.getByRole('combobox'), '203.0.113.9')
    expect(resp().src).toBe(1)
    await user.selectOptions(screen.getByRole('combobox'), '')
    expect(resp().src).toBeUndefined()
  })

  it('grades a dropdown with the verdict and the correct answer as text', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.selectOptions(screen.getByRole('combobox'), '10.0.0.5')
    await user.click(screen.getByRole('button', { name: 'grade' }))
    expect(screen.getByText(/Correct answer: 203\.0\.113\.9/)).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toBeDisabled()
  })

  it('grades a correct and an unanswered dropdown', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.selectOptions(screen.getByRole('combobox'), '203.0.113.9')
    await user.click(screen.getByRole('button', { name: 'grade' }))
    expect(screen.getByText('Correct', { selector: 'p span' })).toBeInTheDocument()
    expect(screen.queryByText(/Correct answer:/)).toBeNull()
  })

  it('labels a wrong single-choice question Incorrect', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('radio', { name: 'Normal use' }))
    await user.click(screen.getByRole('button', { name: 'grade' }))
    const q = screen.getByText(/1\. What does the log show/).closest('li') as HTMLElement
    expect(within(q).getByText('Incorrect', { selector: 'div > span' })).toBeInTheDocument()
    expect(within(q).getByText('Missed')).toBeInTheDocument()
  })
})
