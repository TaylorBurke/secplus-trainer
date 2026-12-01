/**
 * npm run check:sw [-- <distDir>]
 *
 * Runs after `vite build`. Fails (exit 1) unless dist/sw.js keeps /api network-only and out of the
 * navigation fallback, and no precached file is over the size limit (Workbox would otherwise only
 * warn and silently leave the file out of the precache).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { API_PATH, MAX_PRECACHE_BYTES } from './pwa-options'

/** Problems found in a generated service worker; empty when it is fine. */
export function checkServiceWorker(
  sw: string,
  sizeOf: (precachedUrl: string) => number | undefined,
): string[] {
  const problems: string[] = []
  // Minified output keeps regex literals verbatim, so the source of API_PATH appears as-is.
  const apiRegex = `/${API_PATH.source}/`
  if (!sw.includes('NetworkOnly')) problems.push('no NetworkOnly route in sw.js')
  // The route matcher must carry the regex inline: a function copied into sw.js can't see
  // module-level names, so a reference like API_PATH would throw at runtime.
  if (!sw.includes(`${apiRegex}.test(`))
    problems.push(`API route matcher ${apiRegex}.test( missing from sw.js`)
  if (/\bAPI_PATH\b/.test(sw))
    problems.push('sw.js references API_PATH, which is undefined in the worker')
  const denylist = /denylist:\[([^\]]*)\]/.exec(sw)
  if (!denylist || !denylist[1].includes(apiRegex)) {
    problems.push('navigation fallback denylist does not contain the /api matcher')
  }
  const urls = [...sw.matchAll(/\{url:"([^"]+)",revision:/g)].map((m) => m[1])
  if (urls.length === 0) problems.push('sw.js has an empty precache')
  for (const url of urls) {
    const size = sizeOf(url)
    if (size === undefined) problems.push(`precached file missing from dist: ${url}`)
    else if (size > MAX_PRECACHE_BYTES) problems.push(`precached file too large: ${url} (${size})`)
  }
  return problems
}

function main() {
  const dist = resolve(process.argv[2] ?? 'dist')
  const swPath = join(dist, 'sw.js')
  if (!existsSync(swPath)) {
    console.error(`check:sw: ${swPath} not found (run vite build first)`)
    process.exit(1)
  }
  const problems = checkServiceWorker(readFileSync(swPath, 'utf8'), (url) => {
    const p = join(dist, url)
    return existsSync(p) ? statSync(p).size : undefined
  })
  for (const p of problems) console.error(`check:sw: ${p}`)
  if (problems.length > 0) process.exit(1)
  console.log('check:sw: ok')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
