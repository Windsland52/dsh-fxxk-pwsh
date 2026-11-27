/**
 * Bash semantics on Windows instead of PowerShell: rubash + winuxcmd behind
 * `LocalBashExecutor`. The ACL sandbox is deliberately not used — commands run
 * at the Host token; the rationale lives in docs/architecture.md.
 *
 * The engine and commands reach the shell through a directory of links
 * prepared at activation (see `engine.js`), because the executor spawns the
 * literal name `bash`.
 *
 * @module dsh-fxxk-pwsh
 */
// A peer: the Host always ships this executor beside every profile. Installing
// a second copy shadows the Host's and fails to resolve its peers, leaving the
// shell unmounted.
import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composePath, prepareInstallation, SetupError } from './engine.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fxxk-pwsh'

/** The executor's own requirements; this module only shapes PATH. */
export const inject = ['subprocess']

/** UTF-8 by default: without it `${#变量}` counts bytes, not characters. */
const UTF8_LOCALE = 'C.UTF-8'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Set once in `apply`; absent only if activation failed, which throws instead. */
let installation

/**
 * The local executor with the shim directory placed on `PATH`. Commands run
 * at the Host token (Medium); use DSH's `workspace-write` composition if a
 * write boundary is required.
 */
export class RubashExecutor extends LocalBashExecutor {
  /**
   * Satisfy compositions that expect a confining executor (the permission
   * presets read this and refuse to mount otherwise) while the actual commands
   * still run unconfined at the Host token. No other component branches on the
   * value beyond "is it defined".
   */
  get sandboxMode() {
    return 'danger-full-access'
  }

  /**
   * Put the shim, gawk, and the command layer ahead of the inherited `PATH`,
   * and default `LC_ALL` to UTF-8 when neither caller nor host sets it.
   *
   * Not `async`: the seam declares this synchronous, and the caller reads the
   * spec object directly. `composePath` pulls the inherited `PATH` rather than
   * reading `spec.env.PATH`; see `engine.js`.
   *
   * @param request - the caller's request.
   * @returns the resolved spec with the composed `PATH`.
   */
  resolve(request) {
    const spec = super.resolve(request)
    if (installation === undefined) return spec
    const env = { ...spec.env, PATH: composePath(installation) }
    // A caller or the machine may set a locale on purpose; otherwise the shell
    // treats its input as bytes.
    if ((spec.env?.LC_ALL ?? process.env.LC_ALL) === undefined) env.LC_ALL = UTF8_LOCALE
    return { ...spec, env }
  }
}

/**
 * Resolve the installation, then register the executor as `ctx.shell`.
 *
 * Activation is also the only place setup can fail loudly: the row's tools are
 * unusable without `ctx.shell`, and failing here with the missing file is far
 * clearer than letting `LocalBashExecutor` fall back to whatever `bash` is on
 * the inherited `PATH` (or fail with `ENOENT`).
 *
 * @param ctx - the plugin context.
 * @throws SetupError when the platform or the vendored artifacts cannot be used.
 */
export function apply(ctx) {
  try {
    installation = prepareInstallation({ root })
  } catch (error) {
    throw new SetupError(`dsh-fxxk-pwsh: ${error.message}`, { cause: error })
  }
  ctx.plugin(RubashExecutor)
}
