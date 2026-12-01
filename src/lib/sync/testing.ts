/**
 * Test helper: an in-memory stand-in for `/api/sync` behind a `fetch`. It
 * follows the contract in README "Sync API" (and functions/_lib/sync.ts):
 * Bearer auth, ETag versions, If-Match / If-None-Match preconditions, and the
 * 401/412/413/415/428 responses. Hooks let a test slip another device's write
 * in between a client's GET and PUT, or overwrite the blob the way a PUT that
 * passed If-Match against a stale KV read would.
 */
import type { FetchLike } from './api'

export interface RecordedRequest {
  method: string
  ifMatch: string | null
  ifNoneMatch: string | null
}

const BODY_LIMIT = 2 * 1024 * 1024

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function parseTags(header: string): string[] {
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .map((t) => (t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t))
    .filter((t) => t.length > 0)
}

export class MockSyncServer {
  version: string | null = null
  /** Stored blob as JSON text, or null. */
  text: string | null = null
  requests: RecordedRequest[] = []
  /** When true, every request fails like a dropped connection. */
  down = false
  /** Forces this status for every request (for example 503). */
  forceStatus: number | undefined
  /** Awaited after a PUT's body is read and before its preconditions are checked. */
  beforePut: (() => Promise<void>) | undefined
  private versions = 0
  readonly passphrase: string

  constructor(passphrase: string) {
    this.passphrase = passphrase
  }

  /** The stored blob, parsed. */
  get data(): unknown {
    return this.text === null ? null : JSON.parse(this.text)
  }

  /** Replaces the blob without any precondition, as a PUT based on a stale read would. */
  overwrite(data: unknown): void {
    this.text = JSON.stringify(data)
    this.version = `v${++this.versions}`
  }

  count(method: string): number {
    return this.requests.filter((r) => r.method === method).length
  }

  fetch: FetchLike = async (_url, init) => {
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = new Headers(init.headers)
    this.requests.push({
      method,
      ifMatch: headers.get('If-Match'),
      ifNoneMatch: headers.get('If-None-Match'),
    })
    if (this.down) throw new TypeError('Failed to fetch')
    if (this.forceStatus !== undefined) return json(this.forceStatus, { error: 'forced' })
    if (headers.get('Authorization') !== `Bearer ${this.passphrase}`) {
      return json(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
    }
    if (method === 'GET') {
      return json(
        200,
        {
          version: this.version,
          updatedAt: this.version && '2026-12-01T00:00:00.000Z',
          data: this.data,
        },
        this.version ? { ETag: `"${this.version}"` } : {},
      )
    }
    if (method !== 'PUT') return json(405, { error: 'method not allowed' })
    if (headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
      return json(415, { error: 'Content-Type must be application/json' })
    }
    const ifMatch = headers.get('If-Match')
    const ifNoneMatch = headers.get('If-None-Match')
    if (ifMatch === null && ifNoneMatch === null)
      return json(428, { error: 'precondition required' })
    const body = typeof init.body === 'string' ? init.body : ''
    if (new TextEncoder().encode(body).length > BODY_LIMIT) return json(413, { error: 'too large' })
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return json(400, { error: 'body is not valid JSON' })
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return json(400, { error: 'body must be a JSON object' })
    }
    await this.beforePut?.()
    const current = this.version
    const matchOk =
      ifMatch === null ||
      (current !== null && (ifMatch.trim() === '*' || parseTags(ifMatch).includes(current)))
    const noneOk =
      ifNoneMatch === null ||
      current === null ||
      !(ifNoneMatch.trim() === '*' || parseTags(ifNoneMatch).includes(current))
    if (!matchOk || !noneOk) {
      return json(412, { error: 'version mismatch', version: current })
    }
    this.text = body
    this.version = `v${++this.versions}`
    return json(
      200,
      { version: this.version, updatedAt: '2026-12-01T00:00:00.000Z' },
      { ETag: `"${this.version}"` },
    )
  }
}
