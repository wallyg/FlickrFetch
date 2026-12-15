import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require('typescript') as typeof import('typescript')

// A screen that uses a name before the line that creates it crashes while it draws ("Cannot access 'resultRef' before
// initialization"). Edit tag did exactly that from 3.30 to 3.32: its finished screen used resultRef inside a .map(), and
// TypeScript says nothing about a name used inside a function, even one that runs at once. This reads every screen and finds
// a name used, while the screen draws, above the line that declares it in the same function. Code that runs later (a click
// handler, an effect, a callback) may use names declared below it; code inside .map(), .filter() and the like runs at once.

const SRC = join(process.cwd(), 'src/renderer')
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : [] })

type Node = import('typescript').Node
const NOW = new Set(['map', 'flatMap', 'filter', 'forEach', 'some', 'every', 'find', 'findIndex', 'reduce', 'sort'])
// A function that runs while the screen draws: one handed to .map() and its kin
const runsAtOnce = (fn: Node): boolean => {
  const call = fn.parent
  return !!call && ts.isCallExpression(call) && call.arguments.includes(fn as import('typescript').Expression) &&
    ts.isPropertyAccessExpression(call.expression) && NOW.has(call.expression.name.text)
}

export function usedBeforeDeclared(source: string, name = 'file.tsx'): string[] {
  const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const problems: string[] = []
  const checkBlock = (block: import('typescript').Block): void => {
    const declaredAt = new Map<string, number>()
    block.statements.forEach((st, i) => {
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
        const names: string[] = []
        const collect = (b: import('typescript').BindingName): void => { if (ts.isIdentifier(b)) names.push(b.text); else b.elements.forEach(e => { if (!ts.isOmittedExpression(e)) collect(e.name) }) }
        collect(d.name)
        for (const n of names) if (!declaredAt.has(n)) declaredAt.set(n, i)
      }
    })
    // Names declared closer in (an inner block, a loop, a callback's own parameters) are other variables of the same name
    const namesIn = (b: import('typescript').BindingName, out: Set<string>): void => { if (ts.isIdentifier(b)) out.add(b.text); else b.elements.forEach(e => { if (!ts.isOmittedExpression(e)) namesIn(e.name, out) }) }
    const ownNames = (x: Node): Set<string> => {
      const out = new Set<string>()
      if (ts.isBlock(x) || ts.isSourceFile(x)) for (const st of x.statements) { if (ts.isVariableStatement(st)) st.declarationList.declarations.forEach(d => namesIn(d.name, out)); else if (ts.isFunctionDeclaration(st) && st.name) out.add(st.name.text) }
      if ((ts.isForStatement(x) || ts.isForOfStatement(x) || ts.isForInStatement(x)) && x.initializer && ts.isVariableDeclarationList(x.initializer)) x.initializer.declarations.forEach(d => namesIn(d.name, out))
      if (ts.isCatchClause(x) && x.variableDeclaration) namesIn(x.variableDeclaration.name, out)
      if (ts.isFunctionLike(x)) (x as import('typescript').SignatureDeclaration).parameters.forEach(pr => namesIn(pr.name, out))
      return out
    }
    block.statements.forEach((st, i) => {
      const visit = (x: Node, now: boolean, shadow: Set<string>): void => {
        if (ts.isFunctionLike(x) && x !== st) { if (now && runsAtOnce(x)) { const sh = new Set([...shadow, ...ownNames(x)]); ts.forEachChild(x, c => visit(c, true, sh)) } return }
        if (ts.isTypeNode(x)) return   // types are not values
        let sh = shadow
        if ((x !== st && ts.isBlock(x)) || ts.isForStatement(x) || ts.isForOfStatement(x) || ts.isForInStatement(x) || ts.isCatchClause(x)) sh = new Set([...shadow, ...ownNames(x)])
        if (ts.isIdentifier(x) && now && !sh.has(x.text)) {
          const at = declaredAt.get(x.text)
          const p = x.parent
          const isName = p && ((ts.isPropertyAccessExpression(p) && p.name === x) || (ts.isPropertyAssignment(p) && p.name === x) || ts.isJsxAttribute(p) || (ts.isVariableDeclaration(p) && p.name === x) || ts.isBindingElement(p))
          if (at !== undefined && at > i && !isName) problems.push(`${name}:${sf.getLineAndCharacterOfPosition(x.getStart()).line + 1} ${x.text}`)
        }
        ts.forEachChild(x, c => visit(c, now, sh))
      }
      visit(st, true, new Set())
    })
  }
  const walk = (n: Node): void => {
    if (ts.isFunctionLike(n) && (n as { body?: Node }).body && ts.isBlock((n as { body: Node }).body)) checkBlock((n as { body: import('typescript').Block }).body)
    ts.forEachChild(n, walk)
  }
  walk(sf)
  return problems
}

test('the guard catches a name used inside .map() before it is declared (the Edit tag crash)', () => {
  const src = `function Card() {
    const lines = ['a', 'b'].map((l, i) => <div key={i} ref={i === 0 ? resultRef : undefined}>{l}</div>)
    const resultRef = useRef(null)
    return <div>{lines}</div>
  }`
  assert.deepEqual(usedBeforeDeclared(src), ['file.tsx:2 resultRef'])
})

test('the guard allows a name used in code that runs later (a click handler or an effect)', () => {
  const src = `function Card() {
    const onClick = () => later.current
    useEffect(() => { later.current = 1 }, [])
    const later = useRef(0)
    return <button onClick={onClick}>x</button>
  }`
  assert.deepEqual(usedBeforeDeclared(src), [])
})

test('no screen uses a name, while it draws, above the line that declares it', () => {
  const problems = files(SRC).flatMap(f => usedBeforeDeclared(readFileSync(f, 'utf8'), f.slice(SRC.length + 1)))
  assert.deepEqual(problems, [])
})
