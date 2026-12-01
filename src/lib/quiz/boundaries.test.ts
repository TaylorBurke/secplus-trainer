// Acceptance criterion for #7: the engine has no dependency on the store or
// UI; progress is passed in. Check every engine source file's imports.
const sources = import.meta.glob<string>(['./*.ts', '!./*.test.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
})

describe('quiz engine boundaries', () => {
  it('finds the engine sources', () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['./session.ts', './select.ts']))
  })

  it.each(Object.entries(sources))(
    '%s imports only engine and content-schema modules',
    (_, src) => {
      const specifiers = [...src.matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1])
      for (const s of specifiers) {
        expect(s === '../content/schema' || /^\.\/[a-z]+$/.test(s)).toBe(true)
      }
      expect(src).not.toMatch(/\b(window|document|localStorage|sessionStorage|indexedDB)\.[a-zA-Z]/)
    },
  )
})
