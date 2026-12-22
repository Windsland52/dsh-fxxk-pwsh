/**
 * Locate the vendored binaries, prepare the shim directory, and compose the
 * PATH every shell command runs with.
 *
 * Nothing here imports the Host: the platform, the environment, and the
 * package root are arguments, so the decisions that make a shell start or fail
 * are testable without a composition. `index.js` is the only runtime caller.
 *
 * Two rules shape the layout:
 *
 * - **The package directory is read-only.** It may be a pnpm store entry, a
 *   container layer, or a global npm install. The shim lives under
 *   `$DSH_HOME/cache/fxxk-pwsh/shim/<key>`, and the key covers the package
 *   version, layout salt, and each artifact's path and contents, so a replaced
 *   binary gets a fresh directory instead of links to the old one.
 * - **A missing artifact is a startup error, never a fallback.** Mounting the
 *   executor without the vendored engine and command layer lets `bash`
 *   resolve on the inherited `PATH` — either failing with `ENOENT` or
 *   quietly running Git Bash instead of rubash + winuxcmd. Failing here,
 *   with the missing file and the fix, avoids a silent engine mismatch.
 *
 * @module dsh-fxxk-pwsh/engine
 */
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXECUTABLES, RUNTIME } from './artifacts.js'
import { buildShim, shimReady } from './ensure-shim.js'

/**
 * A setup problem the user can act on: a missing artifact, an unusable
 * override, or the wrong platform.
 */
export class SetupError extends Error {
  /**
   * @param message - what is wrong and what to do about it.
   * @param options - standard `Error` options.
   */
  constructor(message, options) {
    super(message, options)
    this.name = 'SetupError'
  }
}

/**
 * The vendored engine is a PE build and the Host seam it replaces is the
 * win32 one, so the plugin mounts nowhere else.
 * @param platform - a Node platform string.
 * @returns whether this plugin can run here.
 */
export function supported(platform = process.platform) {
  return platform === 'win32'
}

/**
 * Size of a file, or -1 when it cannot be read.
 * @param path - the file to measure.
 * @returns its size in bytes.
 */
function sizeOf(path) {
  try {
    return statSync(path).size
  } catch {
    return -1
  }
}

/**
 * Require the command layer the package ships.
 *
 * Every entry in `EXECUTABLES` outside `engine/` must meet its `minBytes`
 * floor so a missing or truncated binary fails here with an actionable fix.
 *
 * @param root - the package root.
 * @returns absolute paths to the command binaries and the gawk directory.
 * @throws SetupError naming every missing or truncated artifact.
 */
function requireCommandLayer(root) {
  const problems = []
  for (const artifact of EXECUTABLES) {
    if (artifact.path.startsWith('engine/')) continue
    const path = join(root, artifact.path)
    const size = sizeOf(path)
    if (size < artifact.minBytes) problems.push(`${artifact.path} (${size < 0 ? 'missing' : `${size} bytes`})`)
  }
  if (problems.length > 0) {
    throw new SetupError(
      `the vendored command layer is incomplete: ${problems.join(', ')}. `
      + 'Run `npm run fetch` in the package directory, or reinstall the package.',
    )
  }
  return {
    winuxcmd: join(root, RUNTIME.commands),
    jq: join(root, RUNTIME.jq),
    rg: join(root, RUNTIME.rg),
    gawkDir: join(root, RUNTIME.gawk),
    binDir: join(root, 'bin'),
  }
}

/**
 * Find an engine: the override, then the vendored build.
 *
 * @param root - the package root.
 * @param env - the process environment.
 * @returns the absolute path to an engine.
 * @throws SetupError when `DSH_SHELL_ENGINE` names an absent file, or when the
 *   vendored engine is missing or truncated.
 */
function locateEngine(root, env) {
  const override = env.DSH_SHELL_ENGINE
  if (override !== undefined && override.length > 0) {
    if (sizeOf(override) <= 0) {
      throw new SetupError(`DSH_SHELL_ENGINE points at ${override}, which does not exist or is empty.`)
    }
    return override
  }
  const vendored = join(root, RUNTIME.engine)
  const minBytes = EXECUTABLES.find(artifact => artifact.path === RUNTIME.engine)?.minBytes ?? 1
  const size = sizeOf(vendored)
  if (size >= minBytes) return vendored
  const state = size < 0 ? 'missing' : `truncated (${size} bytes)`
  throw new SetupError(
    `no shell engine found: ${RUNTIME.engine} is ${state}. `
    + 'Run `npm run fetch` in the package directory, '
    + 'or point DSH_SHELL_ENGINE at an engine executable.',
  )
}

/**
 * The package version, used to key the cache directory.
 * @param root - the package root.
 * @returns its version, or `unknown` when unreadable.
 */
function versionOf(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Where runtime state lives: `$DSH_HOME/cache/fxxk-pwsh`. The Desktop Host does
 * not put `DSH_HOME` in its own process environment (it sets it for shell
 * children only), so when that variable is absent fall back to `~/.dsh/cache`;
 * a namespaced temp directory is the last resort when no home is known.
 * @param env - the environment to read.
 * @returns the absolute cache root.
 */
export function cacheRoot(env = process.env) {
  const home = env.DSH_HOME
  if (home !== undefined && home.length > 0) return join(home, 'cache', 'fxxk-pwsh')
  const userHome = env.USERPROFILE ?? env.HOME ?? homedir()
  return userHome === undefined || userHome.length === 0
    ? join(tmpdir(), 'fxxk-pwsh')
    : join(userHome, '.dsh', 'cache', 'fxxk-pwsh')
}

/**
 * Key one shim directory to one artifact set.
 * @param version - package version.
 * @param binaries - the resolved artifact paths.
 * @returns a short stable digest.
 */
export function shimKey(version, binaries) {
  const digest = createHash('sha1').update(version)
  // Layout salt: bump when the shim's internal layout changes so an existing
  // `.ready` directory from the old layout is not reused. `copies-v1` stores
  // private copies of the source binaries instead of hard-linking them.
  digest.update('\0shim-layout:copies-v1')
  for (const path of [binaries.engine, binaries.winuxcmd, binaries.jq, binaries.rg]) {
    const bytes = readFileSync(path)
    digest.update(`\0${path}\0${bytes.length}\0`).update(bytes)
  }
  return digest.digest('hex').slice(0, 12)
}

/** Shim directories already verified in this process. */
const prepared = new Set()

/**
 * Resolve the binaries and prepare the shim directory.
 *
 * Called once per activation rather than once per command: the result is a
 * fixed path, and rebuilding it per call would cost a link attempt per name on
 * every shell command.
 *
 * @param options - root, environment, and platform, defaulted to this process.
 * @returns the paths the executor and PATH composition need.
 * @throws SetupError when the platform is wrong or an artifact is unusable.
 */
export function prepareInstallation({ root, env = process.env, platform = process.platform }) {
  if (!supported(platform)) {
    throw new SetupError(
      `this plugin replaces the Windows shell only; it was loaded on ${platform}. `
      + 'Nothing is mounted, because the vendored engine is a Windows build and the Host '
      + 'already provides a bash executor here.',
    )
  }
  const commands = requireCommandLayer(root)
  const engine = locateEngine(root, env)
  const version = versionOf(root)
  const shimDir = join(cacheRoot(env), 'shim', shimKey(version, { engine, ...commands }))
  if (!prepared.has(shimDir) && !shimReady(shimDir)) {
    buildShim(shimDir, { engine, winuxcmd: commands.winuxcmd, jq: commands.jq, rg: commands.rg })
  }
  prepared.add(shimDir)
  return {
    engine,
    winuxcmd: commands.winuxcmd,
    jq: commands.jq,
    rg: commands.rg,
    gawkDir: commands.gawkDir,
    binDir: commands.binDir,
    shimDir,
  }
}

/**
 * Compose the PATH one shell command runs with.
 *
 * Order matters: the shim first so `bash` and every command name resolve to the
 * vendored builds; gawk before `bin/` so the real gawk wins over winuxcmd's
 * forwarding stub; then the inherited PATH, which still supplies `git`, `pwsh`,
 * and anything else the machine has.
 *
 * `basePath` defaults to `process.env.PATH` rather than taking `spec.env.PATH`
 * from the executor: `spec.env` is a caller-supplied override layer that is
 * usually absent, and the executor composes the real environment later.
 *
 * @param installation - the resolved installation.
 * @param basePath - the inherited PATH; an empty or absent value contributes
 *   nothing, because an empty PATH segment means "current directory" on Windows.
 * @param separator - the PATH separator, `;` on Windows.
 * @returns the composed PATH string.
 */
export function composePath(installation, basePath = process.env.PATH, separator = ';') {
  const dirs = [installation.shimDir, installation.gawkDir, installation.binDir]
  if (basePath !== undefined && basePath.length > 0) dirs.push(basePath)
  return dirs.join(separator)
}
