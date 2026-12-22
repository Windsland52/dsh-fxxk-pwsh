/**
 * Behaviour checks for engine resolution and PATH composition.
 *
 * The installer takes the platform, the environment, and the package root as
 * arguments, so every branch that decides whether a shell starts — the
 * platform guard, a missing artifact, a bad override, the
 * cache location, the PATH order — is reachable here without a Host or the
 * vendored binaries.
 *
 * Run: node tests/engine.mjs
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { EXECUTABLES } from '../lib/artifacts.js'
import { join } from 'node:path'
import { cacheRoot, composePath, composeShellEnv, prepareInstallation, shimKey, supported } from '../lib/engine.js'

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

function throws(fn, pattern) {
  try {
    fn()
  } catch (error) {
    assert(error.message.includes(pattern), `message lacks "${pattern}": ${error.message}`)
    return error.message
  }
  throw new Error(`expected a throw containing "${pattern}"`)
}

function write(path, bytes) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, bytes)
}

function scratchDir(name) {
  const dir = mkdtempSync(join(tmpdir(), `fxxk-pwsh-${name}-`))
  scratch.push(dir)
  return dir
}

function fakePackage({ engine = true } = {}) {
  const root = scratchDir('pkg')
  write(join(root, 'package.json'), '{"name":"dsh-fxxk-pwsh","version":"0.0.0-test"}')
  if (engine) write(join(root, 'engine', 'rubash.exe'), Buffer.alloc(1_100_000, 1))
  write(join(root, 'bin', 'winuxcmd.exe'), Buffer.alloc(1_100_000, 2))
  write(join(root, 'bin', 'rg.exe'), Buffer.alloc(2_100_000, 3))
  write(join(root, 'bin', 'jq.exe'), Buffer.alloc(600_000, 4))
  write(join(root, 'bin', 'gawk', 'awk.exe'), Buffer.alloc(600_000, 5))
  write(join(root, 'bin', 'gawk', 'gawk.exe'), Buffer.alloc(600_000, 6))
  for (const { path, minBytes } of EXECUTABLES) {
    if (path.endsWith('.dll')) write(join(root, path), Buffer.alloc(minBytes))
  }
  return root
}

try {
  check('1. only win32 is supported', () => {
    assert(supported('win32'), 'win32 reported unsupported')
    assert(!supported('linux') && !supported('darwin'), 'a POSIX platform reported supported')
  })

  check('2. the platform guard refuses to mount elsewhere', () => {
    const root = fakePackage()
    throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') }, platform: 'linux' }), 'Windows shell only')
  })

  check('3. PATH puts the shim, gawk, and the command layer first', () => {
    const installation = {
      shimDir: 'C:\\cache\\shim',
      gawkDir: 'C:\\pkg\\bin\\gawk',
      binDir: 'C:\\pkg\\bin',
    }
    assert(
      composePath(installation, 'C:\\Windows') === 'C:\\cache\\shim;C:\\pkg\\bin\\gawk;C:\\pkg\\bin;C:\\Windows',
      'PATH order or separator is wrong',
    )
    assert(!composePath(installation, '').endsWith(';'), 'an empty base PATH left a trailing separator')
  })

  check('explicit PATH overrides the host regardless of Windows casing', () => {
    const installation = { shimDir: 'shim', gawkDir: 'gawk', binDir: 'bin' }
    for (const key of ['PATH', 'Path', 'path']) {
      const input = Object.freeze({ [key]: 'tools;venv', LC_ALL: 'C' })
      const env = composeShellEnv(installation, input)
      assert(env.PATH === 'shim;gawk;bin;tools;venv', `lost ${key}`)
      assert(Object.keys(env).length === 2 && env.LC_ALL === 'C', 'duplicate PATH or changed locale')
    }
    assert(composeShellEnv(installation, { PATH: '' }).PATH === 'shim;gawk;bin', 'empty PATH inherited the host')
    assert(composeShellEnv(installation).PATH === composePath(installation), 'missing PATH lost the host')
  })

  check('4. an installation prepares a shim outside the package directory', () => {
    const root = fakePackage()
    const home = scratchDir('home')
    const installation = prepareInstallation({ root, env: { DSH_HOME: home }, platform: 'win32' })
    assert(installation.shimDir.startsWith(join(cacheRoot({ DSH_HOME: home }), 'shim')), `shim outside the cache: ${installation.shimDir}`)
    assert(composePath(installation).startsWith(installation.shimDir), 'the shim is not first on PATH')
  })

  check('reactivation repairs missing names, broken targets and stale copies', () => {
    const options = { root: fakePackage(), env: { DSH_HOME: scratchDir('home') } }
    const { shimDir, rg, engine, jq, winuxcmd } = prepareInstallation(options)
    rmSync(join(shimDir, 'rg.exe'))
    rmSync(join(shimDir, '.targets', 'rubash.exe'))
    write(join(shimDir, 'jq.exe'), Buffer.alloc(600_000, 9))
    rmSync(join(shimDir, 'ls.exe'))
    write(join(shimDir, 'ls.exe'), 'partial copy')
    assert(prepareInstallation(options).shimDir === shimDir, 'repair changed the cache key')
    for (const [name, source] of [['rg.exe', rg], ['.targets/rubash.exe', engine], ['jq.exe', jq], ['ls.exe', winuxcmd]]) {
      assert(readFileSync(join(shimDir, name)).equals(readFileSync(source)), `${name} was not repaired`)
    }
  })

  check('5. a missing command artifact fails with the file and the fix', () => {
    const root = fakePackage()
    rmSync(join(root, 'bin', 'rg.exe'))
    const message = throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') } }), 'bin/rg.exe')
    assert(message.includes('npm run fetch'), `the error does not say what to do: ${message}`)
  })

  check('6. a truncated artifact counts as missing', () => {
    const root = fakePackage()
    write(join(root, 'bin', 'winuxcmd.exe'), Buffer.alloc(1024, 2))
    throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') } }), 'bin/winuxcmd.exe')
  })

  check('gawk requires all five DLLs before activation', () => {
    const root = fakePackage()
    const names = ['libgcc_s_dw2-1', 'libgmp-10', 'libmpfr-6', 'libncurses6', 'libreadline8']
    for (const name of names) rmSync(join(root, 'bin', 'gawk', `${name}.dll`))
    const message = throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') } }), 'incomplete')
    for (const name of names) assert(message.includes(`${name}.dll`), `missing diagnostic for ${name}`)
  })

  check('7. a bad engine override fails instead of falling back', () => {
    const root = fakePackage()
    throws(
      () => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home'), DSH_SHELL_ENGINE: join(root, 'nope.exe') } }),
      'DSH_SHELL_ENGINE',
    )
  })

  check('8. a valid engine override wins over the vendored build', () => {
    const root = fakePackage()
    const override = join(scratchDir('override'), 'rubash.exe')
    write(override, Buffer.alloc(1_100_000, 9))
    const installation = prepareInstallation({ root, env: { DSH_HOME: scratchDir('home'), DSH_SHELL_ENGINE: override } })
    assert(installation.engine === override, 'the override was ignored')
  })

  check('9. no engine anywhere reports the missing file and the options', () => {
    const root = fakePackage({ engine: false })
    const message = throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') } }), 'no shell engine found')
    assert(message.includes('DSH_SHELL_ENGINE'), `the error does not name the override: ${message}`)
  })

  check('10. a truncated vendored engine counts as missing', () => {
    const root = fakePackage({ engine: false })
    write(join(root, 'engine', 'rubash.exe'), Buffer.alloc(1024, 1))
    const message = throws(() => prepareInstallation({ root, env: { DSH_HOME: scratchDir('home') } }), 'truncated')
    assert(message.includes('engine/rubash.exe'), `the error does not name the file: ${message}`)
  })

  check('11. the shim key follows the artifact set, so a replaced binary gets a new directory', () => {
    const root = fakePackage()
    const binaries = {
      engine: join(root, 'engine', 'rubash.exe'),
      winuxcmd: join(root, 'bin', 'winuxcmd.exe'),
      jq: join(root, 'bin', 'jq.exe'),
      rg: join(root, 'bin', 'rg.exe'),
    }
    const before = shimKey('1.0.0', binaries)
    assert(shimKey('1.0.0', binaries) === before, 'unchanged artifacts lost their cache key')
    write(binaries.winuxcmd, Buffer.alloc(1_100_000, 8))
    assert(shimKey('1.0.0', binaries) !== before, 'the key ignored a same-size replacement')
    write(binaries.winuxcmd, Buffer.alloc(1_200_000, 2))
    assert(shimKey('1.0.0', binaries) !== before, 'the key ignored a size change')
  })

  check('12. the cache root lives under DSH_HOME, else under the user home', () => {
    assert(cacheRoot({ DSH_HOME: 'C:\\home' }) === join('C:\\home', 'cache', 'fxxk-pwsh'), 'cache root is not under DSH_HOME')
    assert(cacheRoot({ USERPROFILE: 'C:\\Users\\x' }) === join('C:\\Users\\x', '.dsh', 'cache', 'fxxk-pwsh'), 'the missing DSH_HOME did not fall back to the user home')
    assert(cacheRoot({}).includes('fxxk-pwsh'), 'the last-resort cache root is not namespaced')
  })
} finally {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
}

console.log('\n================ SUMMARY ================')
console.log(`PASS ${pass}   FAIL ${failures.length}   (${pass + failures.length} checks)`)
if (failures.length > 0) {
  console.log('\nFAILURES:')
  for (const failure of failures) console.log(`- ${failure}`)
  process.exitCode = 1
}
console.log('=========================================')
