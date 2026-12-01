import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkServiceWorker } from './check-sw'
import { API_PATH, MAX_PRECACHE_BYTES, workboxOptions } from './pwa-options'

describe('workbox options', () => {
  it('keeps /api network-only', () => {
    const rule = workboxOptions.runtimeCaching?.find((r) => r.handler === 'NetworkOnly')
    expect(rule).toBeDefined()
    const match = rule!.urlPattern as (ctx: { url: URL }) => boolean
    for (const p of ['/api', '/api/', '/api/sync'])
      expect(match({ url: new URL(p, 'https://x.test') })).toBe(true)
    for (const p of ['/apiary', '/cards', '/'])
      expect(match({ url: new URL(p, 'https://x.test') })).toBe(false)
  })

  it('keeps every runtime urlPattern function self-contained, as Workbox serialises it', () => {
    // Workbox writes function urlPatterns into sw.js via toString(); re-create each one from
    // its source in an isolated scope so references to outer names fail here, not in production.
    for (const rule of workboxOptions.runtimeCaching ?? []) {
      if (typeof rule.urlPattern !== 'function') continue
      const isolated = new Function(
        `"use strict"; return (${rule.urlPattern.toString()})`,
      )() as (ctx: { url: URL }) => boolean
      // The inline literal must agree with API_PATH (used by the denylist) on every path.
      for (const p of ['/api', '/api/', '/api/sync', '/apiary', '/cards', '/', '/v1/api']) {
        expect(isolated({ url: new URL(p, 'https://x.test') })).toBe(API_PATH.test(p))
      }
    }
  })

  it('denies /api and /api/... from the navigation fallback', () => {
    const deny = workboxOptions.navigateFallbackDenylist!
    expect(deny).toContain(API_PATH)
    for (const p of ['/api', '/api/', '/api/sync']) expect(deny.some((r) => r.test(p))).toBe(true)
    expect(deny.some((r) => r.test('/cards'))).toBe(false)
    expect(deny.some((r) => r.test('/apiary'))).toBe(false)
  })

  it('allows large content chunks into the precache', () => {
    expect(workboxOptions.maximumFileSizeToCacheInBytes).toBe(MAX_PRECACHE_BYTES)
  })
})

const good =
  'e.registerRoute(new e.NavigationRoute(h,{denylist:[/^\\/api(?:\\/|$)/]}));' +
  'e.registerRoute(({url:e})=>/^\\/api(?:\\/|$)/.test(e.pathname),new e.NetworkOnly);' +
  'e.precacheAndRoute([{url:"index.html",revision:"1"},{url:"assets/a.js",revision:null}])'

describe('checkServiceWorker', () => {
  it('accepts a good worker', () => {
    expect(checkServiceWorker(good, () => 10)).toEqual([])
  })
  it('flags missing NetworkOnly, denylist and oversized files', () => {
    expect(checkServiceWorker(good.replace('NetworkOnly', 'Other'), () => 10)).not.toEqual([])
    expect(checkServiceWorker(good.replace('denylist', 'x'), () => 10)).not.toEqual([])
    expect(checkServiceWorker(good, () => MAX_PRECACHE_BYTES + 1)).not.toEqual([])
    expect(checkServiceWorker(good, () => undefined)).not.toEqual([])
  })

  it('flags a route matcher that references an outer name (the shipped API_PATH bug)', () => {
    const broken = good.replace(
      '({url:e})=>/^\\/api(?:\\/|$)/.test(e.pathname)',
      '({url:e})=>API_PATH.test(e.pathname)',
    )
    expect(broken).not.toEqual(good)
    expect(checkServiceWorker(broken, () => 10)).not.toEqual([])
  })

  it('flags a worker whose /api route matcher is missing', () => {
    const noMatcher = good.replace('/^\\/api(?:\\/|$)/.test(e.pathname)', 'true')
    expect(noMatcher).not.toEqual(good)
    expect(checkServiceWorker(noMatcher, () => 10).join(' ')).toMatch(/route matcher/)
  })
})

// Guarded: only runs when a build exists (the build script also runs check:sw unconditionally).
const dist = join(process.cwd(), 'dist')
describe.skipIf(!existsSync(join(dist, 'sw.js')))('built dist/sw.js', () => {
  it('keeps /api network-only and files under the size limit', () => {
    const problems = checkServiceWorker(readFileSync(join(dist, 'sw.js'), 'utf8'), (u) =>
      existsSync(join(dist, u)) ? statSync(join(dist, u)).size : undefined,
    )
    expect(problems).toEqual([])
  })
})
