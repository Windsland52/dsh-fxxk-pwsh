# 排查

## 激活时报缺件

**症状。** 插件没有挂载，日志里有一条以 `dsh-fxxk-pwsh:` 开头的错误，模型侧没有 `bash` 工具。

**原因。** `apply()` 在 `prepareInstallation` 失败时抛 `SetupError`，不降级。四种消息：

```text
the vendored command layer is incomplete: bin/rg.exe (missing). Run `npm run fetch` in the package directory, or reinstall the package.
no shell engine found: engine/rubash.exe is missing. Run `npm run fetch` in the package directory, or point DSH_SHELL_ENGINE at an engine executable.
DSH_SHELL_ENGINE points at <路径>, which does not exist or is empty.
this plugin replaces the Windows shell only; it was loaded on <platform>. Nothing is mounted, because the vendored engine is a Windows build and the Host already provides a bash executor here.
```

引擎文件被截断时，第二条的 `is missing` 会变成 `is truncated (N bytes)`。

**处理。**

- 从仓库安装的：在包目录跑 `npm run fetch`（约五分钟，需要 `git`、`cargo`、`x86_64-pc-windows-msvc`、`tar`、网络）。
- 从 npm 安装的：包本身不完整，重装；`prepack` 会拦下这类包，遇到说明来源有问题。
- 覆盖变量用错了就删掉 `DSH_SHELL_ENGINE`，或者改成存在的可执行文件。
- 非 Windows 上这是预期行为：插件只替换 Windows 的 shell，不该出现在那里。

产物清单、pin 与校验见[二进制与许可](binaries.md)。

## 命令报 126，或者行为不像 Windows 原程序

**症状。** `timeout 180 npm test` 之类直接以 126 退出；`find`、`sort`、`timeout`、`dir`、`more`、`tree`、`whoami` 的行为和 Windows 自带程序不一致。

**原因。** `PATH` 前三项是 shim、`bin/gawk`、`bin`。`shim` 里 172 个名字解析到 `bin/winuxcmd.exe` 这个多合一二进制，其中 `find`、`sort`、`timeout`、`dir`、`more`、`tree`、`whoami` 等覆盖了 Windows 自带的同名程序。`winuxcmd` 的 `timeout` 直接执行目标，而 `npm` 在这类机器上是 `.cmd` 批处理，执行不到就返回 126。

**处理。**

- 直接调用，不要套 `timeout`：`npm test`。
- 确实要 Windows 那一份时写全路径，例如 `"$SYSTEMROOT/System32/timeout.exe"`；批处理入口用 `cmd /c`。
- 这是设计的一部分：shim 排在系统目录之前，bash 语义才成立。要回到 Windows 的解析顺序，看[架构](architecture.md)里的 PATH 组成。

## bash 工具消失，或者多出一个 pwsh 工具

**症状。** 插件还在加载，但模型侧没有 `bash` 工具；或者 `bash` 和 `pwsh` 两个工具都在，而 `pwsh` 跑起来报 bash 语法错。

**原因。** 常见有两种情况：

1. **旧版或旧快照缺少预设覆盖。** `tool-bash` / `tool-pwsh` 声明在各预设的 `config.plugins` 里（嵌套在 `preset-<id>` 行内），base 层也各有一份顶层行。仅写顶层 `- id: tool-*` 时只能改 base 顶层行：
   - `tool-bash` 只被 base 行打开、预设行在 win32 置 `disabled` → `bash` 工具从 base 行来。
   - `tool-pwsh` 的预设行在 win32 是 enabled，顶层关不掉 → 于是多出 `pwsh`。而 `pwsh` 工具走已挂载的 `ctx.shell`（rubash），实际执行的是 bash。
2. **曾在 Web 预设编辑器保存过预设。** 编辑器写入的 profile patch 在 bundle 层之后生效，会把对应预设里嵌套的 `tool-bash` 在 Windows 上写回 `disabled`（见[架构](architecture.md#边界)），导致 `bash` 工具消失。

**检查。**

1. 打开 `%DSH_HOME%\profiles\<profile>\node_modules\dsh-fxxk-pwsh\cordis.patch.yml`，看有没有 `- id: preset-standard / preset-ptc / preset-cordis` 三段覆盖，且每段 `config.plugins` 里 `tool-pwsh.disabled` 为 `true`。
2. 若插件文件本身已带这三段、且重装后 `bash` 工具仍缺失，检查当前 profile 自己的补丁（profile patch）里是否带有对应 `preset-<id>` 的保存覆盖。

**处理。**

- 插件文件缺三段覆盖：本包最新版已内置这三段（见[架构](architecture.md#补丁改的七行)），重装插件或按「改了仓库，行为没变」同步 profile 后开新会话。
- profile patch 覆写了预设：清理当前 profile patch 里由预设编辑器保存出的 `preset-<id>` 覆盖项（或移除其中对 `tool-bash` 的 `disabled` 覆盖），再重载会话。

**另外。** `minimal` 预设用的是 `persistent-bash` / `persistent-pwsh`，不受这三段影响，Windows 上仍是持久 PowerShell，见 [README](../README.md)。

## 改了仓库，行为没变

**症状。** 仓库里的代码已经是最新的，运行中的会话仍是旧行为。

**原因。** profile 里的 `node_modules/dsh-fxxk-pwsh` 是安装那一刻的快照（`file:` 依赖在安装时拷入），改仓库不影响已装副本。

**处理。**

1. 重装 profile 中的插件（插件页重新安装，或重新同步 profile 依赖），然后开新会话。
2. 核对装的是哪份代码：比较 `%DSH_HOME%\profiles\<profile>\node_modules\dsh-fxxk-pwsh\lib\index.js` 与仓库里的同名文件。
3. 换过引擎或产物的话，key 变化会生成新的 shim 目录，旧目录可以删。`DSH_SHELL_ENGINE` 在下次激活（重载插件）时读取；换了引擎，key 跟着变，shim 会重建。

## 确认当前 shell 用的是 rubash

在 bash 工具调用里执行：

```bash
command -v bash
echo $BASH_VERSION
s=中文; echo ${#s}
awk --version
```

对照：

- `command -v bash` 指向 `%DSH_HOME%\cache\fxxk-pwsh\shim\<12 位 key>\bash.exe`。不在这个前缀下说明正在运行的副本不是当前代码构建的（profile 快照或另一次安装），见上一节。
- `$BASH_VERSION` 形如 `5.3.20(1)-release`。
- `${#s}` 得 `2`。得 `6` 说明 `LC_ALL` 不是 UTF-8：环境里已经设了别的值（插件只在环境与调用方都没设时补 `C.UTF-8`），或者插件没有生效，见上一节。
- `awk --version` 打印 `GNU Awk 5.4.1`；`command -v awk` 指向 `…\bin\gawk\awk.exe`。

## 重置 shim 缓存

缓存目录是 `%DSH_HOME%\cache\fxxk-pwsh`（`DSH_HOME` 未设时在 `~/.dsh\cache\fxxk-pwsh`，最后才退回系统临时目录）。整个删掉即可：下次激活会按当前产物重建 176 个名字，并写入 `<key>/.ready`。目录里的 `<key>` 由包版本加布局版本、四个产物的路径与文件内容决定，见[架构](architecture.md)。
