import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import type { Domain } from '../../lib/content'
import { scorers, initialResponses } from '../../lib/pbq'
import { fixturePbqs, matchFixture } from '../../lib/pbq/testing'
import { openProgressStore } from '../../lib/store'
import { PlaceholderRenderer } from '../../pbq/PlaceholderRenderer'
import { pbqRegistry, type PbqRegistry, type PbqRendererProps } from '../../pbq/registry'
import {
  activityTotals,
  localDateKey,
  ProgressStoreProvider,
  type ProgressStore,
} from '../../store'
import { PbqPage } from './PbqPage'
import { PbqRunner } from './PbqRunner'

const domains: Domain[] = [
  {
    id: '1',
    title: 'General Security Concepts',
    weight: 50,
    objectives: [{ id: '1.1', title: 'Compare security controls', topics: ['Controls'] }],
  },
  {
    id: '2',
    title: 'Threats',
    weight: 50,
    objectives: [{ id: '2.1', title: 'Compare threat actors', topics: ['Log review'] }],
  },
]

/** A stub match renderer: one button per item and target, plus a read-out of its props. */
function StubMatch({ pbq, response, onChange, disabled, score }: PbqRendererProps<'match'>) {
  return (
    <div>
      {pbq.payload.items.map((item) =>
        pbq.payload.targets.map((t) => (
          <button
            key={`${item.id}-${t.id}`}
            type="button"
            disabled={disabled}
            onClick={() => onChange({ placements: { ...response.placements, [item.id]: t.id } })}
          >
            Put {item.label} in {t.label}
          </button>
        )),
      )}
      <p data-testid="stub-state">
        {Object.entries(response.placements)
          .map(([k, v]) => `${k}:${v}`)
          .join(',') || 'empty'}
      </p>
      {/* Ignores `disabled`, to prove the shell drops changes after scoring. */}
      <button type="button" onClick={() => onChange({ placements: { acl: 'technical' } })}>
        Force change
      </button>
      {score && <p data-testid="stub-graded">graded {score.earned}</p>}
    </div>
  )
}

const stubRegistry: PbqRegistry = {
  ...pbqRegistry,
  match: {
    label: 'Match',
    Renderer: StubMatch,
    score: scorers.match,
    initialResponse: initialResponses.match,
  },
}

const { requestSync } = vi.hoisted(() => ({ requestSync: vi.fn() }))
vi.mock('../../sync', () => ({ requestSync }))

let store: ProgressStore

beforeEach(async () => {
  requestSync.mockClear()
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'pbq-ui' })
})

afterEach(() => store.close())

function renderPage(registry: PbqRegistry = stubRegistry, pbqs = fixturePbqs) {
  return render(
    <ProgressStoreProvider store={store}>
      <PbqPage pbqs={pbqs} domains={domains} registry={registry} />
    </ProgressStoreProvider>,
  )
}

const startMatch = async (registry: PbqRegistry = stubRegistry) => {
  const user = userEvent.setup()
  renderPage(registry)
  await user.click(await screen.findByRole('button', { name: `Start: ${matchFixture.prompt}` }))
  await screen.findByRole('heading', { name: matchFixture.prompt })
  return user
}

describe('PBQ list', () => {
  it('shows an empty state with no PBQs, without a store', () => {
    render(<PbqPage pbqs={[]} domains={domains} />)
    expect(screen.getByRole('heading', { name: 'No PBQs yet' })).toBeInTheDocument()
  })

  it('lists PBQs grouped by objective, not attempted yet', async () => {
    renderPage()
    const o11 = await screen.findByRole('region', { name: '1.1 Compare security controls' })
    const o21 = screen.getByRole('region', { name: '2.1 Compare threat actors' })
    expect(within(o11).getAllByRole('listitem')).toHaveLength(2)
    expect(within(o21).getAllByRole('listitem')).toHaveLength(2)
    for (const p of fixturePbqs) {
      expect(screen.getByTestId(`${p.id}-best`)).toHaveTextContent('Not attempted')
    }
    expect(within(o11).getByText('Config fill-in')).toBeInTheDocument()
  })

  it('shows the best score and the last attempt per PBQ', async () => {
    const at = new Date(2026, 10, 3, 12).getTime()
    await store.submitPbqAttempt(matchFixture.id, { earned: 3, possible: 4, at })
    await store.submitPbqAttempt(matchFixture.id, { earned: 1, possible: 4, at: at + 1 })
    renderPage()
    expect(await screen.findByTestId(`${matchFixture.id}-best`)).toHaveTextContent('Best 75%')
    expect(screen.getByTestId(`${matchFixture.id}-last`)).toHaveTextContent(/^Last 25% on .*2026/)
  })

  it('shows an alert when the progress store fails to open', async () => {
    render(
      <ProgressStoreProvider store={Promise.reject(new Error('storage blocked'))}>
        <PbqPage pbqs={fixturePbqs} domains={domains} registry={stubRegistry} />
      </ProgressStoreProvider>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('storage blocked')
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
  })

  it('filters by type and by domain', async () => {
    const user = userEvent.setup()
    renderPage()
    const type = await screen.findByLabelText('Type')
    await user.selectOptions(type, 'Log analysis')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('region', { name: /^1\.1/ })).toBeNull()

    await user.selectOptions(type, 'All types')
    await user.selectOptions(screen.getByLabelText('Domain'), '1 General Security Concepts')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('region', { name: /^2\.1/ })).toBeNull()

    await user.selectOptions(type, 'Ordering')
    expect(screen.getByRole('heading', { name: 'No matching PBQs' })).toBeInTheDocument()
  })
})

describe('PBQ runner', () => {
  it('completes a registered stub renderer end to end and records the result', async () => {
    const user = await startMatch()
    expect(screen.getByTestId('stub-state')).toHaveTextContent('empty')
    await user.click(screen.getByRole('button', { name: 'Put Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Put Fence in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Put Access control list in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))

    // Lock, fence and the unplaced coffee machine score; the ACL is wrong.
    expect(await screen.findByTestId('pbq-score')).toHaveTextContent('You scored 3 of 4 (75%).')
    expect(await screen.findByText('Saved to your progress.')).toBeInTheDocument()
    expect(requestSync).toHaveBeenCalledTimes(1)
    const breakdown = within(screen.getByRole('list', { name: 'Score breakdown' }))
    const rows = breakdown.getAllByRole('listitem')
    expect(rows.map((r) => within(r).getByText(/^(Correct|Incorrect)$/).textContent)).toEqual([
      'Correct',
      'Correct',
      'Incorrect',
      'Correct',
    ])
    expect(rows[2]).toHaveTextContent('Your answer: Physical')
    expect(rows[2]).toHaveTextContent('Correct answer: Technical')
    expect(screen.getByText(matchFixture.explanation)).toBeInTheDocument()

    // The renderer is read-only and sees the score.
    expect(screen.getByTestId('stub-graded')).toHaveTextContent('graded 3')
    expect(screen.getByRole('button', { name: 'Put Door lock in Physical' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()

    const progress = await store.get('pbqProgress', matchFixture.id)
    expect(progress?.attempts).toHaveLength(1)
    expect(progress?.attempts[0]).toMatchObject({ earned: 3, possible: 4 })
    const day = await store.get('activity', localDateKey(progress!.attempts[0].at))
    expect(activityTotals(day).pbqs).toBe(1)

    await user.click(screen.getAllByRole('button', { name: 'Back to PBQs' })[0])
    expect(await screen.findByTestId(`${matchFixture.id}-best`)).toHaveTextContent('Best 75%')
  })

  it('Reset returns to the starting response before submitting', async () => {
    const user = await startMatch()
    await user.click(screen.getByRole('button', { name: 'Put Door lock in Physical' }))
    expect(screen.getByTestId('stub-state')).toHaveTextContent('lock:physical')
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByTestId('stub-state')).toHaveTextContent('empty')
    expect(await store.list('pbqProgress')).toEqual([])
  })

  it('Try again starts a fresh attempt and records it separately', async () => {
    const user = await startMatch()
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByTestId('pbq-score')).toHaveTextContent('You scored 0 of 4 (0%).')
    await screen.findByText('Saved to your progress.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByTestId('stub-state')).toHaveTextContent('empty')
    await user.click(screen.getByRole('button', { name: 'Put Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    await screen.findByText('Saved to your progress.')
    const attempts = (await store.get('pbqProgress', matchFixture.id))?.attempts
    expect(attempts?.map((a) => a.earned)).toEqual([0, 2])
  })

  it('shows a save failure; Retry saving reuses the submit time and records exactly once', async () => {
    const real = store.submitPbqAttempt.bind(store)
    const spy = vi
      .spyOn(store, 'submitPbqAttempt')
      .mockRejectedValueOnce(new Error('disk full'))
      .mockImplementation(real)
    const user = await startMatch()
    await user.click(screen.getByRole('button', { name: 'Put Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('disk full')
    // A failed save asks for no sync.
    expect(requestSync).not.toHaveBeenCalled()
    // The score is still shown, and Try again can't drop the unsaved result.
    expect(screen.getByTestId('pbq-score')).toHaveTextContent('2 of 4')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()
    expect(await store.list('pbqProgress')).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Retry saving' }))
    await screen.findByText('Saved to your progress.')
    expect(requestSync).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(spy).toHaveBeenCalledTimes(2)
    const firstAt = spy.mock.calls[0][1].at
    expect(firstAt).toEqual(expect.any(Number))
    expect(spy.mock.calls[1][1].at).toBe(firstAt)
    const attempts = (await store.get('pbqProgress', matchFixture.id))?.attempts
    expect(attempts).toEqual([{ at: firstAt, earned: 2, possible: 4 }])
  })

  it('does not record twice when a failed save had in fact committed', async () => {
    const real = store.submitPbqAttempt.bind(store)
    vi.spyOn(store, 'submitPbqAttempt')
      .mockImplementationOnce(async (...args) => {
        await real(...args)
        throw new Error('connection lost')
      })
      .mockImplementation(real)
    const user = await startMatch()
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('connection lost')
    await user.click(screen.getByRole('button', { name: 'Retry saving' }))
    await screen.findByText('Saved to your progress.')
    const attempts = (await store.get('pbqProgress', matchFixture.id))?.attempts
    expect(attempts).toHaveLength(1)
    const day = await store.get('activity', localDateKey(attempts![0].at))
    expect(activityTotals(day).pbqs).toBe(1)
  })

  it('records once when Submit is clicked twice before a re-render', async () => {
    const spy = vi.spyOn(store, 'submitPbqAttempt')
    await startMatch()
    const submit = screen.getByRole('button', { name: 'Submit' })
    // Inside one act() React defers the re-render, so both clicks reach the same Submit.
    act(() => {
      fireEvent.click(submit)
      fireEvent.click(submit)
    })
    await screen.findByText('Saved to your progress.')
    expect(spy).toHaveBeenCalledTimes(1)
    expect((await store.get('pbqProgress', matchFixture.id))?.attempts).toHaveLength(1)
  })

  it('ignores renderer changes after scoring', async () => {
    const user = await startMatch()
    await user.click(screen.getByRole('button', { name: 'Put Door lock in Physical' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    await screen.findByText('Saved to your progress.')
    await user.click(screen.getByRole('button', { name: 'Force change' }))
    expect(screen.getByTestId('stub-state')).toHaveTextContent('lock:physical')
    expect(screen.getByTestId('pbq-score')).toHaveTextContent('2 of 4')
  })

  it('disables Submit and says why when the store is unavailable', async () => {
    const broken = Promise.reject(new Error('storage blocked'))
    render(
      <ProgressStoreProvider store={broken}>
        <PbqRunner pbq={matchFixture} registry={stubRegistry} onExit={() => {}} />
      </ProgressStoreProvider>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Results can't be saved: storage blocked",
    )
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
  })

  it('shows the larger-screen note only for cramped renderer types', async () => {
    await startMatch()
    expect(screen.queryByTestId('small-screen-note')).toBeNull()
  })

  it('shows a larger-screen note for a cramped renderer', async () => {
    await startMatch({ ...stubRegistry, match: { ...stubRegistry.match, cramped: true } })
    expect(screen.getByTestId('small-screen-note')).toHaveTextContent('best on a larger screen')
  })

  it('does not let a placeholder renderer submit', async () => {
    const user = await startMatch({
      ...pbqRegistry,
      match: { ...pbqRegistry.match, Renderer: PlaceholderRenderer, placeholder: true },
    })
    expect(screen.getByText(/interactive view for this exercise type/)).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Submit' })
    expect(submit).toBeDisabled()
    await user.click(submit)
    expect(screen.queryByTestId('pbq-score')).toBeNull()
    await waitFor(async () => expect(await store.list('pbqProgress')).toEqual([]))
  })
})

describe('flagging a PBQ', () => {
  it('offers Flag after submitting and saves a flag on that PBQ', async () => {
    const user = await startMatch()
    expect(screen.queryByRole('button', { name: /^Flag/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    await screen.findByTestId('pbq-score')

    await user.click(screen.getByRole('button', { name: /^Flag/ }))
    const dialog = screen.getByRole('dialog', { name: 'Flag this item' })
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'Unclear')
    await user.click(within(dialog).getByRole('button', { name: 'Save flag' }))

    expect(await screen.findByRole('button', { name: /^Flagged/ })).toBeInTheDocument()
    expect(await store.get('flags', matchFixture.id)).toMatchObject({ reason: 'unclear' })
  })
})
