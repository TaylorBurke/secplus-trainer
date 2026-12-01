import '@testing-library/jest-dom/vitest'
// In-memory IndexedDB for the progress store; tests that need isolation
// replace globalThis.indexedDB with a fresh IDBFactory.
import 'fake-indexeddb/auto'
import { configure } from '@testing-library/react'
// File reads and store writes can be slow on a busy machine.
configure({ asyncUtilTimeout: 4000 })
