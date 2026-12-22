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
import { copyFileSync, linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

const groups = [
  ['engine', 'rubash.exe', ['bash.exe', 'sh.exe']],
  ['winuxcmd', 'winuxcmd.exe', WINUXCMD.map(name => `${name}.exe`)],
  ['jq', 'jq.exe', ['jq.exe']],
  ['rg', 'rg.exe', ['rg.exe']],
]
const marker = `${WINUXCMD.length + 4}\n`

function matches(path, source, sourceStat) {
  const file = statSync(path, { bigint: true, throwIfNoEntry: false })
  if (!file?.isFile() || file.size !== sourceStat.size) return false
  if (file.dev === sourceStat.dev && file.ino === sourceStat.ino) return true
  return readFileSync(path).equals(readFileSync(source))
}

function expose(target, name) {
  rmSync(name, { force: true })
  try {
    linkSync(target, name)
  } catch (error) {
    if (error.code !== 'EEXIST') copyFileSync(target, name)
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
  const ready = join(shimDir, READY_MARKER)
  rmSync(ready, { force: true })
  for (const [role, file, names] of groups) {
    const source = binaries[role]
    const target = join(targetsDir, file)
    const replace = !matches(target, source, statSync(source, { bigint: true }))
    if (replace) {
      rmSync(target, { force: true })
      copyFileSync(source, target)
    }
    const targetStat = statSync(target, { bigint: true })
    for (const name of names) {
      const path = join(shimDir, name)
      if (replace || !matches(path, target, targetStat)) expose(target, path)
    }
  }
  writeFileSync(ready, marker)
  return shimDir
}

/**
 * Whether a directory already holds a complete shim.
 * @param shimDir - the candidate directory.
 * @param binaries - source files to compare with the cached targets.
 */
export function shimReady(shimDir, binaries) {
  try {
    if (readFileSync(join(shimDir, READY_MARKER), 'utf8') !== marker) return false
    for (const [role, file, names] of groups) {
      const target = join(shimDir, TARGETS_DIR, file)
      const targetStat = statSync(target, { bigint: true })
      if (!targetStat.isFile() || targetStat.size === 0n) return false
      if (binaries && !matches(binaries[role], target, targetStat)) return false
      if (names.some(name => !matches(join(shimDir, name), target, targetStat))) return false
    }
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}
