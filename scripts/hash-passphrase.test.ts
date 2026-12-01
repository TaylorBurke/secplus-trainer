// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseSecretHash, verifyPassphrase } from '../functions/_lib/passphrase'
import {
  CUSTOM_MIN_LENGTH,
  SALT_BYTES,
  entriesProblem,
  isRepeatedPattern,
  generatePassphrase,
  makeSecretHash,
  parseArgs,
  passphraseProblem,
  stripTrailingNewline,
  upsertDevVars,
} from './hash-passphrase'

const SCRIPT = join(import.meta.dirname, 'hash-passphrase.ts')

/** Runs the script as the README does: flags in argv, any custom passphrase on stdin only. */
function runScript(args: string[], stdin = '', env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--import', 'tsx', SCRIPT, ...args], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hash-passphrase-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('hash-passphrase helpers', () => {
  it('parses flags and refuses anything that could be a passphrase', () => {
    expect(parseArgs([])).toEqual({ custom: false, devVars: false })
    expect(parseArgs(['--custom', '--dev-vars'])).toEqual({ custom: true, devVars: true })
    for (const arg of ['my secret words', '-dashed-secret-words', '--passphrase']) {
      const problem = parseArgs([arg])
      expect(problem).toMatch(/^unknown argument/)
      expect(problem).toMatch(/never taken from arguments/)
      expect(problem).not.toContain(arg)
    }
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
    const ok = 'Kq7-mZ2pR9vX4wT8nB3y'
    expect(ok).toHaveLength(CUSTOM_MIN_LENGTH)
    expect(passphraseProblem(ok)).toBeNull()
    expect(passphraseProblem('a fine passphrase of length')).toBeNull()
    expect(passphraseProblem(ok.slice(1))).toMatch(/at least 20/)
    expect(passphraseProblem('')).toMatch(/empty/)
    expect(passphraseProblem(` ${ok}`)).toMatch(/spaces/)
    expect(passphraseProblem(`tab\t${ok}`)).toMatch(/ASCII/)
    expect(passphraseProblem(`café ${ok}`)).toMatch(/ASCII/)
  })

  it('rejects low-entropy custom passphrases', () => {
    for (const weak of [
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      'abababababababababababab',
      'abcabcabcabcabcabcabcabcab',
      'password1password1password1',
      'aabbccddeeaabbccddeeaabb',
    ]) {
      expect(passphraseProblem(weak)).toMatch(/low-entropy/)
    }
    expect(isRepeatedPattern('abcabcab')).toBe(true)
    expect(isRepeatedPattern('abcabd')).toBe(false)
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

  it('keeps blank lines and the existing line ending in .dev.vars', () => {
    expect(upsertDevVars('# local\n\nOTHER=1\n\n', 'aa:bb')).toBe(
      '# local\n\nOTHER=1\n\nSYNC_SECRET_HASH=aa:bb\n',
    )
    expect(upsertDevVars('A=1\r\n\r\nSYNC_SECRET_HASH=old\r\nB=2\r\n', 'aa:bb')).toBe(
      'A=1\r\n\r\nSYNC_SECRET_HASH=aa:bb\r\nB=2\r\n',
    )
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

  it('refuses a passphrase given as an argument without echoing it', () => {
    for (const arg of ['correct horse battery staple', '-correct-horse-battery']) {
      const result = runScript([arg])
      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).not.toContain(arg)
    }
  })

  it('--dev-vars writes a private file, keeps its lines, and leaves no temp file', async () => {
    const dir = tempDir()
    const target = join(dir, '.dev.vars')
    writeFileSync(target, 'OTHER=1\r\n\r\nSYNC_SECRET_HASH=old\r\n')
    const result = runScript(['--dev-vars'], '', { HASH_PASSPHRASE_DEV_VARS: target })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toMatch(/Wrote SYNC_SECRET_HASH to \.dev\.vars/)

    const text = readFileSync(target, 'utf8')
    expect(text).toMatch(/^OTHER=1\r\n\r\nSYNC_SECRET_HASH=[0-9a-f]{32}:[0-9a-f]{64}\r\n$/)
    expect(statSync(target).mode & 0o777).toBe(0o600)
    expect(readdirSync(dir)).toEqual(['.dev.vars'])

    const passphrase = result.stderr.match(/^ {2}([A-Za-z0-9_-]{32})$/m)![1]
    const secret = parseSecretHash(text.split(/\r?\n/)[2].split('=')[1])
    expect(await verifyPassphrase(passphrase, secret!)).toBe(true)
  })

  it('--dev-vars failure prints one clear line and never shows the passphrase', () => {
    const target = join(tempDir(), 'missing-dir', '.dev.vars')
    const result = runScript(['--dev-vars'], '', { HASH_PASSPHRASE_DEV_VARS: target })
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(
      'hash-passphrase: could not write .dev.vars (ENOENT); nothing was changed',
    )
  })
})
