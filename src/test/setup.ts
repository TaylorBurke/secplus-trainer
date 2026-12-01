import '@testing-library/jest-dom/vitest'
// In-memory IndexedDB for the progress store; tests that need isolation
// replace globalThis.indexedDB with a fresh IDBFactory.
import 'fake-indexeddb/auto'
