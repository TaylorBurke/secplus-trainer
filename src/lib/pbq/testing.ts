/**
 * Test fixtures: the valid PBQ fixtures the content validator uses, parsed
 * through the schema so they are typed and proven valid. Test-only (Vite glob).
 */
import { PbqSchema, type Pbq } from '../content/schema'
import type { PbqOf } from './types'

const modules = import.meta.glob<unknown>('/scripts/fixtures/content/valid/pbqs/*.json', {
  eager: true,
  import: 'default',
})

/** Every valid fixture PBQ, sorted by ID. */
export const fixturePbqs: Pbq[] = Object.values(modules)
  .map((m) => PbqSchema.parse(m))
  .sort((a, b) => (a.id < b.id ? -1 : 1))

function only<T extends Pbq['type']>(type: T): PbqOf<T> {
  const p = fixturePbqs.find((x) => x.type === type)
  if (!p) throw new Error(`no ${type} fixture`)
  return p as PbqOf<T>
}

export const matchFixture = only('match')
export const orderingFixture = only('ordering')
export const logAnalysisFixture = only('log-analysis')
export const configFillFixture = only('config-fill')
