// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSecretHash, verifyPassphrase } from '../functions/_lib/passphrase'
import {
  SALT_BYTES,
  makeSecretHash,
  passphraseProblem,
  stripTrailingNewline,
} from './hash-passphrase'

const SCRIPT = join(import.meta.dirname, 'hash-passphrase.ts')

/** Runs the script the way the README does, with the passphrase on stdin only. */
function runScript(stdin: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', SCRIPT], {
    input: stdin,
    encoding: 'utf8',
  })
}

describe('hash-passphrase', () => {
  it('strips exactly one trailing newline', () => {
    expect(stripTrailingNewline('abc\n')).toBe('abc')
    expect(stripTrailingNewline('abc\r\n')).toBe('abc')
    expect(stripTrailingNewline('abc\n\n')).toBe('abc\n')
    expect(stripTrailingNewline('abc')).toBe('abc')
  })

  it('rejects passphrases that cannot travel in an Authorization header', () => {
    expect(passphraseProblem('a fine passphrase')).toBeNull()
    expect(passphraseProblem('')).toMatch(/empty/)
    expect(passphraseProblem(' padded')).toMatch(/spaces/)
    expect(passphraseProblem('tab\there')).toMatch(/ASCII/)
    expect(passphraseProblem('café au lait')).toMatch(/ASCII/)
  })

  it('produces salt:hash that the function accepts', async () => {
    const value = await makeSecretHash('test-only passphrase')
    const secret = parseSecretHash(value)
    expect(secret).not.toBeNull()
    expect(secret!.salt).toHaveLength(SALT_BYTES)
    expect(await verifyPassphrase('test-only passphrase', secret!)).toBe(true)
    expect(await verifyPassphrase('test-only passphrasE', secret!)).toBe(false)
  })

  it('uses a fresh salt each time', async () => {
    expect(await makeSecretHash('same input')).not.toBe(await makeSecretHash('same input'))
  })

  it('reads stdin and prints a value the function accepts', async () => {
    const passphrase = 'test-only passphrase read from stdin, long enough'
    const result = runScript(`${passphrase}\n`)
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const secret = parseSecretHash(result.stdout)
    expect(secret).not.toBeNull()
    expect(await verifyPassphrase(passphrase, secret!)).toBe(true)
  })

  it('warns about a short passphrase and fails on an unusable one', () => {
    const short = runScript('short\n')
    expect(short.status).toBe(0)
    expect(short.stderr).toMatch(/warning/)

    const bad = runScript(' padded passphrase that is otherwise long\n')
    expect(bad.status).toBe(1)
    expect(bad.stdout).toBe('')
  })
})
