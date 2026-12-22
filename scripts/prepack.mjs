/**
 * Refuse to pack a tarball that would not start a shell.
 *
 * `engine/` and `bin/` are gitignored, so a pack from a fresh clone would
 * otherwise publish a package whose `apply()` throws. Shipping that is worse
 * than failing here: the failure would surface on a user's machine, after
 * install, as a missing file.
 *
 * The checks go past existence on purpose. A zero-byte download, a text file
 * where a PE binary belongs, and a binary that no longer matches the recorded
 * digest all pass `existsSync` and all break the shell.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXECUTABLES, LICENCES, REQUIRED } from '../lib/artifacts.js'

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

/**
 * Read a file's first two bytes and compare them with the PE magic.
 * @param path - the candidate executable.
 * @returns whether it looks like a Windows executable.
 */
function isPortableExecutable(path) {
  try {
    const header = readFileSync(path).subarray(0, 2)
    return header[0] === 0x4d && header[1] === 0x5a
  } catch {
    return false
  }
}

for (const artifact of EXECUTABLES) {
  const path = join(root, artifact.path)
  let size = -1
  try {
    size = statSync(path).size
  } catch {
    failures.push(`${artifact.path} is missing`)
    continue
  }
  if (size < artifact.minBytes) failures.push(`${artifact.path} is ${size} bytes, expected at least ${artifact.minBytes}`)
  else if (!isPortableExecutable(path)) failures.push(`${artifact.path} is not a Windows executable (no MZ header)`)
}

for (const licence of LICENCES) {
  const path = join(root, licence)
  if (!existsSync(path)) failures.push(`${licence} is missing; third-party licence texts must ship with the binaries`)
  else if (statSync(path).size === 0) failures.push(`${licence} is empty`)
}

const provenancePath = join(root, 'PROVENANCE.json')
let provenance
try {
  provenance = JSON.parse(readFileSync(provenancePath, 'utf8'))
} catch {
  failures.push('PROVENANCE.json is missing or unreadable; run `npm run fetch` to regenerate it')
}

if (provenance !== undefined) {
  for (const artifact of EXECUTABLES) {
    const recorded = provenance.artifacts?.[artifact.path]
    if (recorded === undefined) {
      failures.push(`PROVENANCE.json has no entry for ${artifact.path}; run \`npm run fetch\``)
      continue
    }
    const path = join(root, artifact.path)
    if (!existsSync(path)) continue
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
    if (digest !== recorded.sha256) {
      failures.push(`${artifact.path} does not match PROVENANCE.json (recorded ${recorded.sha256.slice(0, 16)}…, found ${digest.slice(0, 16)}…); run \`npm run fetch -- --force\``)
    }
  }
  if (provenance.sources === undefined) failures.push('PROVENANCE.json records no sources')
}

if (failures.length > 0) {
  console.error('prepack: refusing to pack an unusable package:')
  for (const failure of failures) console.error(`  ${failure}`)
  console.error('Run `npm run fetch` to rebuild the vendored artifacts; they are gitignored because they are third-party builds.')
  process.exit(1)
}

const total = REQUIRED.reduce((bytes, relative) => {
  try {
    return bytes + statSync(join(root, relative)).size
  } catch {
    return bytes
  }
}, 0)
console.log(`prepack: ${EXECUTABLES.length} binaries and ${LICENCES.length} licence texts verified, ${(total / 1048576).toFixed(1)} MB.`)
