/**
 * npm run -s hash-passphrase [-- --custom] [-- --dev-vars]
 *
 * Makes the value for the SYNC_SECRET_HASH secret ("<salt>:<hash>", see
 * functions/_lib/passphrase.ts).
 *
 * By default it generates a random passphrase (192 bits), prints it once to stderr for your
 * password manager, and prints the hash to stdout. With --custom it reads your own passphrase
 * instead: prompted twice with echo off in a terminal, or read from piped stdin (one trailing
 * newline dropped). The passphrase is never taken from argv, so it stays out of shell history and
 * process listings. With --dev-vars the hash is written to .dev.vars (for wrangler pages dev)
 * instead of stdout, and only after everything else succeeded.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bytesToHex, hashPassphrase } from '../functions/_lib/passphrase'

export const GENERATED_BYTES = 24
export const CUSTOM_MIN_LENGTH = 20
export const CUSTOM_MIN_DISTINCT = 10
export const SALT_BYTES = 16
// HASH_PASSPHRASE_DEV_VARS overrides the target so tests can use a temp dir.
const devVarsPath = () =>
  process.env.HASH_PASSPHRASE_DEV_VARS ?? fileURLToPath(new URL('../.dev.vars', import.meta.url))

export interface Options {
  custom: boolean
  devVars: boolean
}

/** Parses flags. Anything else is refused, so a passphrase can't end up in argv by mistake. */
export function parseArgs(args: string[]): Options | string {
  const options: Options = { custom: false, devVars: false }
  for (const arg of args) {
    if (arg === '--custom') options.custom = true
    else if (arg === '--dev-vars') options.devVars = true
    else {
      // Never echo the value: it might be a passphrase typed in the wrong place.
      return 'unknown argument (only --custom and --dev-vars are accepted). The passphrase is never taken from arguments; use --custom and type or pipe it.'
    }
  }
  return options
}

/** A random passphrase: 24 bytes (192 bits) as 32 base64url characters, all header-safe. */
export function generatePassphrase(bytes: number = GENERATED_BYTES): string {
  return randomBytes(bytes).toString('base64url')
}

/** Drops exactly one trailing line break, so `printf 'x\n'` and a typed line both hash `x`. */
export function stripTrailingNewline(raw: string): string {
  return raw.replace(/\r?\n$/, '')
}

/**
 * Returns a reason a custom passphrase cannot be used, or null. It travels in an HTTP header, so
 * it must be printable ASCII without leading or trailing spaces (browsers and Cloudflare trim
 * them), and it must be long, because the stored hash is a single fast SHA-256.
 */
export function passphraseProblem(passphrase: string): string | null {
  if (passphrase.length === 0) return 'the passphrase is empty'
  if (!/^[\x20-\x7e]+$/.test(passphrase)) {
    return 'use printable ASCII only (letters, digits, punctuation, spaces); no tabs, line breaks or accented characters'
  }
  if (passphrase.trim() !== passphrase) return 'remove leading or trailing spaces'
  if (passphrase.length < CUSTOM_MIN_LENGTH) {
    return `use at least ${CUSTOM_MIN_LENGTH} characters, ideally random (or drop --custom to generate one)`
  }
  if (new Set(passphrase).size < CUSTOM_MIN_DISTINCT || isRepeatedPattern(passphrase)) {
    return 'this looks low-entropy (few distinct characters or a repeated pattern). Drop --custom and use the generated passphrase instead.'
  }
  return null
}

/** True when the text is one short unit repeated (the last copy may be cut off), e.g. "abcabcab". */
export function isRepeatedPattern(text: string): boolean {
  for (let unit = 1; unit <= text.length / 2; unit++) {
    let repeats = true
    for (let i = unit; i < text.length && repeats; i++) repeats = text[i] === text[i % unit]
    if (repeats) return true
  }
  return false
}

/** The two hidden entries must match, or a typo would lock you out. */
export function entriesProblem(first: string, second: string): string | null {
  return first === second ? null : 'the two entries do not match'
}

export async function makeSecretHash(
  passphrase: string,
  salt: Uint8Array = randomBytes(SALT_BYTES),
): Promise<string> {
  return `${bytesToHex(salt)}:${bytesToHex(await hashPassphrase(passphrase, salt))}`
}

/**
 * .dev.vars contents with SYNC_SECRET_HASH set to `value`. Every other line, blank lines included,
 * is kept as is, and the file's line ending (LF or CRLF) is reused.
 */
export function upsertDevVars(existing: string | null, value: string): string {
  const line = `SYNC_SECRET_HASH=${value}`
  const eol = existing?.includes('\r\n') ? '\r\n' : '\n'
  if (!existing) return `${line}${eol}`
  const lines = existing.split(/\r?\n/)
  if (lines[lines.length - 1] === '') lines.pop()
  const i = lines.findIndex((l) => /^\s*SYNC_SECRET_HASH\s*=/.test(l))
  if (i >= 0) lines[i] = line
  else lines.push(line)
  return `${lines.join(eol)}${eol}`
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  let text = ''
  stream.setEncoding('utf8')
  for await (const chunk of stream) text += chunk
  return text
}

/** Reads one line from the terminal without echoing it. The terminal is always restored. */
async function promptHidden(prompt: string): Promise<string> {
  const stdin = process.stdin
  let onData: ((chunk: string) => void) | undefined
  // Echo goes off before the prompt appears, so nothing typed after it is shown.
  stdin.setRawMode(true)
  try {
    process.stderr.write(prompt)
    return await new Promise<string>((resolve, reject) => {
      let value = ''
      onData = (chunk: string) => {
        for (const ch of chunk) {
          if (ch === '\r' || ch === '\n') return resolve(value)
          if (ch === '\u0003' || ch === '\u0004') return reject(new Error('cancelled'))
          if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
          else value += ch
        }
      }
      stdin.setEncoding('utf8')
      stdin.on('data', onData)
      stdin.resume()
    })
  } finally {
    if (onData) stdin.off('data', onData)
    stdin.setRawMode(false)
    stdin.pause()
    process.stderr.write('\n')
  }
}

async function readCustomPassphrase(): Promise<string> {
  if (!process.stdin.isTTY) return stripTrailingNewline(await readAll(process.stdin))
  const first = await promptHidden('Sync passphrase: ')
  const second = await promptHidden('Repeat it: ')
  const problem = entriesProblem(first, second)
  if (problem) throw new Error(problem)
  return first
}

/** Writes .dev.vars through a fresh, private temp file in the same directory, then renames it. */
function writeDevVars(value: string): void {
  const target = devVarsPath()
  const existing = existsSync(target) ? readFileSync(target, 'utf8') : null
  const tmp = join(dirname(target), `.dev.vars.${randomBytes(8).toString('hex')}.tmp`)
  try {
    writeFileSync(tmp, upsertDevVars(existing, value), { flag: 'wx', mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, target)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

async function main(args: string[]): Promise<number> {
  const fail = (message: string) => {
    console.error(`hash-passphrase: ${message}`)
    return 1
  }
  const options = parseArgs(args)
  if (typeof options === 'string') return fail(options)

  let passphrase: string
  if (options.custom) {
    try {
      passphrase = await readCustomPassphrase()
    } catch (err) {
      return fail((err as Error).message)
    }
    const problem = passphraseProblem(passphrase)
    if (problem) return fail(problem)
  } else {
    passphrase = generatePassphrase()
  }

  const value = await makeSecretHash(passphrase)
  // Write first, so a failed write never shows a passphrase that matches nothing.
  if (options.devVars) {
    try {
      writeDevVars(value)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      return fail(`could not write .dev.vars${code ? ` (${code})` : ''}; nothing was changed`)
    }
  }
  if (!options.custom) {
    console.error(
      'Generated passphrase (store this in your password manager; it is not shown again):\n' +
        `\n  ${passphrase}\n`,
    )
  }
  if (options.devVars) console.error('Wrote SYNC_SECRET_HASH to .dev.vars')
  else console.log(value)
  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = await main(process.argv.slice(2))
}
