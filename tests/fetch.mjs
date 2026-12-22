import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { installArtifacts } from '../scripts/fetch-binaries.mjs'

const files = [
  'bin/winuxcmd.exe', 'bin/rg.exe', 'bin/jq.exe', 'bin/gawk/awk.exe', 'bin/LICENSES/jq/COPYING',
  'engine/rubash.exe', 'engine/LICENSE.rubash', 'PROVENANCE.json',
]

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fxxk-pwsh-fetch-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stage = join(root, 'stage')
  for (const file of files) {
    for (const dir of [root, stage]) {
      const path = join(dir, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, dir === root ? 'old' : 'new')
    }
  }
  return { root, stage }
}

test('download failure leaves the installed command layer and licence untouched', t => {
  const { root } = fixture(t)
  for (const file of ['scripts/fetch-binaries.mjs', 'lib/artifacts.js', 'package.json']) {
    cpSync(join(import.meta.dirname, '..', file), join(root, file))
  }
  writeFileSync(join(root, 'engine/rubash.exe'), Buffer.alloc(1_100_000))
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { resolve } from 'node:path'
    process.argv[1] = resolve('scripts/fetch-binaries.mjs')
    globalThis.fetch = async () => new Response(null, { status: 503 })
    await import('./scripts/fetch-binaries.mjs')
  `], { cwd: root, encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /HTTP 503/)
  for (const file of files.filter(name => name !== 'engine/rubash.exe')) {
    assert.equal(readFileSync(join(root, file), 'utf8'), 'old')
  }
  assert.ok(!readdirSync(root).some(name => name.startsWith('.fetch-')))
})

test('failure at the final rename rolls back files and entire directories', t => {
  const { root, stage } = fixture(t)
  rmSync(join(stage, 'PROVENANCE.json'))
  rmSync(join(root, 'bin/rg.exe'))
  assert.throws(() => installArtifacts(root, stage, true), { code: 'ENOENT' })
  assert.ok(!existsSync(join(root, 'bin/rg.exe')))
  for (const file of files.filter(name => name !== 'bin/rg.exe')) {
    assert.equal(readFileSync(join(root, file), 'utf8'), 'old', file)
  }
  assert.ok(!readdirSync(root).some(name => name.startsWith('.fetch-backup-')))
})

test('successful replacement retains the existing engine and unrelated files', t => {
  const { root, stage } = fixture(t)
  writeFileSync(join(root, 'bin/local.txt'), 'keep')
  installArtifacts(root, stage, false)
  for (const file of files) {
    assert.equal(readFileSync(join(root, file), 'utf8'), file === 'engine/rubash.exe' ? 'old' : 'new', file)
  }
  assert.equal(readFileSync(join(root, 'bin/local.txt'), 'utf8'), 'keep')
  assert.ok(!readdirSync(root).some(name => name.startsWith('.fetch-backup-')))
})
