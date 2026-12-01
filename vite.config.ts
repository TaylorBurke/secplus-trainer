import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // A waiting worker is only activated when the user taps "Reload" (never mid-quiz).
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Security+ Trainer',
        short_name: 'Sec+ Trainer',
        description: 'Study app for the CompTIA Security+ exam.',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        // Match --color-surface and --color-background in src/index.css.
        theme_color: '#121820',
        background_color: '#0b0f14',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Content JSON is bundled into the JS chunks by import.meta.glob, so js is the content.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: '/index.html',
        // Never serve the app shell for API paths.
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        // Sync must always hit the network: explicit NetworkOnly, no cache, no fallback.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Agent worktrees live under .claude/; never collect their tests.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
