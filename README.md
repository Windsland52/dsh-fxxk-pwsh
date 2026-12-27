# dsh-fxxk-pwsh

Windows 上把模型用的 shell 从 PowerShell 换成 bash。插件继承 **本地** 执行器（`LocalBashExecutor`，**不再走 DSH 的 Windows ACL 沙箱**），把 rubash 引擎和 winuxcmd 命令集放到 `PATH` 最前面，所以 `bash -c`、超时、后台任务、输出截断仍由官方本地执行器实现。

> **为什么不用 `SandboxBashExecutor`：** Windows ACL 后端会把每条命令降到 Low 完整性令牌，并给工作区整棵树打一个 standing Low 标签；即使在 `danger-full-access` 下也不会真正解除。结果是 shell 写不了 `~/.dsh` / `%TEMP%` / 任何 Medium 目录，而且标签会沿工作区根传染到其下的其他仓库。本地执行器让命令使用 **Host 进程自身的令牌（Medium）**，这才是开发机 shell 该有的行为。需要写边界的场景请用 DSH 自己的 `workspace-write` 组合，而不是这个插件。

## 安装

需要 Windows、Node.js 22.19.0 或更高版本，以及 DSH `>=0.4.0-rc.1 <0.5.0-0`。更低版本的 DSH 缺少或改动了内置预设所需的插件，请先升级 DSH（0.4.x 线仍适用）。

**插件** 页 → **+ 添加插件** → 输入 `dsh-fxxk-pwsh`，或者

```bash
dsh plugin add dsh-fxxk-pwsh
```

本地开发：profile 的 `package.json` 里加依赖，并把它写进 `dsh.profile.bundles`：

```json
"dependencies": {
  "dsh-fxxk-pwsh": "link:<检出路径>"
}
```

用 `link:` 而不是 `file:`：`file:` 会按安装时快照拷入并可能在 profile 里解析出独立的 `@deepseek-ai/dsh-bash-local` peer 副本，这份副本会遮住 DSH 安装自带的同名包，而它自己的 peer 又解析不到，结果插件加载即失败（新会话没有 `bash` 工具）。`link:` 不装依赖，运行时由 DSH 的 loader 从安装目录解析。

通过插件页或 `dsh plugin add` 安装时，profile 里存的是安装那一刻的快照；改了仓库要重装 profile，见 [排查](docs/troubleshooting.md)（用 `link:` 本地开发且只改 JS 时重载会话即可，改了 `cordis.patch.yml` 仍需重新同步）。

## 装好之后

- 模型拿到的是 `bash` 工具，而不是 PowerShell 工具（`standard`、`ptc`、`cordis` 三套内置预设）。
- bash 5.3 语法（rubash）。缓存里的 `shim` 目录提供 176 个名字：`bash`、`sh`、`jq`、`rg`，加上 172 个 winuxcmd 名字；`awk`/`gawk` 是真 gawk 5.4.1。继承的 `PATH` 仍在后面，`git`、`pwsh` 照常可调。
- 调用方和环境都没设 `LC_ALL` 时补 `C.UTF-8`：`s=中文; echo ${#s}` 得 2，不是 6。

## 三条限制

1. **只对 Windows 生效。** `package.json` 的 `os` 是 `win32`，补丁里的插入行在其它平台 `disabled`，激活代码也会拒绝非 win32。
2. **只覆盖声明了 shell 行的预设。** `minimal` 预设用的是 `persistent-bash` / `persistent-pwsh`，补丁碰不到：Windows 上仍是持久 PowerShell，没有 bash 工具。
3. **信号是模拟的。** `trap TERM` / `trap INT` 不执行，退出码仍是 143 / 130；后台任务在 shell 退出后继续运行。清理逻辑写 `trap EXIT`。

另有一条运行期风险：在预设编辑器里保存一次，可能把 `tool-bash` 在 Windows 上写回 `disabled`，bash 工具随之消失。处理见 [排查](docs/troubleshooting.md)。

## 怎么确认生效

在 bash 工具调用里执行一条：

```bash
command -v bash && echo $BASH_VERSION
```

输出应指向 `%DSH_HOME%\cache\fxxk-pwsh\shim\<12 位 key>\bash.exe`，版本形如 `5.3.20(1)-release`。

## 许可

本插件 MIT。随包的第三方二进制与许可证文本见 [二进制与许可](docs/binaries.md)：rubash、winuxcmd、niubash、jq 为 MIT，gawk 为 GPL-3.0-or-later（附 Corresponding Source 指针），ripgrep 双许可。

文档：[架构](docs/architecture.md) · [二进制与许可](docs/binaries.md) · [排查](docs/troubleshooting.md)
