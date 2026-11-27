# Changelog

[中文](CHANGELOG.md)

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
