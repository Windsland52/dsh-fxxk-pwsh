# 二进制与许可

`engine/` 与 `bin/` 是 gitignore 的第三方构建，随 npm 包发布，不进版本库。这个页面说明它们从哪来、怎么校验、随包要履行哪些许可证义务。

## 产物

| 路径 | 来源 | 大小 | 记录位置 |
| --- | --- | --- | --- |
| `engine/rubash.exe` | `unixwin/rubash` 的 commit `ec14a90…`（v1.5.2），加 `scripts/patches/cd-virtual-roots.patch`，`cargo build --release --target x86_64-pc-windows-msvc` | 16,082,944 B | `PROVENANCE.json` 的 `artifacts` 与 `sources.engine` |
| `engine/LICENSE.rubash` | 同一 commit 的 `LICENSE`（MIT） | 1,074 B | `lib/artifacts.js` 的 `LICENCES` |
| `bin/winuxcmd.exe` | niubash `v1.5.2` win-x64 归档里的 `winuxcmd/usr/bin/winuxcmd.exe`（`winuxcmd --version` 报 1.2.3；归档的 `PROVENANCE.md` 记 v1.2.3） | 7,892,480 B | `PROVENANCE.json` |
| `bin/rg.exe` | 同一归档的 `winuxcmd/usr/bin/rg.exe`（ripgrep 15.2.0） | 4,218,880 B | `PROVENANCE.json` |
| `bin/jq.exe` | jqlang/jq `jq-1.7.1/jq-windows-amd64.exe`，直接下载 | 985,088 B | `PROVENANCE.json` |
| `bin/gawk/` | 同一归档的 `winuxcmd/opt/gawk/`（gawk 5.4.1）：`awk.exe`、`gawk.exe` 各 1,327,118 B（字节相同），加 5 个 DLL | 整目录 7 个文件、7,626,864 B | `PROVENANCE.json` 记两个 exe |
| `bin/LICENSES/` | 同一归档的 `licenses/` 原样复制，另加 `jq/COPYING` | 21 个文件 | 其中 8 份在 `lib/artifacts.js` 的 `LICENCES` 里，prepack 校验 |

`uname`、`sed`、`grep` 等 172 个 winuxcmd 名字都由 `bin/winuxcmd.exe` 按 `argv[0]` 分发；`awk`/`gawk` 由 `bin/gawk` 提供，`PATH` 里排在 `bin/` 之前，所以命中真 gawk 而不是 winuxcmd 的转发壳。

## `npm run fetch`

在包目录里跑 `npm run fetch`，可加 `--force`（`npm run fetch -- --force`）。

**什么时候真的下载或构建。** 先按 `lib/artifacts.js` 检查：可执行文件按 `minBytes` 下限，许可证文本按存在性。两类都齐、且没给 `--force`，脚本打印「already populated」后退出。

**做的事。**

1. 引擎：`engine/rubash.exe` 已在位就只补 `LICENSE.rubash`；否则 `git init` / `fetch --depth 1` 固定 commit、`git apply` 补丁、`cargo build --release`（约五分钟，`CARGO_HOME` 指向包内的 `.cargo/`）。
2. 下载 niubash 归档，校验 sha256 `7af1f6d1…`；解包后取 `winuxcmd.exe`、`rg.exe`、`opt/gawk/`、`licenses/`。
3. 下载 `jq.exe`，校验 sha256 `7451fbbf…`；再下载 `jq/COPYING`。
4. 重新生成包根的 `PROVENANCE.json`。
5. 复查一遍这次缺的东西，仍然缺就抛错。

两个下载物的 sha256 pin 写在 `scripts/fetch-binaries.mjs` 里；镜像或代理返回别的字节，脚本直接失败，不会把货装进包里。jq 的 pin 就是那个二进制本身的 sha256，写盘不做任何加工。engine 钉的是 commit，补丁的 sha256 记进 `PROVENANCE.json` 的 `sources.engine.patchSha256`。

**`--force`。** 全部重建。重建前删掉脚本自己写的产物（`bin/` 下的命令层、`bin/gawk`、`bin/LICENSES`、以及 `bin/` 里可能残留的清单与许可证文件），避免新旧两版混在一起。

**临时目录。** 下载与解包用的 `.fetch-*` 目录在包根内（已 gitignore），`finally` 里删除；被硬杀会留下 rubash 源码树，需要手动清理。

## 构建前置

`git`、`cargo`、`x86_64-pc-windows-msvc` target、`tar`（Windows 10+ 自带的 bsdtar 够用）、网络。构建一遍约五分钟。

## `PROVENANCE.json`

包根一份，随包发布。字段：

- `package`：包名。
- `artifacts`：每个可执行文件的 `sha256` 与 `bytes`。
- `sources.engine`：`repo`、`commit`、`patch`、`patchSha256`、`licence` 的 URL。
- `sources.commands`：niubash 归档的 `url` 与 `sha256`。
- `sources.jq`：jq 二进制的 `url`、`sha256` 与 `COPYING` 的 `licence` URL。

`scripts/prepack.mjs` 用它对账：六个可执行文件的 sha256 必须与记录一致，否则拒绝打包。手工换了二进制、重新构建过引擎，都要重跑 `npm run fetch -- --force` 再打包。

## 打包前检查

`npm pack` 会自动跑 `prepack`，`npm publish` 先跑 `prepublishOnly`（`npm test && npm run prepack`）。检查项：

- 六个可执行文件存在、达到 `minBytes`、前两字节是 `MZ`（PE 头）。
- 八份必需的许可证文本存在且非空。
- `PROVENANCE.json` 可读、六个产物的 sha256 与磁盘一致、`sources` 存在。

通过时打印 `prepack: 6 binaries and 8 licence texts verified, 30.4 MB.`——这是 `lib/artifacts.js` 里 `REQUIRED` 那 14 个文件的字节和（31,884,331 B，按 1048576 换算），不是 tarball 体积。

## 体积

- 上面 14 个必需文件：31,884,331 B（prepack 打印 30.4 MB）。
- `engine/` 与 `bin/` 在磁盘上的全部内容：36,965,621 B ≈ 35.3 MiB。差额 5,081,290 B 由两部分构成：gawk 的 5 个 DLL（4,972,628 B）与 `bin/LICENSES/` 里另外 14 份文本（108,662 B，包含本包不发布组件的文本）。

tarball 与安装后体积随包内容和 npm 版本变化，不在此写死：用 `npm pack --dry-run` 查看 `package size` 与 `unpacked size`。

## 许可证义务

`bin/LICENSES/` 是上游归档 `licenses/` 的原样拷贝：一个组件一个目录，各带 `LICENSE`（双许可的组件会写明「二选一」）和 `PROVENANCE.md`（上游项目、版本、产物来源、Corresponding Source 指针）。

| 组件 | 许可 | 文本位置 |
| --- | --- | --- |
| rubash | MIT | `engine/LICENSE.rubash` |
| winuxcmd | MIT | `bin/LICENSES/winuxcmd/LICENSE` |
| niubash | MIT | `bin/LICENSES/niubash/LICENSE` |
| gawk 5.4.1 | GPL-3.0-or-later | `bin/LICENSES/gawk/LICENSE` |
| gawk 附带的 5 个 DLL | 见下 | `bin/LICENSES/dll-closure/` |
| ripgrep | 双许可：MIT 或 Unlicense（`LICENSE` 开头写明） | `bin/LICENSES/ripgrep/LICENSE` |
| jq | MIT | `bin/LICENSES/jq/COPYING` |

**gawk。** GPLv3 的义务不只是附文本：`bin/LICENSES/gawk/PROVENANCE.md` 记录了版本 pin、产物来源与 Corresponding Source 指针——GNU 官方 gawk 5.4.1 源码包；并说明重建要从那份源码加 ezwinports 的打包配方起步（配方本身不在归档里，字节级保证靠 `PROVENANCE.md` 记的 sha256 pin）。

**DLL 闭包。** `bin/LICENSES/dll-closure/LICENSE` 是索引，正文在同目录的 `LICENSE-*.txt`：`libreadline8.dll` 对 GPL-3.0，`libgmp-10.dll` 对 LGPL-3.0 / GPL-2.0，`libmpfr-6.dll` 对 LGPL-3.0，`libncurses6.dll` 对 ncurses 的 MIT 式声明，`libgcc_s_dw2-1.dll` 对 GPL-3.0 加 GCC Runtime Library Exception。ncurses 的声明要求随发行物一起提供，这个目录就是随包提供它的地方。

**`fd/` 与 `niugit/`。** 归档的 `licenses/` 里还有这两个组件的文本，拷贝时一并带进来了；这两个二进制本包不发布，见下。

## 不提供 `fd` 与 `git`

归档里还带 `fd` 与 `niugit`（`bin/LICENSES/` 里有这两个组件的许可证与 `PROVENANCE.md`）。本包只取 `winuxcmd.exe`、`rg.exe` 与 `opt/gawk`，因此 shell 里没有 `fd`，也没有自带的 git。`git` 用机器上 Git for Windows 的那个——继承的 `PATH` 排在 shim 之后，照常可调。

## 为什么链接不能预置

`shim` 的 176 个名字由硬链接（不可用时退回复制）构成，不随包发。npm 打包会把硬链接展开成独立文件：172 个名字共享的 4.4 MB inode 会变成上百 MB。名字在首次激活时创建，位置与 key 的规则见[架构](architecture.md)。
