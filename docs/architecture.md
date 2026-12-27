# 架构

## 三个问题

1. **Windows 上没有可用的 bash。** `dsh-base` 的 `bash-sandbox` 行在 win32 上 `disabled`，改挂 `pwsh-sandbox`，模型拿到 PowerShell。
2. **Git Bash 在受限令牌下起不来。** 它的 MSYS 运行时必须在 `\BaseNamedObjects` 下创建目录对象；受限令牌丢弃了允许这件事的 SID，创建被拒，`0xC0000022`（拒绝访问）。
3. **执行器写死了裸名 `bash`。** 本地执行器把命令拼成 `['bash', '-c', command]`；裸名由子进程按 spawn 环境的 `PATH` 解析。

## 为什么是 shim + PATH

引擎换成 rubash：bash 5.3 的 Rust 实现，单进程，不依赖 MSYS 运行时。命令层换成 winuxcmd：原生 Windows 构建，同样不依赖 MSYS。

执行器继承 **`LocalBashExecutor`**（不是 `SandboxBashExecutor`），只覆盖 `resolve()`。命令用 Host 进程自身的令牌（Medium）运行，不经过 `ctx.sandbox.confine`，所以不会出现 ACL 后端那套 Low 令牌和 standing Low 标签。超时、后台作业、输出截断仍是本地执行器的实现。裸名 `bash` 解析到 rubash 由 `shim` 目录完成：

- `bash.exe`、`sh.exe` 硬链接到 `shim/.targets/rubash.exe`（源二进制的私有副本）。
- 172 个 winuxcmd 名字硬链接到 `shim/.targets/winuxcmd.exe`（其中 `winuxcmd` 是它自己的入口名）。它是多合一二进制，按 `argv[0]` 分发，`ls.exe` 就是 `ls`。
- `jq.exe`、`rg.exe` 链接到 `.targets/` 里各自的副本；winuxcmd 不发布这两个名字。

**为什么要先复制再链接。** 直接硬链接到包目录里的二进制会让 shim 名字和源文件共享同一个 NTFS file object，也就共享它的强制完整性标签。包如果检出在一个被打过 standing **Low** 标签的目录下，每个 `bash.exe` 都会变成 Low 镜像，于是**父进程是 Medium 也会派生出 Low 的 shell**。先把四个产物复制进 Medium 的 shim 目录（由 Host 创建，初始就是 Medium），再对副本做硬链接，标签就不会跟着源目录跑。

链接在激活时创建，不随包发布：npm 打包会把硬链接展开成独立文件，172 个名字共享的 4.4 MB inode 会变成上百 MB。链接失败（例如跨卷 `EXDEV`）时退回拷贝，因为能跑的 shell 比省下的字节重要。`.targets/` 里每个源二进制只复制一份（约 24 MB），名字仍共享那一份。

`PATH` 顺序是 `shim` → `bin/gawk` → `bin` → 调用方指定的 `PATH`（未指定才继承宿主的 `PATH`）。Windows 下变量名不区分大小写，显式空值表示只保留前三项。gawk 排在 `bin` 之前，`awk`/`gawk` 才命中 `bin/gawk` 里的真 gawk，而不是 winuxcmd 的转发壳；继承的 `PATH` 留在最后，机器上的 `git`、`pwsh` 仍然可调。

## 激活流程

`apply(ctx)` 调 `prepareInstallation({ root })`：非 win32 抛 `SetupError`；按 `lib/artifacts.js` 的 `EXECUTABLES` 校验 `bin/` 下五个可执行文件、五个 gawk DLL 与包内 `engine/rubash.exe` 的大小下限（缺件、零字节、截断一次列出）；引擎先看 `DSH_SHELL_ENGINE`（要求指向一个存在的非空文件），未设再取包内 `engine/rubash.exe`；两者缺失或截断都抛错。shim 放在 `%DSH_HOME%\cache\fxxk-pwsh\shim\<key>`，`key = sha1(包版本 + layout salt + 四个产物的路径与文件内容) 前 12 位`；每次激活检查 `<key>/.ready`、四个私有副本和 176 个命令入口。修复缺失或损坏的文件后再写入 `.ready`（内容是名字数）。然后 `ctx.plugin(RubashExecutor)` 注册 `ctx.shell`（`inject = ['subprocess']`）。之后每条命令走 `resolve()`：按上面的顺序拼 `PATH`，调用方与环境都没设 `LC_ALL` 时补 `C.UTF-8`。

`DSH_HOME` 未设或为空时缓存根退回 `~/.dsh/cache/fxxk-pwsh`，最后才是系统临时目录下的 `fxxk-pwsh`。

## 补丁改的七行

`cordis.patch.yml` 有七个条目：

| 条目 | 作用 |
| --- | --- |
| 插入 `fxxk-pwsh` 行 | 加载本插件；`disabled: !!js process.platform !== 'win32'` |
| `pwsh-sandbox` | `disabled: true`。两个执行器都注册 `ctx.shell`，一个 context 只能有一个 |
| `tool-bash`（base 行） | `disabled: false`。win32 上 bash 工具的来源 |
| `tool-pwsh`（base 行） | `disabled: true` |
| `preset-standard` | 覆盖整套预设声明，把嵌套的 `tool-pwsh` 关掉 |
| `preset-ptc` | 同上 |
| `preset-cordis` | 同上 |

**为什么必须覆盖预设。** `tool-bash` / `tool-pwsh` 在每套内置预设里各自声明了一份，位置是 `preset-<id>.config.plugins`，**不是顶层行**。补丁文件是扁平列表，非 insert 条目按 id 找同名**顶层**行并替换其字段，到不了预设的嵌套 `config.plugins`。只写顶层 `- id: tool-pwsh`（旧做法）只能关掉 base 行；`standard` / `ptc` / `cordis` 里的 `tool-pwsh` 在 win32 上仍是 enabled，于是模型同时拿到 `bash`（base 行）和 `pwsh`（预设行）。而 `pwsh` 工具走的是已挂载的 `ctx.shell`，也就是 rubash——这个 `pwsh` 实际执行 bash，PowerShell 语法全部报错。

`@deepseek-ai/dsh-agent-preset` 的覆盖会整段替换 `config`，所以三条 `preset-*` 必须原样带上该预设的完整 `plugins` 列表，只把 `tool-pwsh.disabled` 改成 `true`。预设有改动（DSH 升级）时要同步这三段。

当前三段按 `dsh-web-app 0.4.0-rc.1` 的 `presets/*.patch.yml` 同步：补上了 `progress-updates`，去掉了已移除的 `delegation` 分组及 `workflow-ptc` / `tool-workflow`，三个子代理工具行由预设顶层直接声明。0.3.x 的预设清单不同，因此本包从 0.4.0-rc.1 起不再兼容 0.3.x。

base 层自己的 `bash-sandbox` 行保持 `disabled`。它加载的是官方执行器，spawn 裸名 `bash` 会找到 Git Bash；插入行替换它，而不是改它的配置。

## 运行令牌

命令用 Host 进程自身的令牌运行（通常是 Medium），因此 `~/.dsh`、`%TEMP%`、工作区都能直接写，不需要再给临时目录单独降级。代价是插件不再提供写边界：需要限制写范围的场景应使用 DSH 自己的 `workspace-write` 组合，而不是本插件。

## 边界

- **非 Windows。** 三层都在：`package.json` 的 `os: ["win32"]`、插入行的 `disabled` 表达式、`prepareInstallation` 的平台守卫。其它平台上不挂载，也不接管宿主已有的 bash 执行器。
- **`minimal` 预设。** 它声明的是 `persistent-bash` / `persistent-pwsh`，与本补丁的 id 不同，因此 Windows 上仍是持久 PowerShell，没有 bash 工具。
- **预设编辑器。** `dsh-web-app` 的 preset 补丁注释写明「Edits saved from the Web editor override this row's `config.plugins` by id from the profile patch」，而 profile 层在 bundle 层之后应用。在编辑器里保存一次，可能把 `tool-bash` 在 Windows 上写回 `disabled`；处理见[排查](troubleshooting.md)。
- **缺件即失败。** `apply()` 抛 `SetupError`，消息里带缺失文件与修法。没有引擎的插件不降级：降级会按继承 `PATH` 去找系统 `bash`，结果要么报 `ENOENT`，要么静默跑成系统 Git Bash（失去 rubash 5.3 与 winuxcmd 语义）。
- **缓存目录与 key。** 产物换了路径或内容就换 `<key>`，旧目录不会被复用，可以整个删掉。`DSH_HOME` 不同的两个宿主不共享 shim。

产物的来源、校验与许可证义务见[二进制与许可](binaries.md)。
