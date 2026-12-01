/**
 * npm run -s hash-passphrase
 *
 * Reads the sync passphrase from stdin and prints the value to store as the SYNC_SECRET_HASH
 * secret ("<salt>:<hash>", see functions/_lib/passphrase.ts). The passphrase is never taken from
 * argv, so it stays out of shell history and process listings. In a terminal it prompts twice
 * with echo off; piped input is read up to EOF, minus one trailing newline.
 */
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bytesToHex, hashPassphrase } from '../functions/_lib/passphrase'

export const RECOMMENDED_MIN_LENGTH = 24
export const SALT_BYTES = 16

/** Drops exactly one trailing line break, so `printf 'x\n'` and a typed line both hash `x`. */
export function stripTrailingNewline(raw: string): string {
  return raw.replace(/\r?\n$/, '')
}

/**
 * Returns a reason the passphrase cannot be used, or null. It travels in an HTTP header, so it
 * must be printable ASCII without leading or trailing spaces (browsers and Cloudflare trim them).
 */
export function passphraseProblem(passphrase: string): string | null {
  if (passphrase.length === 0) return 'the passphrase is empty'
  if (!/^[\x20-\x7e]+$/.test(passphrase)) {
    return 'use printable ASCII only (letters, digits, punctuation, spaces); no tabs, line breaks or accented characters'
  }
  if (passphrase.trim() !== passphrase) return 'remove leading or trailing spaces'
  return null
}

export async function makeSecretHash(
  passphrase: string,
  salt: Uint8Array = randomBytes(SALT_BYTES),
): Promise<string> {
  return `${bytesToHex(salt)}:${bytesToHex(await hashPassphrase(passphrase, salt))}`
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  let text = ''
  stream.setEncoding('utf8')
  for await (const chunk of stream) text += chunk
  return text
}

/** Reads one line from the terminal without echoing it. */
function promptHidden(prompt: string): Promise<string> {
  const stdin = process.stdin
  // Echo goes off before the prompt appears, so nothing typed after it is shown.
  stdin.setRawMode(true)
  process.stderr.write(prompt)
  return new Promise((resolve, reject) => {
    let value = ''
    const done = (err?: Error) => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stderr.write('\n')
      if (err) reject(err)
      else resolve(value)
    }
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done()
        if (ch === '\u0003' || ch === '\u0004') return done(new Error('cancelled'))
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else value += ch
      }
    }
    stdin.setEncoding('utf8')
    stdin.on('data', onData)
    stdin.resume()
  })
}

async function readPassphrase(): Promise<string> {
  if (!process.stdin.isTTY) return stripTrailingNewline(await readAll(process.stdin))
  const first = await promptHidden('Sync passphrase: ')
  const second = await promptHidden('Repeat it: ')
  if (first !== second) throw new Error('the two entries do not match')
  return first
}

async function main(): Promise<number> {
  let passphrase: string
  try {
    passphrase = await readPassphrase()
  } catch (err) {
    console.error(`hash-passphrase: ${(err as Error).message}`)
    return 1
  }
  const problem = passphraseProblem(passphrase)
  if (problem) {
    console.error(`hash-passphrase: ${problem}`)
    return 1
  }
  if (passphrase.length < RECOMMENDED_MIN_LENGTH) {
    console.error(
      `hash-passphrase: warning: ${passphrase.length} characters is short. Use a long random ` +
        `passphrase (${RECOMMENDED_MIN_LENGTH}+ characters, e.g. from a password manager).`,
    )
  }
  console.log(await makeSecretHash(passphrase))
  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = await main()
}
