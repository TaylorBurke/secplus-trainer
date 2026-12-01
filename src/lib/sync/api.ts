/**
 * HTTP client for the sync API (README "Sync API"). `fetch` is injected, so
 * tests can stand in a simulated server.
 */
import { SyncError } from './errors'

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** Body limit enforced by the server (`MAX_BODY_BYTES` in functions/_lib/sync.ts). */
export const SYNC_MAX_BODY_BYTES = 2 * 1024 * 1024

export const SYNC_URL = '/api/sync'

export interface RemoteBlob {
  /** Version to send back in `If-Match`; null when nothing is stored yet. */
  version: string | null
  /** The stored progress export, or null when nothing is stored yet. */
  data: unknown
}

export type PushResult =
  | { status: 'ok'; version: string }
  /** 412: the server copy changed since the pull (or already exists, for a first upload). */
  | { status: 'conflict' }

export interface SyncApi {
  /** `signal` cancels the request (rejects with reason `aborted`). */
  pull(passphrase: string, signal?: AbortSignal): Promise<RemoteBlob>
  /**
   * Uploads `body` (JSON text). `version` is what the pull returned: it is sent
   * as `If-Match`, or as `If-None-Match: *` when null (first upload).
   */
  push(
    passphrase: string,
    body: string,
    version: string | null,
    signal?: AbortSignal,
  ): Promise<PushResult>
}

export interface SyncApiOptions {
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike
  url?: string
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function createSyncApi(options: SyncApiOptions = {}): SyncApi {
  const doFetch: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const url = options.url ?? SYNC_URL

  async function request(passphrase: string, init: RequestInit & { headers: Headers }) {
    try {
      init.headers.set('Authorization', `Bearer ${passphrase}`)
    } catch (err) {
      // Headers.set throws TypeError for characters a header can't carry.
      throw new SyncError('invalid-passphrase', { cause: err })
    }
    if (init.signal?.aborted) throw new SyncError('aborted')
    try {
      return await doFetch(url, { ...init, cache: 'no-store', credentials: 'same-origin' })
    } catch (err) {
      throw new SyncError(init.signal?.aborted ? 'aborted' : 'network', { cause: err })
    }
  }

  async function readJson(res: Response): Promise<unknown> {
    try {
      return (await res.json()) as unknown
    } catch (err) {
      throw new SyncError('server', { status: res.status, cause: err })
    }
  }

  return {
    async pull(passphrase, signal) {
      const res = await request(passphrase, { method: 'GET', headers: new Headers(), signal })
      if (!res.ok) throw errorFor(res.status)
      const body = await readJson(res)
      if (!isObj(body)) throw new SyncError('server', { status: res.status })
      const { version, data } = body
      const validVersion = version === null || (typeof version === 'string' && version !== '')
      // Data without a version could never be updated (If-Match needs it), so treat it as broken.
      if (!validVersion || (data !== null && version === null)) {
        throw new SyncError('server', { status: res.status })
      }
      return { version, data }
    },

    async push(passphrase, body, version, signal) {
      if (new TextEncoder().encode(body).length > SYNC_MAX_BODY_BYTES) {
        throw new SyncError('too-large')
      }
      const headers = new Headers({ 'Content-Type': 'application/json' })
      if (version === null) headers.set('If-None-Match', '*')
      else headers.set('If-Match', `"${version}"`)
      const res = await request(passphrase, { method: 'PUT', headers, body, signal })
      if (res.status === 412) return { status: 'conflict' }
      if (!res.ok) throw errorFor(res.status)
      const result = await readJson(res)
      if (!isObj(result) || typeof result.version !== 'string') {
        throw new SyncError('server', { status: res.status })
      }
      return { status: 'ok', version: result.version }
    },
  }
}

function errorFor(status: number): SyncError {
  const reason =
    status === 401
      ? 'auth'
      : status === 413
        ? 'too-large'
        : status === 503
          ? 'unavailable'
          : 'server'
  return new SyncError(reason, { status })
}
