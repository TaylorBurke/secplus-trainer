// Acceptance criterion for #7: the engine has no dependency on the store or
// UI; progress is passed in. Parse every engine source with the TypeScript
// compiler and check each module it loads and each browser global it touches.
import ts from 'typescript'

const sources = import.meta.glob<string>(['./*.ts', '!./*.test.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
})

/** Modules the engine may load: its own files and the content schema (types only). */
const ALLOWED = /^(\.\/[a-z]+|\.\.\/content\/schema)$/

const BROWSER_GLOBALS = new Set([
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
])

/** Every module specifier in a file, whatever the import form. */
function moduleSpecifiers(file: ts.SourceFile): string[] {
  const out: string[] = []
  const literal = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) out.push(node.text)
    else if (node) out.push(`<non-literal: ${node.getText(file)}>`)
  }
  const visit = (node: ts.Node) => {
    // import x from 'm', import 'm', import type ..., export ... from 'm'
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) literal(node.moduleSpecifier)
    }
    // import x = require('m')
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      literal(node.moduleReference.expression)
    }
    if (ts.isCallExpression(node)) {
      // import('m')
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) literal(node.arguments[0])
      // require('m')
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        literal(node.arguments[0])
      }
    }
    // type X = import('m').Y
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal(node.argument.literal)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return out
}

/** Browser globals used as identifiers in code (comments and strings don't count). */
function browserGlobals(file: ts.SourceFile): string[] {
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.has(node.text)) {
      // Skip property names such as `foo.window`.
      const parent = node.parent
      if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) out.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return out
}

const parse = (name: string, src: string) =>
  ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

describe('boundary checker', () => {
  it('sees every import form, with either quote style', () => {
    const src = [
      `import a from "../store"`,
      `import 'react'`,
      `import type { B } from '../store/types'`,
      `export * from "./ok"`,
      `export { c } from '../../store'`,
      `import d = require('idb')`,
      `const e = await import("../store/hooks")`,
      `const f = require('fake')`,
      `type G = import('../store').ProgressStore`,
    ].join('\n')
    expect(moduleSpecifiers(parse('x.ts', src))).toEqual([
      '../store',
      'react',
      '../store/types',
      './ok',
      '../../store',
      'idb',
      '../store/hooks',
      'fake',
      '../store',
    ])
  })

  it('sees browser globals in code but not in comments or property names', () => {
    const src = [
      `// the recent window of attempts`,
      `const s = 'document'`,
      `const t = obj.window`,
      `window.addEventListener('x', f)`,
      `const db = indexedDB`,
    ].join('\n')
    expect(browserGlobals(parse('x.ts', src))).toEqual(['window', 'indexedDB'])
  })
})

describe('quiz engine boundaries', () => {
  it('finds the engine sources', () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['./session.ts', './select.ts']))
  })

  it.each(Object.entries(sources))(
    '%s loads only engine and content-schema modules',
    (name, src) => {
      const file = parse(name, src)
      expect(moduleSpecifiers(file).filter((s) => !ALLOWED.test(s))).toEqual([])
      expect(browserGlobals(file)).toEqual([])
    },
  )

  it.each(Object.entries(sources))('%s imports the content schema for types only', (name, src) => {
    const file = parse(name, src)
    for (const stmt of file.statements) {
      if (
        ts.isImportDeclaration(stmt) &&
        ts.isStringLiteral(stmt.moduleSpecifier) &&
        stmt.moduleSpecifier.text === '../content/schema'
      ) {
        expect(stmt.importClause?.isTypeOnly).toBe(true)
      }
    }
  })
})
