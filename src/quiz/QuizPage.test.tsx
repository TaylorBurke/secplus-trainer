import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { openProgressStore } from '../lib/store'
import { makeBank, makeQuestion } from '../lib/quiz/testing'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { GlobalShortcuts } from '../shortcuts'
import { QuizPage } from './QuizPage'
import type { QuizPrefill } from './prefill'
import type { DomainInfo } from './types'

const { requestSync } = vi.hoisted(() => ({ requestSync: vi.fn() }))
vi.mock('../sync', () => ({ requestSync }))

let store: ProgressStore

beforeEach(async () => {
  requestSync.mockClear()
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'quiz-ui' })
})
afterEach(() => store.close())

const domains: DomainInfo[] = [
  { id: '1', weight: 50, title: 'Concepts', objectives: [{ id: '1.1', title: 'Controls' }] },
  { id: '2', weight: 50, title: 'Threats', objectives: [{ id: '2.1', title: 'Actors' }] },
]

function setup(questions = makeBank({ '1.1': 3 })) {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <ProgressStoreProvider store={store}>
        <QuizPage questions={questions} domains={domains} rng={1} />
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
  return user
}

async function start(user: ReturnType<typeof userEvent.setup>) {
  const btn = screen.getByRole('button', { name: 'Start quiz' })
  await waitFor(() => expect(btn).toBeEnabled())
  await user.click(btn)
}

const answerCorrect = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('radio', { name: /^\d\s*A$/ }))
const answerWrong = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('radio', { name: /^\d\s*B$/ }))

describe('quiz setup', () => {
  it.each(['9.9', '1.2'])('ignores an unknown or unquizzable prefill objective (%s)', (id) => {
    render(
      <MemoryRouter>
        <ProgressStoreProvider store={store}>
          <QuizPage
            questions={makeBank({ '1.1': 1 })}
            domains={[
              {
                ...domains[0],
                objectives: [...domains[0].objectives, { id: '1.2', title: 'No questions' }],
              },
            ]}
            rng={1}
            prefill={{ filter: { kind: 'objective', objective: id }, length: 10, start: false }}
          />
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('radio', { name: /Mixed/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /By objective/ })).not.toBeChecked()
  })

  it('presets by objective from a prefill', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ProgressStoreProvider store={store}>
          <QuizPage
            questions={makeBank({ '1.1': 1, '2.1': 2 })}
            domains={domains}
            rng={1}
            prefill={{ filter: { kind: 'objective', objective: '2.1' }, length: 10, start: false }}
          />
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('radio', { name: /By objective/ })).toBeChecked()
    expect(screen.getByLabelText('Objective')).toHaveValue('2.1')
    await start(user)
    expect(screen.getByText('Objective 2.1')).toBeInTheDocument()
  })

  it('offers every mode and length', () => {
    setup()
    for (const name of ['Mixed', 'By domain', 'By objective', 'Weak areas', 'Unseen']) {
      expect(screen.getByRole('radio', { name: new RegExp(name) })).toBeInTheDocument()
    }
    expect(screen.getByRole('radio', { name: '10' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '25' })).toBeInTheDocument()
  })

  it('shows a domain picker for by domain', async () => {
    const user = setup(makeBank({ '1.1': 1, '2.1': 1 }))
    await user.click(screen.getByRole('radio', { name: /By domain/ }))
    await user.selectOptions(screen.getByLabelText('Domain'), '2')
    await start(user)
    expect(screen.getByText('Objective 2.1')).toBeInTheDocument()
  })

  it('shows an empty state when nothing is unseen', async () => {
    await store.recordQuestionAttempt('q-1.1-001', { correct: true })
    const user = setup(makeBank({ '1.1': 1 }))
    await user.click(screen.getByRole('radio', { name: /Unseen/ }))
    await start(user)
    expect(screen.getByRole('heading', { name: 'No questions match' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change settings' }))
    expect(screen.getByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
  })
})

describe('single-select question', () => {
  it('disables submit until an option is chosen, then shows every explanation', async () => {
    const user = setup()
    await start(user)
    expect(screen.getByText('Question 1 of 3')).toBeInTheDocument()
    expect(screen.queryByText(/Choose \d/)).not.toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Submit answer' })
    expect(submit).toBeDisabled()
    await answerWrong(user)
    expect(submit).toBeEnabled()
    await user.click(submit)

    expect(screen.getByRole('status')).toHaveTextContent('Incorrect')
    for (const why of ['why A', 'why B', 'why C', 'why D']) {
      expect(screen.getByText(why)).toBeInTheDocument()
    }
    expect(screen.getByText('Correct answer (not selected)')).toBeInTheDocument()
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled())
  })

  it('records each submitted answer in the store', async () => {
    const user = setup()
    await start(user)
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await waitFor(async () => {
      const rows = await store.list('questionProgress')
      expect(rows).toHaveLength(1)
      expect(rows[0].attempts[0].correct).toBe(true)
    })
  })

  it('walks through a full session to the summary', async () => {
    const user = setup()
    await start(user)
    expect(requestSync).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) {
      await answerCorrect(user)
      await user.click(screen.getByRole('button', { name: 'Submit answer' }))
      await user.click(
        screen.getByRole('button', { name: i === 2 ? 'See summary' : 'Next question' }),
      )
    }
    expect(screen.getByText('3 of 3 correct (100%)')).toBeInTheDocument()
    expect(screen.getByText('None. Every answer was correct.')).toBeInTheDocument()
    // The finished session asks for a sync once.
    expect(requestSync).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /Retry missed/ })).not.toBeInTheDocument()
  })
})

describe('multi-select question', () => {
  const multi = [
    makeQuestion('1.1', 1, {
      options: ['A', 'B', 'C', 'D'],
      answers: [0, 1],
      explanations: ['why A', 'why B', 'why C', 'why D'],
    }),
  ]

  it('shows choose N and enables submit only at exactly N', async () => {
    const user = setup(multi)
    await start(user)
    expect(screen.getByText('Choose 2')).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Submit answer' })
    const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`${name}$`) })
    await user.click(box('A'))
    expect(submit).toBeDisabled()
    await user.click(box('C'))
    expect(submit).toBeEnabled()
    await user.click(box('B'))
    expect(submit).toBeDisabled() // three selected
    await user.click(box('C'))
    expect(submit).toBeEnabled()
    await user.click(submit)
    expect(screen.getByRole('status')).toHaveTextContent('Correct')
  })

  it('grades a partly right selection as incorrect', async () => {
    const user = setup(multi)
    await start(user)
    await user.click(screen.getByRole('checkbox', { name: /A$/ }))
    await user.click(screen.getByRole('checkbox', { name: /C$/ }))
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    expect(screen.getByRole('status')).toHaveTextContent('Incorrect')
  })
})

describe('keyboard', () => {
  it('1 to 4 pick options and Enter submits then continues', async () => {
    const user = setup()
    await start(user)
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeDisabled()
    expect(screen.getByText('Question 1 of 3')).toBeInTheDocument()
    await user.keyboard('2')
    expect(screen.getAllByRole('radio')[1]).toBeChecked()
    await user.keyboard('3')
    expect(screen.getAllByRole('radio')[2]).toBeChecked()
    expect(screen.getAllByRole('radio')[1]).not.toBeChecked()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('status')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(screen.getByText('Question 2 of 3')).toBeInTheDocument()
  })

  it('1 to 6 toggle checkboxes on a multi-select question', async () => {
    const user = setup([
      makeQuestion('1.1', 1, {
        options: ['A', 'B', 'C', 'D', 'E', 'F'],
        answers: [0, 5],
        explanations: ['a', 'b', 'c', 'd', 'e', 'f'],
      }),
    ])
    await start(user)
    await user.keyboard('16')
    expect(
      screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked),
    ).toHaveLength(2)
    await user.keyboard('1')
    expect(
      screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked),
    ).toHaveLength(1)
  })
})

describe('finish early and summary', () => {
  it('confirms, then summarises only answered questions', async () => {
    const user = setup(makeBank({ '1.1': 2, '2.1': 2 }))
    await start(user)
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.click(screen.getByRole('button', { name: 'Keep going' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.click(screen.getByRole('button', { name: 'End quiz' }))
    expect(screen.getByText('1 of 1 correct (100%)')).toBeInTheDocument()
    expect(screen.getByText(/Ended early: 1 of 4/)).toBeInTheDocument()
    expect(screen.getByText(/Domain \d: (Concepts|Threats)/)).toBeInTheDocument()
  })

  it('says how many answers were not saved when ending early', async () => {
    vi.spyOn(store, 'answerQuestion').mockRejectedValue(new Error('disk full'))
    const user = setup()
    await start(user)
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      /You answered 1 so far\. 1 could not be saved/,
    )
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent(/are saved and counted/)
  })

  it('says nothing is counted when ending with no answers', async () => {
    const user = setup()
    await start(user)
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/not answered anything yet/)
  })

  it('lists missed questions and retries only those', async () => {
    const user = setup()
    await start(user)
    // Miss the first, get the next two right.
    await answerWrong(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await user.click(screen.getByRole('button', { name: 'Next question' }))
    for (let i = 0; i < 2; i++) {
      await answerCorrect(user)
      await user.click(screen.getByRole('button', { name: 'Submit answer' }))
      await user.click(
        screen.getByRole('button', { name: i === 1 ? 'See summary' : 'Next question' }),
      )
    }
    expect(screen.getByText('2 of 3 correct (67%)')).toBeInTheDocument()
    const missed = screen.getByRole('heading', { name: 'Missed questions' }).parentElement!
    expect(within(missed).getAllByRole('listitem')).toHaveLength(1)
    expect(within(missed).getByText('Answer: A')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry missed (1)' }))
    expect(screen.getByText('Question 1 of 1')).toBeInTheDocument()
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await user.click(screen.getByRole('button', { name: 'See summary' }))
    expect(screen.getByText('1 of 1 correct (100%)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New quiz' }))
    expect(screen.getByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
  })
})

describe('double Enter', () => {
  it('one press is one action: submit once, record once', async () => {
    const user = setup()
    await start(user)
    const spy = vi.spyOn(store, 'answerQuestion')
    await user.keyboard('1')
    await user.keyboard('{Enter>2}') // held: one press plus auto-repeat
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByText('Question 1 of 3')).toBeInTheDocument()
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('leave guard', () => {
  function withLink() {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/quiz']}>
        <ProgressStoreProvider store={store}>
          <Link to="/cards">Away</Link>
          <a href="#top">Top</a>
          <Link to={{ pathname: window.location.pathname, search: '?mode=weak' }}>Same path</Link>
          <Routes>
            <Route
              path="/quiz"
              element={<QuizPage questions={makeBank({ '1.1': 2 })} domains={domains} />}
            />
            <Route path="/cards" element={<p>Cards page</p>} />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    return user
  }

  afterEach(() => vi.restoreAllMocks())

  it('registers beforeunload only while a question is active', async () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const user = setup()
    expect(add).not.toHaveBeenCalledWith('beforeunload', expect.anything())
    await start(user)
    expect(add).toHaveBeenCalledWith('beforeunload', expect.anything())
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.click(screen.getByRole('button', { name: 'End quiz' }))
    expect(remove).toHaveBeenCalledWith('beforeunload', expect.anything())
  })

  it('is not armed for an empty session', async () => {
    const add = vi.spyOn(window, 'addEventListener')
    const user = setup(makeBank({ '1.1': 1 }))
    await user.click(screen.getByRole('radio', { name: /Weak areas/ }))
    await start(user)
    expect(screen.getByRole('heading', { name: 'No questions match' })).toBeInTheDocument()
    expect(add).not.toHaveBeenCalledWith('beforeunload', expect.anything())
  })

  it('cancel stays, accept navigates, hash links are ignored', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = withLink()
    await start(user)
    await user.click(screen.getByRole('link', { name: 'Away' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Cards page')).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Top' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('link', { name: 'Away' }))
    expect(screen.getByText('Cards page')).toBeInTheDocument()
  })

  it('treats a same-path link with a different search as leaving', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = withLink()
    await start(user)
    await user.click(screen.getByRole('link', { name: 'Same path' }))
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('does not ask on the setup screen', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = withLink()
    await user.click(screen.getByRole('link', { name: 'Away' }))
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByText('Cards page')).toBeInTheDocument()
  })
})

describe('save failures', () => {
  it('warns and keeps going when recording rejects', async () => {
    vi.spyOn(store, 'answerQuestion').mockRejectedValue(new Error('disk full'))
    const user = setup()
    await start(user)
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be saved/)
    await user.click(screen.getByRole('button', { name: 'Next question' }))
    expect(screen.getByText('Question 2 of 3')).toBeInTheDocument()
  })

  it('lets you practise without a store, with the warning visible', async () => {
    const failing = Promise.reject(new Error('blocked'))
    failing.catch(() => {})
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ProgressStoreProvider store={failing}>
          <QuizPage questions={makeBank({ '1.1': 2 })} domains={domains} />
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/can't be saved/)
    await user.click(screen.getByRole('button', { name: 'Start quiz' }))
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be saved/)
    expect(screen.getByRole('status')).toHaveTextContent('Correct')
  })
})

describe('letter keys', () => {
  it('A to F pick options like 1 to 6', async () => {
    const user = setup()
    await start(user)
    await user.keyboard('b')
    expect((screen.getAllByRole('radio')[1] as HTMLInputElement).checked).toBe(true)
    await user.keyboard('D') // upper case works too
    expect((screen.getAllByRole('radio')[3] as HTMLInputElement).checked).toBe(true)
  })

  it('g then c on a question selects C instead of navigating', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/quiz']}>
        <GlobalShortcuts />
        <ProgressStoreProvider store={store}>
          <Routes>
            <Route
              path="/quiz"
              element={<QuizPage questions={makeBank({ '1.1': 3 })} domains={domains} rng={1} />}
            />
            <Route path="/cards" element={<p>Cards route</p>} />
            <Route path="/settings" element={<p>Settings route</p>} />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    await start(user)
    await user.keyboard('gc')
    expect(screen.queryByText('Cards route')).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio')[2]).toBeChecked()
  })

  it('the help overlay marks g then c unavailable on a question, but not g then h', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/quiz']}>
        <GlobalShortcuts />
        <ProgressStoreProvider store={store}>
          <Routes>
            <Route
              path="/quiz"
              element={<QuizPage questions={makeBank({ '1.1': 3 })} domains={domains} rng={1} />}
            />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    await start(user)
    await user.keyboard('?')
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    const row = (label: string) => within(help).getByText(label).closest('div')!
    expect(row('g then c')).toHaveTextContent(/Unavailable here/)
    expect(row('g then h')).not.toHaveTextContent(/Unavailable here/)
  })

  it('letters past the option count are not claimed', async () => {
    const user = setup() // four options
    await start(user)
    for (const key of ['e', 'f', '5', '6']) {
      expect(fireEvent.keyDown(document.body, { key })).toBe(true) // not default-prevented
    }
    expect(screen.getAllByRole('radio').some((r) => (r as HTMLInputElement).checked)).toBe(false)
  })
})

describe('finish dialog', () => {
  it('also holds global shortcuts: no navigation or help behind it', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/quiz']}>
        <GlobalShortcuts />
        <ProgressStoreProvider store={store}>
          <Routes>
            <Route
              path="/quiz"
              element={<QuizPage questions={makeBank({ '1.1': 3 })} domains={domains} rng={1} />}
            />
            <Route path="/cards" element={<p>Cards route</p>} />
            <Route path="/settings" element={<p>Settings route</p>} />
          </Routes>
        </ProgressStoreProvider>
      </MemoryRouter>,
    )
    await start(user)
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.keyboard('gs?')
    expect(screen.queryByText('Settings route')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep going' }))
    await user.keyboard('gs')
    expect(screen.getByText('Settings route')).toBeInTheDocument()
  })

  it('ignores number keys and Enter while open', async () => {
    const user = setup()
    await start(user)
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.keyboard('2')
    expect(screen.getAllByRole('radio').some((r) => (r as HTMLInputElement).checked)).toBe(false)
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('ending before answering shows the empty summary', async () => {
    const user = setup()
    await start(user)
    await user.click(screen.getByRole('button', { name: 'Finish early' }))
    await user.click(screen.getByRole('button', { name: 'End quiz' }))
    expect(screen.getByRole('heading', { name: 'No questions answered' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New quiz' }))
    expect(screen.getByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
  })
})

describe('save failures across sessions', () => {
  it('counts them on the summary and clears them for the next session', async () => {
    vi.spyOn(store, 'answerQuestion').mockRejectedValue(new Error('disk full'))
    const user = setup(makeBank({ '1.1': 1 }))
    await start(user)
    await answerWrong(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'See summary' }))
    expect(screen.getByRole('alert')).toHaveTextContent("1 answer couldn't be saved")
    vi.restoreAllMocks()
    await user.click(screen.getByRole('button', { name: 'Retry missed (1)' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await user.click(screen.getByRole('button', { name: 'See summary' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('prefill', () => {
    const renderWith = (prefill: QuizPrefill) =>
      render(
        <MemoryRouter>
          <ProgressStoreProvider store={store}>
            <QuizPage
              questions={makeBank({ '1.1': 3, '2.1': 3 })}
              domains={domains}
              rng={1}
              prefill={prefill}
            />
          </ProgressStoreProvider>
        </MemoryRouter>,
      )

    it('starts a session straight away when the link asks to', async () => {
      renderWith({ filter: { kind: 'objective', objective: '2.1' }, length: 10, start: true })
      expect(await screen.findByText(/Stem 2\.1 #/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Start quiz' })).not.toBeInTheDocument()
    })

    it('does not auto-start an objective that has no questions', async () => {
      renderWith({ filter: { kind: 'objective', objective: '9.9' }, length: 10, start: true })
      expect(await screen.findByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /Mixed/ })).toBeChecked()
    })

    it('pre-selects a domain from a link', async () => {
      renderWith({ filter: { kind: 'domain', domain: '2' }, length: 25, start: false })
      expect(await screen.findByRole('radio', { name: /By domain/ })).toBeChecked()
      expect(screen.getByLabelText('Domain')).toHaveValue('2')
    })

    it('waits for progress before auto-starting', async () => {
      let resolve!: (s: ProgressStore) => void
      const later = new Promise<ProgressStore>((r) => (resolve = r))
      render(
        <MemoryRouter>
          <ProgressStoreProvider store={later}>
            <QuizPage
              questions={makeBank({ '1.1': 3 })}
              domains={domains}
              rng={1}
              prefill={{ filter: { kind: 'weak' }, length: 10, start: true }}
            />
          </ProgressStoreProvider>
        </MemoryRouter>,
      )
      expect(screen.getByText('Starting...')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Start quiz' })).not.toBeInTheDocument()
      resolve(store)
      // No weak history yet: the session starts (and reports an empty pool) only after loading.
      expect(await screen.findByText('No questions match')).toBeInTheDocument()
    })

    it('does not auto-start weak or unseen on a store error, but does start the others', async () => {
      const broken = Promise.reject(new Error('disk full'))
      broken.catch(() => {})
      const renderBroken = (filter: QuizPrefill['filter']) =>
        render(
          <MemoryRouter>
            <ProgressStoreProvider store={broken}>
              <QuizPage
                questions={makeBank({ '1.1': 3 })}
                domains={domains}
                rng={1}
                prefill={{ filter, length: 10, start: true }}
              />
            </ProgressStoreProvider>
          </MemoryRouter>,
        )
      const weak = renderBroken({ kind: 'weak' })
      expect(await screen.findByRole('alert')).toHaveTextContent('disk full')
      expect(screen.getByRole('button', { name: 'Start quiz' })).toBeInTheDocument()
      weak.unmount()
      renderBroken({ kind: 'objective', objective: '1.1' })
      expect(await screen.findByText(/Stem 1\.1 #/)).toBeInTheDocument()
    })

    it('pre-fills the setup screen without starting', async () => {
      renderWith({ filter: { kind: 'weak' }, length: 25, start: false })
      expect(await screen.findByRole('radio', { name: /Weak areas/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: '25' })).toBeChecked()
    })
  })
})

describe('flagging a question', () => {
  it('flags after answering, shows Flagged, and can remove the flag', async () => {
    const user = setup()
    await start(user)
    expect(screen.queryByRole('button', { name: /^Flag/ })).toBeNull()
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))

    await user.click(await screen.findByRole('button', { name: /^Flag/ }))
    const dialog = screen.getByRole('dialog', { name: 'Flag this item' })
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'Typo')
    await user.type(within(dialog).getByLabelText(/Note/), 'misspelt')
    await user.click(within(dialog).getByRole('button', { name: 'Save flag' }))

    expect(await screen.findByRole('button', { name: /^Flagged/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    const [saved] = await store.list('flags')
    expect(saved).toMatchObject({ reason: 'typo', note: 'misspelt', resolved: false })
    expect(saved.id).toMatch(/^q-1\.1-/)
    expect(requestSync).toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: /^Flagged/ }))
    await user.click(screen.getByRole('button', { name: 'Remove flag' }))
    expect(await screen.findByRole('button', { name: /^Flag this item/ })).toBeInTheDocument()
    expect((await store.list('flags')).every((f) => f.deleted)).toBe(true)
  })

  it('closes on Escape without saving', async () => {
    const user = setup()
    await start(user)
    await answerCorrect(user)
    await user.click(screen.getByRole('button', { name: 'Submit answer' }))
    await user.click(await screen.findByRole('button', { name: /^Flag/ }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await store.list('flags')).toEqual([])
  })
})
