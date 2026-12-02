/**
 * Every theme file must define exactly the same colour tokens, so swapping the
 * import in src/index.css never leaves a utility class without a colour.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = join(process.cwd(), 'src/themes')
const files = readdirSync(dir).filter((f) => f.endsWith('.css'))

function tokens(file: string): Map<string, string> {
  const css = readFileSync(join(dir, file), 'utf8')
  return new Map(
    [...css.matchAll(/(--color-[a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  )
}

/** WCAG relative luminance contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('themes', () => {
  const reference = tokens('teal.css')

  it('has the active theme and the kept alternatives', () => {
    expect(files.sort()).toEqual(['amber.css', 'indigo.css', 'teal.css'])
    expect(readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')).toMatch(
      /@import '\.\/themes\/teal\.css';/,
    )
    expect(reference.size).toBe(11)
  })

  it.each(files)('%s defines the same colour tokens as teal.css', (file) => {
    expect([...tokens(file).keys()].sort()).toEqual([...reference.keys()].sort())
  })

  it('keeps colour tokens out of src/index.css, so the import alone decides the theme', () => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).not.toMatch(/--color-[a-z-]+\s*:/)
  })

  it('computes WCAG contrast correctly', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
  })

  it.each(files)('%s keeps status colours readable on surfaces (WCAG AA)', (file) => {
    const t = tokens(file)
    for (const fg of ['--color-success', '--color-warning', '--color-danger']) {
      for (const bg of ['--color-background', '--color-surface', '--color-surface-raised']) {
        expect(contrast(t.get(fg)!, t.get(bg)!)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(files)('%s keeps text, muted text and accent readable (WCAG AA)', (file) => {
    const t = tokens(file)
    for (const bg of ['--color-background', '--color-surface', '--color-surface-raised']) {
      expect(contrast(t.get('--color-text')!, t.get(bg)!)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.get('--color-text-muted')!, t.get(bg)!)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.get('--color-accent')!, t.get(bg)!)).toBeGreaterThanOrEqual(4.5)
    }
    expect(
      contrast(t.get('--color-accent-contrast')!, t.get('--color-accent')!),
    ).toBeGreaterThanOrEqual(4.5)
  })
})
