/**
 * Behaviour checks for the shim builder.
 *
 * These run without a Host: the builder only touches the filesystem, and what
 * it owes the executor — both spawned names, every command name, a repeat call
 * that is a no-op, and a loud failure when a link cannot be created — can be
 * verified in isolation.
 *
 * Run: node tests/ensure-shim.mjs
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildShim, READY_MARKER, shimReady, WINUXCMD } from '../lib/ensure-shim.js'

let pass = 0
const failures = []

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

// A stand-in artifact set: a few bytes are enough to exercise linking.
const root = mkdtempSync(join(tmpdir(), 'fxxk-pwsh-shim-'))
const binaries = {}
for (const role of ['engine', 'winuxcmd', 'jq', 'rg']) {
  const path = join(root, `${role}.bin`)
  writeFileSync(path, `BYTES-${role}`)
  binaries[role] = path
}
const shimDir = join(root, 'shim')

try {
  check('1. both spawned names and every command name exist', () => {
    buildShim(shimDir, binaries)
    for (const name of ['bash.exe', 'sh.exe', 'ls.exe', 'grep.exe', 'sed.exe', 'jq.exe', 'rg.exe']) {
      assert(existsSync(join(shimDir, name)), `${name} missing`)
    }
    const expected = WINUXCMD.length + 4
    const actual = readdirSync(shimDir).filter(name => name.endsWith('.exe')).length
    assert(actual === expected, `expected ${expected} linked names, found ${actual}`)
  })

  check('2. each name carries the bytes of the artifact it points at', () => {
    assert(readFileSync(join(shimDir, 'bash.exe'), 'utf8') === 'BYTES-engine', 'bash.exe is not the engine')
    assert(readFileSync(join(shimDir, 'cat.exe'), 'utf8') === 'BYTES-winuxcmd', 'cat.exe is not winuxcmd')
    assert(readFileSync(join(shimDir, 'jq.exe'), 'utf8') === 'BYTES-jq', 'jq.exe is not jq')
    assert(readFileSync(join(shimDir, 'rg.exe'), 'utf8') === 'BYTES-rg', 'rg.exe is not ripgrep')
  })

  check('3. the directory is marked ready only after it is complete', () => {
    assert(shimReady(shimDir), 'a completed shim is not marked ready')
    const fresh = join(root, 'shim-fresh')
    assert(!shimReady(fresh), 'an absent shim reported ready')
  })

  check('4. a second call is a no-op, not an error', () => {
    const before = statSync(join(shimDir, 'bash.exe')).mtimeMs
    buildShim(shimDir, binaries)
    assert(statSync(join(shimDir, 'bash.exe')).mtimeMs === before, 'an existing link was replaced')
  })

  check('5. the ready marker names the expected name count', () => {
    const marker = readFileSync(join(shimDir, READY_MARKER), 'utf8').trim()
    assert(marker === String(WINUXCMD.length + 4), `marker says ${marker}`)
  })

  check('6. an unusable artifact fails the build instead of leaving gaps', () => {
    const broken = { ...binaries, winuxcmd: join(root, 'absent.bin') }
    let message
    try {
      buildShim(join(root, 'shim-broken'), broken)
    } catch (error) {
      message = error.message
    }
    assert(message !== undefined, 'a missing command artifact did not throw')
    assert(message.includes('absent.bin'), `the error does not name the missing source: ${message}`)
    assert(!shimReady(join(root, 'shim-broken')), 'a failed build left the ready marker behind')
  })

  check('a bad marker and a missing command both invalidate the shim', () => {
    writeFileSync(join(shimDir, READY_MARKER), '0\n')
    assert(!shimReady(shimDir), 'wrong name count reported ready')
    buildShim(shimDir, binaries)
    rmSync(join(shimDir, 'grep.exe'))
    assert(!shimReady(shimDir), 'missing command reported ready')
    buildShim(shimDir, binaries)
    assert(shimReady(shimDir, binaries), 'repair did not restore the shim')
  })

  check('7. the command list has no duplicates', () => {
    assert(new Set(WINUXCMD).size === WINUXCMD.length, 'WINUXCMD repeats a name')
  })
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log('\n================ SUMMARY ================')
console.log(`PASS ${pass}   FAIL ${failures.length}   (${pass + failures.length} checks)`)
if (failures.length > 0) {
  console.log('\nFAILURES:')
  for (const failure of failures) console.log(`- ${failure}`)
  process.exitCode = 1
}
console.log('=========================================')
