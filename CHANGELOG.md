# 更新日志

[English](CHANGELOG.en.md)

本项目的所有重要变更都记录在这里。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循
[语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

## [0.4.0] - 2026-12-27

### 兼容性变更

- **最低要求为 DSH 0.4.0-rc.1。** `engines.dsh` 与 `dsh-bash-local` / `dsh-subprocess` 的
  peer 范围改为 `>=0.4.0-rc.1 <0.5.0-0`。0.3.x 不再兼容：三套内置预设的覆盖用的是
  `0.4.0-rc.1` 的完整插件清单。

### 修复

- **预设覆盖对齐 dsh 0.4.0-rc.1。** `cordis.patch.yml` 里 `standard` / `ptc` / `cordis`
  三段按 `dsh-web-app 0.4.0-rc.1` 的 `presets/*.patch.yml` 重新同步，仅把内嵌
  `tool-pwsh` 强制为 `disabled: true`。补上新增的 `progress-updates`；去掉已移除的
  `delegation` 分组及其中已废弃的 `workflow-ptc` / `tool-workflow`，三个子代理工具行改为
  预设顶层声明。`minimal` 与 `chat` 预设仍不覆盖。

## [0.3.0] - 2026-12-22

### 兼容性变更

- **最低要求为 DSH 0.3.0-rc.1。** DSH 0.2.x 缺少内置预设所需的插件，请先升级 DSH。已用 Desktop 0.3.0-rc.4 的运行时验证 `standard`、`ptc` 和 `cordis` 三套预设。

### 修复

- 原路径替换等长二进制文件后，插件会使用新版本。重新激活时会检查并修复缺失或损坏的 shim 命令和私有副本。
- 保留调用方指定的 `PATH`，包括不同大小写的变量名和显式空值。仅在未指定时继承宿主的 `PATH`。
- 下载、激活和打包时检查 gawk 所需的五个 DLL，打包时核对其 SHA-256 摘要。
- `npm run fetch` 先在临时目录准备并校验完整产物，再替换已有文件。替换失败时尝试回滚。

## [0.2.0] - 2026-12-13

### 新增

- **支持 dsh 0.3.x。** `engines.dsh` 与 `dsh-bash-local` / `dsh-subprocess` 的 peer 范围新增
  `>=0.3.0-rc.1 <0.4.0-0`；0.2.2 起仍然兼容。`LocalBashExecutor`、`resolve()`、`sandboxMode`
  与「PATH 解析 `bash`」在 0.3 未变，执行器代码无需改动。

### 修复

- **预设覆盖对齐 dsh 0.3.0-rc.1。** `cordis.patch.yml` 里 `standard` / `ptc` / `cordis` 三段
  整块覆盖原先停留在 0.2.2 的插件清单，在 0.3 上会顶掉新增的 `tool-cordis` / `tool-document`、
  引用已改名的 `tool-executor-ptc`（现为 `tool-registry-ptc`）并漏掉 `excludedSkills` 等。
  现按 `dsh-web-app 0.3.0-rc.1` 的 `presets/*.patch.yml` 逐字重写，仅把内嵌 `tool-pwsh`
  强制为 `disabled: true`；`minimal`（用的是独立的 persistent-shell 工具）与新增的 `chat`
  预设不含 `tool-pwsh`，保持不动。

## [0.1.0] - 2026-11-27

首次发布。

### 新增

- **Windows 上的原生 bash 执行器。** 继承 `@deepseek-ai/dsh-bash-local` 的
  `LocalBashExecutor` 挂载 `ctx.shell`，以 Host 自身的中等完整性令牌运行命令，
  避开 Windows ACL 沙箱对工作区和临时目录的 Low 标签传染。
- **随包引擎与命令层。** 内置从 `unixwin/rubash`（`v1.5.2`）源码编译并打上虚拟根 `cd`
  补丁的 `rubash.exe`（bash 5.3 语法），搭配 `winuxcmd` 172 个常用命令、`rg`、`jq`
  与真 GNU `gawk` 5.4.1；未显式设置 `LC_ALL` 时默认补 `C.UTF-8`。
- **激活期硬链接 shim 缓存。** 按包版本、布局盐与产物路径/大小计算 key，在
  `%DSH_HOME%\cache\fxxk-pwsh\shim\<key>` 下先复制再硬链接生成 176 个可执行入口
  （跨卷时退回拷贝），规避 npm 打包展开硬链接及源目录完整性标签继承问题。
- **内置预设与校验门禁。** 通过 `cordis.patch.yml` 在 Windows 上禁用 `pwsh-sandbox`、
  打开 base 层 `tool-bash` 并关闭 `standard` / `ptc` / `cordis` 三套预设内嵌的
  `tool-pwsh`；附带 `PROVENANCE.json` 与 `prepack` PE/SHA-256/许可证校验。

### 说明

- 仅对 Windows（`win32`）生效；非 Windows 平台不会挂载。
- 不提供沙箱写边界，需限制写范围时请使用 DSH 自带的 `workspace-write` 组合。
- 不影响使用 `persistent-bash` / `persistent-pwsh` 的 `minimal` 预设。
