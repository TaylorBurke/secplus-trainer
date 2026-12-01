// Sync API: one JSON blob in KV, guarded by a passphrase. See README "Sync API" for the contract.

import { json, jsonError, jsonText } from './http'
import { parseSecretHash, verifyPassphrase } from './passphrase'

export interface SyncEnv {
  SYNC_KV?: KVNamespace
  SYNC_SECRET_HASH?: string
}

export interface SyncOptions {
  /** Waits after a failed auth attempt. Injectable so tests do not sleep for real. */
  sleep?: (ms: number) => Promise<void>
  newVersion?: () => string
  now?: () => Date
}

interface BlobMetadata {
  version: string
  updatedAt: string
}

export const SYNC_KEY = 'sync-blob'
export const MAX_BODY_BYTES = 2 * 1024 * 1024
export const AUTH_FAILURE_DELAY_MS = 1000

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function handleSync(
  request: Request,
  env: SyncEnv,
  options: SyncOptions = {},
): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError(403, 'cross-origin requests are not allowed')

  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'PUT') {
    return jsonError(405, 'method not allowed', { Allow: 'GET, PUT' })
  }

  // Fail closed: without a valid hash or a KV binding nobody can authenticate.
  const secret = parseSecretHash(env.SYNC_SECRET_HASH)
  const kv = env.SYNC_KV
  if (!secret || !kv) return jsonError(503, 'sync is not configured')

  const passphrase = bearerToken(request)
  if (passphrase === null || !(await verifyPassphrase(passphrase, secret))) {
    await (options.sleep ?? defaultSleep)(AUTH_FAILURE_DELAY_MS)
    return jsonError(401, 'unauthorized', { 'WWW-Authenticate': 'Bearer' })
  }

  return method === 'GET' ? getBlob(kv) : putBlob(request, kv, options)
}

async function getBlob(kv: KVNamespace): Promise<Response> {
  const { value, metadata } = await kv.getWithMetadata<BlobMetadata>(SYNC_KEY, 'text')
  if (value === null) {
    return json(200, { version: null, updatedAt: null, data: null })
  }
  const version = metadata?.version ?? null
  // The stored text was validated as a JSON object on PUT, so it can be spliced in as is.
  const body = `{"version":${JSON.stringify(version)},"updatedAt":${JSON.stringify(metadata?.updatedAt ?? null)},"data":${value}}`
  return jsonText(200, body, version ? { ETag: etag(version) } : {})
}

async function putBlob(request: Request, kv: KVNamespace, options: SyncOptions): Promise<Response> {
  if (!isJsonContentType(request.headers.get('Content-Type'))) {
    return jsonError(415, 'Content-Type must be application/json')
  }

  const ifMatch = request.headers.get('If-Match')
  const ifNoneMatch = request.headers.get('If-None-Match')
  if (ifMatch === null && ifNoneMatch === null) {
    return jsonError(428, 'If-Match (or If-None-Match: * for the first upload) is required')
  }

  const bytes = await readBodyWithLimit(request, MAX_BODY_BYTES)
  if (bytes === null) return jsonError(413, `body exceeds ${MAX_BODY_BYTES} bytes`)

  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return jsonError(400, 'body must be a JSON object')
    }
  } catch {
    return jsonError(400, 'body is not valid JSON')
  }

  // The If-Match check is BEST-EFFORT, not a lock. KV has no compare-and-set, and reads are
  // eventually consistent (a write can take about 60 s to reach other locations). So this read
  // can be stale, If-Match can pass against it, and the put can overwrite newer data written
  // from elsewhere. The client (#24) must therefore keep its local per-item records and re-merge
  // after every pull; a write lost here then comes back on the next sync from the device that
  // made it.
  const current = await kv.getWithMetadata<BlobMetadata>(SYNC_KEY, 'text')
  const exists = current.value !== null
  const currentVersion = exists ? (current.metadata?.version ?? '') : null
  if (!preconditionsPass(ifMatch, ifNoneMatch, currentVersion)) {
    return json(
      412,
      { error: 'version mismatch', version: currentVersion },
      currentVersion ? { ETag: etag(currentVersion) } : {},
    )
  }

  const metadata: BlobMetadata = {
    version: (options.newVersion ?? (() => crypto.randomUUID()))(),
    updatedAt: (options.now?.() ?? new Date()).toISOString(),
  }
  await kv.put(SYNC_KEY, text, { metadata })
  return json(200, metadata, { ETag: etag(metadata.version) })
}

function isSameOrigin(request: Request): boolean {
  // Browsers send Sec-Fetch-Site; anything other than same-origin (or a direct visit) is refused.
  // pages.dev preview subdomains count as same-site, so "same-site" is refused too.
  const site = request.headers.get('Sec-Fetch-Site')
  if (site !== null && site !== 'same-origin' && site !== 'none') return false
  const origin = request.headers.get('Origin')
  return origin === null || origin === new URL(request.url).origin
}

function bearerToken(request: Request): string | null {
  const match = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)
  return match ? match[1] : null
}

function isJsonContentType(value: string | null): boolean {
  return value?.split(';')[0].trim().toLowerCase() === 'application/json'
}

function etag(version: string): string {
  return `"${version}"`
}

/** Parses an entity-tag list such as `"a", W/"b"` into bare versions. Weak tags are accepted,
 * because Cloudflare may weaken an ETag when it compresses a response. */
function parseEtags(header: string): string[] {
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .map((tag) => (tag.startsWith('"') && tag.endsWith('"') ? tag.slice(1, -1) : tag))
    .filter((tag) => tag.length > 0)
}

function preconditionsPass(
  ifMatch: string | null,
  ifNoneMatch: string | null,
  currentVersion: string | null,
): boolean {
  if (ifMatch !== null) {
    if (currentVersion === null) return false
    const tags = ifMatch.trim() === '*' ? ['*'] : parseEtags(ifMatch)
    if (!tags.includes('*') && !tags.includes(currentVersion)) return false
  }
  if (ifNoneMatch !== null && currentVersion !== null) {
    const tags = ifNoneMatch.trim() === '*' ? ['*'] : parseEtags(ifNoneMatch)
    if (tags.includes('*') || tags.includes(currentVersion)) return false
  }
  return true
}

/** Reads the body, giving up as soon as it passes `limit` bytes. Returns null when too large. */
async function readBodyWithLimit(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('Content-Length'))
  if (Number.isFinite(declared) && declared > limit) return null
  if (!request.body) return new Uint8Array(0)

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
