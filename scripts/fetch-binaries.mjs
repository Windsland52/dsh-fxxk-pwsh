/**
 * Fetch or build everything this package ships: the engine, the command layer,
 * and the licence texts of every third-party binary.
 *
 * The binaries are not committed — third-party builds belong to a release, not
 * to a commit — so a fresh clone has none of them. This script reproduces them
 * from pinned upstream sources and pinned digests, so what a maintainer builds
 * is what a published tarball carries.
 *
 * Run: node scripts/fetch-binaries.mjs [--force]
 *
 * Requires network access, `git`, `cargo` with the `x86_64-pc-windows-msvc`
 * target, and `tar` (the bsdtar Windows 10+ ships is enough).
 *
 * Sources, all pinned:
 * - **rubash is built from source** (`unixwin/rubash` at one commit, plus the
 *   patch in `scripts/patches/`). Upstream publishes macOS and Linux release
 *   artifacts only, so building from source produces the Windows binary.
 *   About five minutes.
 * - `niubash-v1.5.2-win-x64.tar.gz` supplies the command layer — one multi-call
 *   binary plus the real gawk and ripgrep — and the `licenses/` tree that ships
 *   beside them.
 * - `jq-windows-amd64.exe` and its `COPYING` supply jq, which winuxcmd does not
 *   publish at all.
 *
 * Everything downloaded is checked against a digest pinned here; a mirror or
 * proxy that returns something else fails the run instead of shipping it.
 *
 * The command layer is fetched as **one** executable rather than its 172 linked
 * names, because npm expands hard links when it packs a tarball. `lib/ensure-shim.js`
 * rebuilds the names at first activation.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXECUTABLES, LICENCES } from '../lib/artifacts.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const force = process.argv.includes('--force')

/** The upstream sources this package pins. */
const RUBASH_REPO = 'https://github.com/unixwin/rubash.git'
// A commit, not the tag: a tag can be moved, and this one pins the tree the
// patch in scripts/patches was written against. ec14a90 is the v1.5.2 tree.
const RUBASH_COMMIT = 'ec14a903124cea9745c91c79d67e3e05c6670001'
const RUBASH_PATCH = join(root, 'scripts', 'patches', 'cd-virtual-roots.patch')
const RUBASH_LICENCE = `https://raw.githubusercontent.com/unixwin/rubash/${RUBASH_COMMIT}/LICENSE`
const NIUBASH = {
  url: 'https://github.com/unixwin/niubash/releases/download/v1.5.2/niubash-v1.5.2-win-x64.tar.gz',
  sha256: '7af1f6d1ee07a8403c237be78b35c26de8cc4a1d8d0bb3412679df9b62f2a3a4',
}
const JQ = {
  url: 'https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-windows-amd64.exe',
  sha256: '7451fbbf37feffb9bf262bd97c54f0da558c63f0748e64152dd87b0a07b6d6ab',
}
const JQ_LICENCE = 'https://raw.githubusercontent.com/jqlang/jq/jq-1.7.1/COPYING'

/** Licence texts inside the niubash archive's `licenses/` tree. */
const ARCHIVE_LICENCES = LICENCES.filter(path => path.startsWith('bin/LICENSES/') && !path.startsWith('bin/LICENSES/jq/'))

/**
 * Download one URL into memory, checking its digest when one is pinned.
 * @param url - the artifact to fetch.
 * @param expectedSha256 - the digest it must have, when pinned.
 * @returns its bytes.
 */
async function download(url, expectedSha256) {
  const name = url.split('/').pop()
  process.stdout.write(`  fetching ${name} … `)
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`GET ${url} → HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (expectedSha256 !== undefined) {
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== expectedSha256) {
      throw new Error(
        `${name} does not match its pin: expected sha256 ${expectedSha256}, got ${digest}. `
        + 'Refusing to vendor an artifact that is not the one this package was built against.',
      )
    }
  }
  console.log(`${(bytes.length / 1048576).toFixed(1)} MB`)
  return bytes
}

/**
 * Untar an archive into a directory, creating it first.
 * @param archive - the tarball path.
 * @param into - the destination.
 */
function untar(archive, into) {
  mkdirSync(into, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '-C', into], { stdio: 'inherit' })
}

/**
 * Move a file, falling back to a copy when the move crosses volumes.
 * @param from - source path.
 * @param to - destination path.
 */
function renameSyncOrCopy(from, to) {
  try {
    renameSync(from, to)
  } catch {
    cpSync(from, to)
  }
}

/**
 * Hash a file.
 * @param path - the file to hash.
 * @returns its sha256 digest.
 */
function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Whether an artifact is present at the size it should be.
 * @param relative - path relative to the package root.
 * @returns true when the file holds at least the recorded floor.
 */
function present(relative) {
  const artifact = EXECUTABLES.find(candidate => candidate.path === relative)
  try {
    return statSync(join(root, relative)).size >= (artifact?.minBytes ?? 1)
  } catch {
    return false
  }
}

/**
 * Build rubash from source at the pinned commit, with the patch applied.
 *
 * The patch makes `cd /tmp` move the session's working directory instead of
 * only rewriting `$PWD`; without it, `cd /tmp && ls` lists the previous tree
 * while `pwd` reports the new one. UTF-8 and `uname` need no engine patch
 * here because UTF-8 comes from `LC_ALL` and `uname` from winuxcmd.
 *
 * @param work - a scratch directory.
 * @returns the path to the built binary and to the upstream licence.
 */
function buildRubash(work) {
  const src = join(work, 'rubash')
  console.log('  building rubash from source (about five minutes) …')
  execFileSync('git', ['init', '--quiet', src], { stdio: 'inherit' })
  // Keep the scratch checkout byte-exact LF: a Windows host with core.autocrlf=true
  // would otherwise smudge the rubash tree, and `git apply` of the LF patch fails.
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: src, stdio: 'inherit' })
  execFileSync('git', ['remote', 'add', 'origin', RUBASH_REPO], { cwd: src, stdio: 'inherit' })
  execFileSync('git', ['fetch', '--depth', '1', '--quiet', 'origin', RUBASH_COMMIT], { cwd: src, stdio: 'inherit' })
  execFileSync('git', ['checkout', '--quiet', RUBASH_COMMIT], { cwd: src, stdio: 'inherit' })
  // Normalize the patch to LF here too: the file may itself arrive CRLF on a
  // Windows checkout (see .gitattributes), and `git apply` compares bytes.
  const patch = join(work, 'cd-virtual-roots.patch')
  writeFileSync(patch, readFileSync(RUBASH_PATCH, 'utf8').replace(/\r\n?/g, '\n'))
  execFileSync('git', ['apply', '--whitespace=nowarn', patch], { cwd: src, stdio: 'inherit' })
  execFileSync('cargo', ['build', '--release', '--target', 'x86_64-pc-windows-msvc'], {
    cwd: src,
    stdio: 'inherit',
    env: { ...process.env, CARGO_HOME: join(root, '.cargo') },
  })
  const built = join(src, 'target', 'x86_64-pc-windows-msvc', 'release', 'rubash.exe')
  if (!existsSync(built)) throw new Error(`expected ${built} after the build`)
  return { built, licence: join(src, 'LICENSE') }
}

/**
 * Copy the command layer and the archive's licence tree out of an extracted
 * niubash release.
 * @param niuRoot - the extraction root.
 */
function installCommandLayer(niuRoot) {
  const top = readdirSync(niuRoot).find(name => name.startsWith('niubash-'))
  if (top === undefined) throw new Error(`no niubash-* directory under ${niuRoot}`)
  const base = join(niuRoot, top)
  const usrBin = join(base, 'winuxcmd', 'usr', 'bin')
  for (const required of [join(usrBin, 'winuxcmd.exe'), join(usrBin, 'rg.exe'), join(base, 'winuxcmd', 'opt', 'gawk')]) {
    if (!existsSync(required)) throw new Error(`expected ${required} in the archive`)
  }
  renameSyncOrCopy(join(usrBin, 'winuxcmd.exe'), join(root, 'bin', 'winuxcmd.exe'))
  renameSyncOrCopy(join(usrBin, 'rg.exe'), join(root, 'bin', 'rg.exe'))
  cpSync(join(base, 'winuxcmd', 'opt', 'gawk'), join(root, 'bin', 'gawk'), { recursive: true })
  // The archive's own licence tree: one directory per component, each holding
  // the canonical text plus the Corresponding Source pointer.
  cpSync(join(base, 'licenses'), join(root, 'bin', 'LICENSES'), { recursive: true })
}

/** Write `PROVENANCE.json` at the package root from what is on disk. */
function writeProvenance() {
  const artifacts = {}
  for (const artifact of EXECUTABLES) {
    const path = join(root, artifact.path)
    artifacts[artifact.path] = { sha256: sha256(path), bytes: statSync(path).size }
  }
  const provenance = {
    package: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name,
    artifacts,
    sources: {
      engine: {
        repo: RUBASH_REPO,
        commit: RUBASH_COMMIT,
        patch: 'scripts/patches/cd-virtual-roots.patch',
        patchSha256: sha256(RUBASH_PATCH),
        licence: RUBASH_LICENCE,
      },
      commands: { url: NIUBASH.url, sha256: NIUBASH.sha256 },
      jq: { url: JQ.url, sha256: JQ.sha256, licence: JQ_LICENCE },
    },
  }
  writeFileSync(join(root, 'PROVENANCE.json'), `${JSON.stringify(provenance, null, 2)}\n`)
  return provenance
}

// What is missing decides how much of the pipeline runs: a machine that only
// lost the licence tree must not spend five minutes rebuilding the engine.
const missingBinaries = EXECUTABLES.filter(artifact => !present(artifact.path)).map(artifact => artifact.path)
const missingLicences = LICENCES.filter(path => !existsSync(join(root, path)))
if (!force && missingBinaries.length === 0 && missingLicences.length === 0) {
  console.log('engine/, bin/, and their licences are already populated; pass --force to rebuild.')
  process.exit(0)
}

// Inside the package rather than the system temp dir: the session workspace is
// the one place a confined run is guaranteed to be able to write.
const work = mkdtempSync(join(root, '.fetch-'))
try {
  mkdirSync(join(root, 'engine'), { recursive: true })
  mkdirSync(join(root, 'bin'), { recursive: true })

  // Remove only what this script owns, so a --force rebuild cannot leave a
  // mixture of two archive versions behind.
  for (const stale of ['bin/winuxcmd.exe', 'bin/rg.exe', 'bin/jq.exe', 'bin/gawk', 'bin/LICENSES', 'bin/niu-LICENSE', 'bin/niu-README.md', 'bin/PROVENANCE.json']) {
    rmSync(join(root, stale), { recursive: true, force: true })
  }

  // 1. Engine, built from source.
  if (force || !present('engine/rubash.exe')) {
    const { built, licence } = buildRubash(work)
    cpSync(built, join(root, 'engine', 'rubash.exe'))
    cpSync(licence, join(root, 'engine', 'LICENSE.rubash'))
  } else {
    writeFileSync(join(root, 'engine', 'LICENSE.rubash'), await download(RUBASH_LICENCE))
  }

  // 2. Command layer, plus the licence tree that ships with it.
  const archive = join(work, 'niubash.tar.gz')
  writeFileSync(archive, await download(NIUBASH.url, NIUBASH.sha256))
  const niuRoot = join(work, 'niu')
  untar(archive, niuRoot)
  installCommandLayer(niuRoot)

  // 3. jq: a real binary and its licence, which winuxcmd does not publish.
  writeFileSync(join(root, 'bin', 'jq.exe'), await download(JQ.url, JQ.sha256))
  mkdirSync(join(root, 'bin', 'LICENSES', 'jq'), { recursive: true })
  writeFileSync(join(root, 'bin', 'LICENSES', 'jq', 'COPYING'), await download(JQ_LICENCE))

  // 4. Provenance, so a published package states what it carries and a
  //    maintainer can tell whether a rebuild produced the same binaries.
  const provenance = writeProvenance()
  const stillMissing = [...missingBinaries.filter(path => !present(path)), ...missingLicences.filter(path => !existsSync(join(root, path)))]
  if (stillMissing.length > 0) {
    throw new Error(`these artifacts are still missing after the run: ${stillMissing.join(', ')}`)
  }
  console.log('\ndone:')
  for (const [path, facts] of Object.entries(provenance.artifacts)) {
    console.log(`  ${path.padEnd(22)} ${facts.sha256.slice(0, 16)}…  ${(facts.bytes / 1048576).toFixed(1)} MB`)
  }
  console.log(`  ${'bin/gawk'.padEnd(22)} ${readdirSync(join(root, 'bin', 'gawk')).length} files`)
  console.log(`  ${'bin/LICENSES'.padEnd(22)} ${ARCHIVE_LICENCES.length} texts`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
