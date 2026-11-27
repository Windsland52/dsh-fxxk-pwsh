/**
 * The names the Host's executor spawns, and every command the shell must have,
 * as hard links to the vendored binaries.
 *
 * `LocalBashExecutor` builds `['bash', '-c', command]` and resolves the bare
 * name against the spawn's own PATH. Making `bash` resolve to the vendored
 * engine is therefore the whole integration: timeouts, background jobs, and
 * output truncation stay untouched.
 *
 * Three link families live in one directory:
 *
 * - `bash.exe` and `sh.exe` point at the rubash engine (a from-scratch bash 5.3
 *   in Rust; Git Bash's MSYS runtime would need an extra user-mode subsystem
 *   the package does not carry).
 * - every command name points at `winuxcmd.exe`, a multi-call binary that
 *   dispatches on `argv[0]`: `ls.exe` *is* `ls`.
 * - `jq` and `rg` point at their own binaries; winuxcmd publishes neither.
 *
 * Links are created rather than shipped because **npm expands hard links when
 * it packs a tarball**: 172 names sharing one 4.4 MB inode become 172
 * independent files, and the package grows from tens of megabytes to hundreds.
 * Links are attempted first, since they cost nothing and keep every name
 * identical to its target; a failure such as `EXDEV` falls back to a copy,
 * because a working shell matters more than the saved bytes.
 *
 * The directory is written once per artifact set and then marked ready; see
 * `engine.js` for where it lives and how the marker is keyed.
 *
 * @module dsh-fxxk-pwsh/ensure-shim
 */
import { copyFileSync, existsSync, linkSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every command name winuxcmd publishes.
 *
 * Kept explicit rather than read from a directory listing: the set is a build
 * fact of a pinned artifact. The seven names winuxcmd also publishes but this
 * list omits — `[`, `env`, `false`, `kill`, `test`, `time`, `true` — are rubash
 * builtins or keywords, so a link would never be consulted.
 */
export const WINUXCMD = [
  'arch', 'b2sum', 'base32', 'base64', 'basename', 'basenc', 'cal', 'cat', 'chattr',
  'chcon', 'chgrp', 'chmod', 'chown', 'chroot', 'cksum', 'clear', 'cmp', 'col', 'column',
  'comm', 'cp', 'cpio', 'csplit', 'cut', 'cygpath', 'd2u', 'date', 'dd', 'df', 'diff', 'diff3',
  'dir', 'dircolors', 'dirname', 'dos2unix', 'du', 'echo', 'egrep', 'envsubst', 'expand',
  'expr', 'factor', 'fgrep', 'file', 'find', 'fmt', 'fold', 'free', 'getconf',
  'getfacl', 'getopt', 'grep', 'groups', 'head', 'hexdump', 'hmac256', 'hostid', 'hostname',
  'id', 'infocmp', 'install', 'join', 'killall', 'ldd', 'less', 'ln', 'locale', 'locate',
  'logger', 'logname', 'look', 'ls', 'lsattr', 'lsof', 'man', 'md5sum', 'mkdir', 'mkfifo',
  'mkgroup', 'mknod', 'mkpasswd', 'mktemp', 'more', 'mpicalc', 'mv', 'namei', 'nice', 'nl',
  'nohup', 'nproc', 'numfmt', 'od', 'paste', 'patch', 'pathchk', 'pgrep', 'pidof', 'pinky',
  'pkill', 'pldd', 'pr', 'printenv', 'printf', 'ps', 'ptx', 'pwd', 'readlink', 'realpath',
  'regtool', 'renice', 'reset', 'rev', 'rm', 'rmdir', 'runcon', 'sdiff', 'sed', 'seq',
  'sha1sum', 'sha224sum', 'sha256sum', 'sha384sum', 'sha512sum', 'shred', 'shuf', 'sleep',
  'sort', 'split', 'stat', 'stdbuf', 'strings', 'stty', 'sum', 'sync', 'tac', 'tail', 'tee',
  'tic', 'timeout', 'toe', 'top', 'touch', 'tput', 'tr', 'tree', 'truncate', 'tsort', 'tty',
  'tzset', 'u2d', 'uname', 'unexpand', 'uniq', 'unix2dos', 'unlink', 'updatedb', 'uptime',
  'users', 'vdir', 'vmstat', 'w', 'watch', 'wc', 'whereis', 'which', 'who', 'whoami',
  'winuxcmd', 'wpm', 'xargs', 'xxd', 'yes',
]

/** Marks a fully populated shim directory, so a later call can skip linking. */
export const READY_MARKER = '.ready'

/** Subdirectory holding one private copy of each source binary. */
export const TARGETS_DIR = '.targets'

/**
 * Link `target` to `name`, or copy it when linking is impossible.
 * @param target - the file to expose.
 * @param name - the path to create.
 * @returns whether `name` now resolves to a copy of `target`.
 */
function expose(target, name) {
  try {
    linkSync(target, name)
    return true
  } catch (error) {
    if (error?.code === 'EEXIST') return true
    try {
      copyFileSync(target, name)
      return true
    } catch {
      return false
    }
  }
}

/**
 * Populate the shim directory with every name the shell needs.
 *
 * The four source binaries are COPIED into a private `.targets/` subdirectory
 * first, and every name is linked to that copy. Linking directly to the
 * package's own binaries would alias their NTFS file object — and therefore
 * their mandatory integrity label. A package checked out under a Low-labeled
 * workspace (for example, inside a sandboxed directory) would then make every
 * `bash.exe` a Low-integrity image, so each spawned shell is Low even
 * though the parent process is Medium. The copy is created by the Host in the
 * Medium shim directory, so it starts at Medium and cannot inherit that label.
 *
 * @param shimDir - the directory to populate, created when absent.
 * @param binaries - absolute paths to the engine and command binaries.
 * @throws Error naming the entries that could not be created.
 */
export function buildShim(shimDir, binaries) {
  mkdirSync(shimDir, { recursive: true })
  const targetsDir = join(shimDir, TARGETS_DIR)
  mkdirSync(targetsDir, { recursive: true })
  const failed = []
  const targets = {}
  for (const [role, name] of [
    ['engine', 'rubash.exe'],
    ['winuxcmd', 'winuxcmd.exe'],
    ['jq', 'jq.exe'],
    ['rg', 'rg.exe'],
  ]) {
    const destination = join(targetsDir, name)
    try {
      copyFileSync(binaries[role], destination)
      targets[role] = destination
    } catch {
      failed.push(`${TARGETS_DIR}/${name}`)
    }
  }
  if (targets.engine !== undefined) {
    for (const name of ['bash.exe', 'sh.exe']) {
      if (!expose(targets.engine, join(shimDir, name))) failed.push(name)
    }
  }
  if (targets.winuxcmd !== undefined) {
    for (const name of WINUXCMD) {
      if (!expose(targets.winuxcmd, join(shimDir, `${name}.exe`))) failed.push(`${name}.exe`)
    }
  }
  for (const role of ['jq', 'rg']) {
    if (targets[role] !== undefined && !expose(targets[role], join(shimDir, `${role}.exe`))) failed.push(`${role}.exe`)
  }
  if (failed.length > 0) {
    throw new Error(
      `dsh-fxxk-pwsh: cannot populate the shim directory ${shimDir}; these names failed: ${failed.join(', ')}`,
    )
  }
  writeFileSync(join(shimDir, READY_MARKER), `${WINUXCMD.length + 4}\n`)
  return shimDir
}

/**
 * Whether a directory already holds a complete shim.
 * @param shimDir - the candidate directory.
 * @returns true when the ready marker is present.
 */
export function shimReady(shimDir) {
  return existsSync(join(shimDir, READY_MARKER))
}
