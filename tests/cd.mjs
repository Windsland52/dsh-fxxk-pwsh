/**
 * Behaviour checks for `cd` into the Windows virtual roots.
 *
 * The vendored engine carries `scripts/patches/cd-virtual-roots.patch`,
 * which makes the compatibility bridge for `/tmp` (and `/bin` when a toolset is
 * on PATH) move the session's physical cwd instead of only rewriting `$PWD`.
 * Without it, `cd /tmp && <child>` runs the child in the directory the shell
 * came from while `pwd` reports `/tmp` — the failure this file guards against.
 *
 * Names with no directory behind them (`/usr`, `/etc`) and `/` must keep the
 * logical-only behaviour: `pwd` reports them, but the physical cwd does not
 * move. `cmd /c cd` is the witness for the physical cwd because it prints the
 * inherited working directory of a native child process.
 *
 * Run: node tests/cd.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const engine = join(root, 'engine', 'rubash.exe')

let pass = 0
const failures = []
const scratch = []

function check(name, fn) {
  try {
    fn()
    pass += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error.message}`)
    console.log(`FAIL  ${name}`)
    console.log(`      ${error.message}`)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

/** One path comparison form: native separators, no trailing slash, case-folded. */
function samePath(left, right) {
  if (normalize(left) === normalize(right)) return true
  // Last resort for Windows path-spelling differences: compare directory identity.
  try {
    const a = statSync(left, { bigint: true })
    const b = statSync(right, { bigint: true })
    return a.dev === b.dev && a.ino === b.ino
  } catch {
    return false
  }
}

function normalize(value) {
  // Canonicalize first: Node's JS realpath and a child's `cd` output can disagree
  // on the Windows 8.3 spelling (`RUNNER~1` vs the long user name) for the same
  // directory. `realpathSync.native` returns the long form both sides agree on.
  let full = value
  try {
    full = realpathSync.native(value)
  } catch {
    // The path may not exist yet; fall back to the spelling we were given.
  }
  return resolve(full).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

if (!existsSync(engine)) {
  console.log(`SKIP  engine/rubash.exe is absent; run \`npm run fetch\` to build it, then re-run this file.`)
  process.exit(0)
}

const cmd = process.env.SystemRoot ?? process.env.windir
if (cmd === undefined) throw new Error('SystemRoot/windir is not set; cannot locate cmd.exe')
const cmdExe = join(cmd, 'System32', 'cmd.exe').replace(/\\/g, '/')

const start = mkdtempSync(join(tmpdir(), 'fxxk-pwsh-cd-'))
scratch.push(start)

/**
 * Run one script through the engine from `start` and return its stdout, split
 * on newlines (a trailing CR from cmd is stripped).
 *
 * @param script - a bash script.
 * @returns the trimmed stdout lines.
 */
function run(script) {
  const result = spawnSync(engine, ['-c', script], { cwd: start, encoding: 'utf8' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(`engine exited ${result.status}: ${(result.stderr ?? '').trim()}`)
  }
  return result.stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
}

/** The physical cwd a child process inherits after `prelude` runs. */
function childCwd(prelude) {
  const lines = run(`${prelude}; "${cmdExe}" /c cd`)
  return lines[lines.length - 1]
}

try {
  const realTemp = realpathSync(tmpdir())

  check('1. cd /tmp moves the child cwd to the temp root while pwd stays /tmp', () => {
    const lines = run(`cd /tmp; pwd; "${cmdExe}" /c cd`)
    assert(lines[0] === '/tmp', `pwd printed ${JSON.stringify(lines[0])}, expected "/tmp"`)
    assert(
      samePath(lines[lines.length - 1], realTemp),
      `the child cwd was ${JSON.stringify(lines[lines.length - 1])}, expected the temp root ${JSON.stringify(realTemp)}`,
    )
  })

  check('2. cd /usr reports /usr but leaves the child cwd where it was', () => {
    const lines = run(`cd /usr; pwd; "${cmdExe}" /c cd`)
    assert(lines[0] === '/usr', `pwd printed ${JSON.stringify(lines[0])}, expected "/usr"`)
    const cwd = lines[lines.length - 1]
    assert(
      samePath(cwd, start),
      `the child cwd moved to ${JSON.stringify(cwd)}, expected the start directory ${JSON.stringify(start)}`,
    )
  })

  check('3. cd / reports / but leaves the child cwd where it was', () => {
    const lines = run(`cd /; pwd; "${cmdExe}" /c cd`)
    assert(lines[0] === '/', `pwd printed ${JSON.stringify(lines[0])}, expected "/"`)
    const cwd = lines[lines.length - 1]
    assert(
      samePath(cwd, start),
      `the child cwd moved to ${JSON.stringify(cwd)}, expected the start directory ${JSON.stringify(start)}`,
    )
  })
} finally {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
}

console.log(`\n================ SUMMARY ================`)
console.log(`PASS ${pass}   FAIL ${failures.length}   (${pass + failures.length} checks)`)
console.log(`=========================================`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
