// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSecretHash, verifyPassphrase } from '../functions/_lib/passphrase'
import {
  CUSTOM_MIN_LENGTH,
  SALT_BYTES,
  entriesProblem,
  generatePassphrase,
  makeSecretHash,
  parseArgs,
  passphraseProblem,
  stripTrailingNewline,
  upsertDevVars,
} from './hash-passphrase'

const SCRIPT = join(import.meta.dirname, 'hash-passphrase.ts')

/** Runs the script as the README does: flags in argv, any custom passphrase on stdin only. */
function runScript(args: string[], stdin = '') {
  return spawnSync(process.execPath, ['--import', 'tsx', SCRIPT, ...args], {
    input: stdin,
    encoding: 'utf8',
  })
}

describe('hash-passphrase helpers', () => {
  it('parses flags and refuses anything that could be a passphrase', () => {
    expect(parseArgs([])).toEqual({ custom: false, devVars: false })
    expect(parseArgs(['--custom', '--dev-vars'])).toEqual({ custom: true, devVars: true })
    expect(parseArgs(['my secret words'])).toMatch(/never taken from arguments/)
    expect(parseArgs(['my secret words'])).not.toMatch(/secret words/)
    expect(parseArgs(['--passphrase'])).toMatch(/unknown argument "--passphrase"/)
  })

  it('generates 192-bit, header-safe passphrases', () => {
    const a = generatePassphrase()
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(a).not.toBe(generatePassphrase())
    expect(passphraseProblem(a)).toBeNull()
  })

  it('strips exactly one trailing newline', () => {
    expect(stripTrailingNewline('abc\n')).toBe('abc')
    expect(stripTrailingNewline('abc\r\n')).toBe('abc')
    expect(stripTrailingNewline('abc\n\n')).toBe('abc\n')
    expect(stripTrailingNewline('abc')).toBe('abc')
  })

  it('rejects custom passphrases that are short or cannot travel in a header', () => {
    const ok = 'x'.repeat(CUSTOM_MIN_LENGTH)
    expect(passphraseProblem(ok)).toBeNull()
    expect(passphraseProblem('a fine passphrase of length')).toBeNull()
    expect(passphraseProblem(ok.slice(1))).toMatch(/at least 20/)
    expect(passphraseProblem('')).toMatch(/empty/)
    expect(passphraseProblem(` ${ok}`)).toMatch(/spaces/)
    expect(passphraseProblem(`tab\t${ok}`)).toMatch(/ASCII/)
    expect(passphraseProblem(`café ${ok}`)).toMatch(/ASCII/)
  })

  it('requires the two hidden entries to match', () => {
    expect(entriesProblem('same entry', 'same entry')).toBeNull()
    expect(entriesProblem('same entry', 'same entrY')).toBe('the two entries do not match')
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

  it('sets SYNC_SECRET_HASH in .dev.vars and keeps other lines', () => {
    expect(upsertDevVars(null, 'aa:bb')).toBe('SYNC_SECRET_HASH=aa:bb\n')
    expect(upsertDevVars('OTHER=1\nSYNC_SECRET_HASH=old\n', 'aa:bb')).toBe(
      'OTHER=1\nSYNC_SECRET_HASH=aa:bb\n',
    )
    expect(upsertDevVars('OTHER=1', 'aa:bb')).toBe('OTHER=1\nSYNC_SECRET_HASH=aa:bb\n')
  })
})

describe('hash-passphrase script', () => {
  it('generates a passphrase by default: passphrase on stderr, matching hash on stdout', async () => {
    const result = runScript([])
    expect(result.status).toBe(0)
    expect(result.stderr).toMatch(/store this in your password manager/)
    const passphrase = result.stderr.match(/^ {2}([A-Za-z0-9_-]{32})$/m)?.[1]
    expect(passphrase).toBeDefined()
    expect(result.stdout).not.toContain(passphrase)
    const secret = parseSecretHash(result.stdout)
    expect(secret).not.toBeNull()
    expect(await verifyPassphrase(passphrase!, secret!)).toBe(true)
  })

  it('--custom reads stdin and prints a value the function accepts', async () => {
    const passphrase = 'test-only passphrase read from stdin, long enough'
    const result = runScript(['--custom'], `${passphrase}\n`)
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const secret = parseSecretHash(result.stdout)
    expect(secret).not.toBeNull()
    expect(await verifyPassphrase(passphrase, secret!)).toBe(true)
  })

  it('--custom refuses a short passphrase and prints nothing on stdout', () => {
    const result = runScript(['--custom'], 'too short\n')
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/at least 20/)
    expect(result.stdout).toBe('')
  })

  it('refuses a passphrase given as an argument', () => {
    const result = runScript(['correct horse battery staple'])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
  })
})
