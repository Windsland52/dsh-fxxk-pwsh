# Changelog

[中文](CHANGELOG.md)

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-27

### Breaking changes

- **Requires DSH 0.4.0-rc.1 or later in the 0.4 series.** `engines.dsh` and the
  `dsh-bash-local` / `dsh-subprocess` peers now declare `>=0.4.0-rc.1 <0.5.0-0`. DSH 0.3.x is
  no longer supported: the built-in preset overrides carry the complete `0.4.0-rc.1` plugin lists.

### Fixed

- **Preset overrides re-synced to dsh 0.4.0-rc.1.** The `standard` / `ptc` / `cordis` blocks in
  `cordis.patch.yml` were rebuilt from `dsh-web-app 0.4.0-rc.1`'s `presets/*.patch.yml`, forcing
  only the nested `tool-pwsh` to `disabled: true`. They now include the new `progress-updates`
  row, drop the retired `delegation` group with its removed `workflow-ptc` / `tool-workflow`
  rows, and declare the three subagent tool rows directly at preset top level. `minimal` and
  `chat` remain untouched.

## [0.3.0] - 2026-12-22

### Breaking changes

- **Requires DSH 0.3.0-rc.1 or later in the 0.3 series.** Upgrade DSH first if you use 0.2.x, which lacks plugins required by the bundled presets. The `standard`, `ptc`, and `cordis` presets were verified with the Desktop 0.3.0-rc.4 runtime.

### Fixed

- Replacing a binary with one of the same size now invalidates the shim cache. Reactivation repairs missing or damaged commands and private copies.
- Preserve the caller's `PATH` regardless of Windows variable casing, including an explicit empty value. Inherit the host's `PATH` only when omitted.
- Check all five gawk DLLs during fetch, activation, and packaging, and verify their SHA-256 digests before packing.
- Stage and validate all artifacts before replacing installed files during `npm run fetch`. If replacement fails, attempt to roll back the changes.

## [0.2.0] - 2026-12-13

### Added

- **dsh 0.3.x support.** `engines.dsh` and the `dsh-bash-local` / `dsh-subprocess` peers now also
  cover `>=0.3.0-rc.1 <0.4.0-0`; 0.2.2 and up remain supported. `LocalBashExecutor`, `resolve()`,
  `sandboxMode`, and the PATH-resolved `bash` spawn are unchanged in 0.3, so the executor code
  needs no edit.

### Fixed

- **Preset overrides re-synced to dsh 0.3.0-rc.1.** The `standard` / `ptc` / `cordis` whole-config
  overrides in `cordis.patch.yml` still carried the 0.2.2 plugin lists, which on 0.3 would drop the
  new `tool-cordis` / `tool-document`, reference the renamed `tool-executor-ptc` (now
  `tool-registry-ptc`), and miss `excludedSkills`. They are now copied verbatim from `dsh-web-app
  0.3.0-rc.1` `presets/*.patch.yml`, forcing only the nested `tool-pwsh` to `disabled: true`.
  `minimal` (which uses the separate persistent-shell tools) and the new `chat` preset ship no
  `tool-pwsh` and are left unchanged.

## [0.1.0] - 2026-11-27

First release.

### Added

- **Native bash executor on Windows.** Extends `@deepseek-ai/dsh-bash-local`'s
  `LocalBashExecutor` as `ctx.shell`, running commands under the Host's Medium token instead of
  the Windows ACL sandbox so workspace trees and temp directories do not inherit Low labels.
- **Vendored engine and command layer.** Ships `rubash.exe` built from `unixwin/rubash`
  (`v1.5.2`) with the virtual-root `cd` patch (bash 5.3 semantics), alongside 172 `winuxcmd`
  utilities, `rg`, `jq`, and GNU `gawk` 5.4.1; defaults `LC_ALL` to `C.UTF-8` when unset.
- **Activation-time shim cache.** Keys `%DSH_HOME%\cache\fxxk-pwsh\shim\<key>` by package
  version, layout salt, and binary paths/sizes, copying sources into `.targets/` before linking
  all 176 command names (falling back to copies across volumes) so npm packing and NTFS labels
  do not break the shell.
- **Built-in preset overrides and pack checks.** Disables `pwsh-sandbox` and nested `tool-pwsh`
  for `standard`, `ptc`, and `cordis` while enabling `tool-bash` on Windows, backed by
  `PROVENANCE.json` and `prepack` checks for PE headers, SHA-256 digests, and third-party
  licence texts.

### Notes

- Applies to Windows (`win32`) only; refuses to mount on other platforms.
- Provides no write sandbox boundary; use DSH's `workspace-write` compositions when write
  confinement is needed.
- Does not affect the `minimal` preset, which uses `persistent-bash` / `persistent-pwsh`.
