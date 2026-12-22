/**
 * What a complete install contains, in one list.
 *
 * The installer, `scripts/prepack.mjs` (which refuses to pack an incomplete
 * package) and `scripts/fetch-binaries.mjs` (which decides whether a rebuild
 * is needed) all read this file, so the three cannot drift apart.
 *
 * `minBytes` is a floor, not an expectation: existence alone cannot tell a
 * truncated download or a zero-byte placeholder from a working binary.
 *
 * @module dsh-fxxk-pwsh/artifacts
 */

/**
 * Vendored executables, relative to the package root.
 *
 * `bin/gawk/awk.exe` and `bin/gawk/gawk.exe` are the same program under two
 * names; both are listed because `awk` is what scripts invoke.
 */
export const EXECUTABLES = [
  { path: 'engine/rubash.exe', minBytes: 1_000_000 },
  { path: 'bin/winuxcmd.exe', minBytes: 1_000_000 },
  { path: 'bin/rg.exe', minBytes: 2_000_000 },
  { path: 'bin/jq.exe', minBytes: 500_000 },
  { path: 'bin/gawk/awk.exe', minBytes: 500_000 },
  { path: 'bin/gawk/gawk.exe', minBytes: 500_000 },
  { path: 'bin/gawk/libgcc_s_dw2-1.dll', minBytes: 1_000_000 },
  { path: 'bin/gawk/libgmp-10.dll', minBytes: 400_000 },
  { path: 'bin/gawk/libmpfr-6.dll', minBytes: 2_000_000 },
  { path: 'bin/gawk/libncurses6.dll', minBytes: 400_000 },
  { path: 'bin/gawk/libreadline8.dll', minBytes: 200_000 },
]

/**
 * Licence texts that ship beside the binaries they cover.
 *
 * `bin/LICENSES/` is the upstream niubash archive's own `licenses/` tree,
 * copied verbatim: one directory per component carrying the canonical text
 * plus a `PROVENANCE.md` naming the version and the Corresponding Source.
 * `gawk` is GPLv3, so its text and that source pointer are obligations, not
 * documentation.
 */
export const LICENCES = [
  'engine/LICENSE.rubash',
  'bin/LICENSES/README.md',
  'bin/LICENSES/niubash/LICENSE',
  'bin/LICENSES/winuxcmd/LICENSE',
  'bin/LICENSES/gawk/LICENSE',
  'bin/LICENSES/dll-closure/LICENSE',
  'bin/LICENSES/ripgrep/LICENSE',
  'bin/LICENSES/jq/COPYING',
]

/** Artifacts the shim links to, by role, relative to the package root. */
export const RUNTIME = {
  engine: 'engine/rubash.exe',
  commands: 'bin/winuxcmd.exe',
  jq: 'bin/jq.exe',
  rg: 'bin/rg.exe',
  gawk: 'bin/gawk',
}

/** Everything a publishable package must hold. */
export const REQUIRED = [...EXECUTABLES.map(artifact => artifact.path), ...LICENCES]
