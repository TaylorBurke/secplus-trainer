import { act, renderHook, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import type { ReactNode } from 'react'
import { migrations, openProgressStore, SCHEMA_VERSION } from '../lib/store'
import {
  ProgressStoreProvider,
  useProgressList,
  useProgressStore,
  useQuestionProgress,
  useSettings,
  type ProgressStore,
} from '.'

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'hooks' })
})

afterEach(() => store.close())

const wrapper = ({ children }: { children: ReactNode }) => (
  <ProgressStoreProvider store={store}>{children}</ProgressStoreProvider>
)

describe('progress hooks', () => {
  it('loads a record and re-renders when it is written', async () => {
    const { result } = renderHook(() => useQuestionProgress('q-1'), { wrapper })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data).toBeUndefined()

    await act(() => store.recordQuestionAttempt('q-1', { correct: true }))
    await waitFor(() => expect(result.current.data?.attempts).toHaveLength(1))
  })

  it('ignores writes to other records', async () => {
    await store.recordQuestionAttempt('q-1', { correct: true })
    let renders = 0
    const { result } = renderHook(
      () => {
        renders++
        return useQuestionProgress('q-1')
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.data).toBeDefined())
    const settled = renders
    await act(() => store.recordQuestionAttempt('q-2', { correct: true }))
    expect(renders).toBe(settled)
  })

  it('switches records when the ID changes', async () => {
    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.recordQuestionAttempt('q-2', { correct: false })
    const { result, rerender } = renderHook(({ id }) => useQuestionProgress(id), {
      wrapper,
      initialProps: { id: 'q-1' },
    })
    await waitFor(() => expect(result.current.data?.id).toBe('q-1'))
    rerender({ id: 'q-2' })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data?.id).toBe('q-2'))
  })

  it('lists a store and refreshes after a merge', async () => {
    const { result } = renderHook(() => useProgressList('questionProgress'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([]))

    const other = await openProgressStore({ dbName: 'other' })
    await other.recordQuestionAttempt('q-9', { correct: true })
    const blob = await other.exportAll()
    other.close()

    await act(() => store.mergeRecords(blob))
    await waitFor(() => expect(result.current.data?.map((r) => r.id)).toEqual(['q-9']))
  })

  it('reads settings', async () => {
    await store.updateSettings({ examDate: '2027-03-01' })
    const { result } = renderHook(() => useSettings(), { wrapper })
    await waitFor(() => expect(result.current.data?.examDate).toBe('2027-03-01'))
  })

  it('exposes the store for writes', async () => {
    const { result } = renderHook(() => useProgressStore(), { wrapper })
    await waitFor(() => expect(result.current.store).toBe(store))
  })

  it('unsubscribes on unmount', async () => {
    const unsubscribe = vi.fn()
    const subscribe = store.subscribe.bind(store)
    vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
      const off = subscribe(listener)
      return () => {
        unsubscribe()
        off()
      }
    })
    const { result, unmount } = renderHook(() => useQuestionProgress('q-1'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(store.subscribe).toHaveBeenCalledTimes(1)
    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('reports an error from useProgressStore when the store fails to open', async () => {
    const failing = Promise.reject(new Error('no IndexedDB'))
    failing.catch(() => {})
    const { result } = renderHook(() => useProgressStore(), {
      wrapper: ({ children }) => (
        <ProgressStoreProvider store={failing}>{children}</ProgressStoreProvider>
      ),
    })
    await waitFor(() => expect(result.current.error?.message).toBe('no IndexedDB'))
    expect(result.current.store).toBeUndefined()
  })

  it('surfaces the reload error once the store is closed by an upgrade', async () => {
    const { result } = renderHook(() => useSettings(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    const upgraded = await openProgressStore({
      dbName: 'hooks',
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    await waitFor(() => expect(result.current.error?.message).toMatch(/Reload the page/))
    upgraded.close()
  })

  it('reports a store that fails to open', async () => {
    const failing = Promise.reject(new Error('no IndexedDB'))
    failing.catch(() => {})
    const { result } = renderHook(() => useSettings(), {
      wrapper: ({ children }) => (
        <ProgressStoreProvider store={failing}>{children}</ProgressStoreProvider>
      ),
    })
    await waitFor(() => expect(result.current.error?.message).toBe('no IndexedDB'))
    expect(result.current.loading).toBe(false)
  })
})
