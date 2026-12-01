import type { VitePWAOptions } from 'vite-plugin-pwa'

/** Largest file Workbox will precache. Content ships in the JS chunks, so leave headroom. */
export const MAX_PRECACHE_BYTES = 5 * 1024 * 1024

/** Matches /api and anything under /api/, nothing else (not /apiary). */
export const API_PATH = /^\/api(?:\/|$)/

export const workboxOptions: NonNullable<VitePWAOptions['workbox']> = {
  // Content JSON is bundled into the JS chunks by import.meta.glob, so js is the content.
  globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
  maximumFileSizeToCacheInBytes: MAX_PRECACHE_BYTES,
  navigateFallback: '/index.html',
  // Never serve the app shell for API paths.
  navigateFallbackDenylist: [API_PATH],
  cleanupOutdatedCaches: true,
  // Sync must always hit the network: explicit NetworkOnly, no cache, no fallback.
  runtimeCaching: [
    {
      // Workbox copies this function into sw.js as source text, so it must be
      // self-contained: no references to module-level names such as API_PATH.
      urlPattern: ({ url }) => /^\/api(?:\/|$)/.test(url.pathname),
      handler: 'NetworkOnly',
    },
  ],
}
