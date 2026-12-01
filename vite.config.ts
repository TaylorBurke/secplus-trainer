import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { configDefaults, defineConfig } from 'vitest/config'
import { workboxOptions } from './scripts/pwa-options'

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
      workbox: workboxOptions,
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
