# dsh-tabs

English | [中文](#中文)

A tabbed host for **DeepSeek Harness (DSH)** web interfaces. One window, an
always-visible tab bar, and one tab per Harness: the local one, plus one per remote
machine reached over an SSH tunnel. A device can also be opened as an **interactive
ssh terminal** in a tab of its own.

**The local tab is a peer of the remote ones, not their host.** That is why this is an
application rather than a plugin — the four things a plugin cannot have are in
[Why this is not a plugin](#why-this-is-not-a-plugin).

---

## Quick start

1. **A current `dsh` on `PATH`**, installed with Node. The packaged Desktop
   application does **not** count: it ships its Harness inside `app.asar` and installs
   no `dsh` command.
2. **Install, then download Electron.** Electron 44 has no `postinstall` step, so the
   ~150 MB binary is a command of its own:

   ```
   npm install
   npm run install-electron
   ```
3. **Start it.**

   ```
   npm start
   ```

**Put the checkout anywhere except `$DSH_HOME`.** On Windows Electron cannot start
from inside that directory at all — it exits silently, with no error and no output —
and the measurements are in [Keep it out of `$DSH_HOME`](#keep-it-out-of-dsh_home).

## What it does

- **The local tab** runs this machine's own `dsh web --no-open --port 0`, reads the
  port and the session token off the readiness line it prints, and points a
  `<webview>` at it.
- **A remote tab** runs the same program on the far side over SSH, then opens a
  second, bare `ssh -N -L` tunnel to the port the first connection announced. Nothing
  is installed on that machine.
- **A terminal tab** runs `ssh -tt` on a local pseudo-terminal, so a device can be
  used as an interactive shell as well as a Harness: the window's size reaches the far
  side, and `Ctrl+C` and full-screen programs behave as they do in a terminal.
- **A local terminal tab** runs a shell, or a coding agent such as `pi` or
  `opencode`, on this machine. It is the same pty and the same xterm as a device
  terminal; what is missing is ssh, the device record and the network.
- **Teardown closes stdin**, which is what the remote program blocks on, so the far
  side's server is reaped rather than left holding its port.

## Features

| | |
| --- | --- |
| **A tab bar that stays** | The bar *is* the window chrome, so it never scrolls away with the interface it switches. |
| **Light or dark, from the system** | The bar, the popover, the panels and every terminal follow the desktop's light/dark setting while the window is open — including the two surfaces the OS paints itself, the background behind the page and the caption-button strip. A terminal is recoloured, not rebuilt, so its scrollback survives the switch. |
| **`Alt+1…9` from anywhere** | Handled in the main process, so the key still arrives with focus deep inside a remote interface — where a listener in the page would never see it. |
| **The local Harness as a peer** | The same tab semantics for the local Harness and for every remote one, in one window. |
| **Nothing installed on the far side** | An SSH server and a Node-installed `dsh` are the whole requirement; the remote's own OS picks the port, so a connect cannot collide with a server someone started by hand. |
| **A device book in the plugin's schema** | `$DSH_HOME/dsh-tabs.json` — a file of its own, seeded from the Desktop plugin's `remote-devices.json` on first run, never written by two processes at once. |
| **A key or a password, per device** | The default is the operator's own ssh — agent, `~/.ssh/config`, the usual identities — with `BatchMode=yes` so a key-less machine fails instead of hanging. A device marked **Password** is asked for one on first connect and reuses it for the rest of the run; it is never written to the book, and the helper that answers ssh reads it from the environment, not from the command line. |
| **Several addresses per machine** | A device keeps a LAN address and a Tailscale one side by side. **Auto** probes them together and picks the first reachable LAN address, with the overlay as the fallback; a choice made in the device row is written to the book and stays until you change it. Terminals and `Stop host` use the same choice as the Harness tab. |
| **A readable failure** | A connect that fails quotes the far side's own words, including the CLIXML error stream PowerShell produces on a Windows host. |
| **A version floor that speaks up** | `src/localdsh.js` checks `dsh --version` before the local tab starts, so an old CLI names itself instead of arriving as a credential error 45 seconds later. |
| **A restart that does not need a relaunch** | `⟲` on a tab stops its Harness and starts it again, waiting for the old process to actually exit — so picking up a changed Harness or profile is one click instead of closing the application. |
| **Selecting is not connecting** | A tab that is not up stays down when it is selected; its panel offers **Connect**, so moving around the bar never starts a Harness on a machine nobody asked to use. |
| **A terminal per device** | `+` → the device row → **Terminal** opens an interactive shell over the same ssh, on a real pty: the account's login shell on POSIX, PowerShell 7 (falling back to Windows PowerShell) on Windows. Resizing the window resizes the far-side terminal, and `Ctrl+C`, `vim` and a full-screen prompt behave as they do in a terminal. |
| **This machine's own shell and agents** | `+` → **On this machine** opens a local shell, or a coding agent (`pi`, `opencode`) in a project folder you pick. The programs are resolved on `PATH` when the popover is drawn, so a missing one is a disabled button that says why, and a tab that starts anyway fails with the sentence its resolver produced. |
| **One instance, and a `--version` that answers** | A packaged Electron binary has no version flag of its own, so `dsh-tabs --version` used to come up as a second window *with a second local Harness*; it now prints and exits, and a second launch hands its window forward instead of starting another Harness. |
| **A host that outlives the connection** | Turn **Persistent** on for a device and its Harness keeps running when the tab closes, the window quits or the network drops. The next connection adopts that same process instead of starting a second one, so the Sessions it holds — every Session in that DSH home — are the ones you left, and a lost tunnel reconnects on its own. **Stop host** (`■`) is the one control that ends it. |

## Requirements

**The machine you connect to:** an SSH server, and `dsh` on `PATH` installed with Node.
The account can be answered with a key (the default) or a password; a password-only
account is a device marked **Password**, and needs `PasswordAuthentication yes` (or
keyboard-interactive) on that server.
A Windows host additionally needs `sshd` enabled, which Windows does not do by default
— see [What the remote needs](#what-the-remote-needs).

**This machine:** a Node-installed `dsh` at **`0.2.0-rc.2` or newer**, because the local
tab runs it. Below that floor the CLI cannot read the credential store, and the failure
it prints is about an API key rather than about an old install.

**The platform:** everything documented here was built and measured on Windows. The
POSIX and macOS branches are in the source and covered by the offline suites; neither
has been driven against a live host from this checkout.

## Install

**From a release.** Download `dsh-tabs-<version>-setup.exe` from
[Releases](https://github.com/OahzOb/dsh-tabs/releases) and run it. It installs per
user — no administrator prompt — into `%LOCALAPPDATA%\Programs\dsh-tabs`, with a Start
Menu shortcut, and leaves `$DSH_HOME` and the device book alone.

The installer is **not code-signed**, so Windows SmartScreen shows "Windows protected
your PC" on first run: **More info → Run anyway**. The release notes carry the
SHA-256 of the installer.

**From source.** [Quick start](#quick-start) still works and is still the way to run a
checkout. Two environment fallbacks this machine needed are in
[Running it](#running-it) — an `ELECTRON_MIRROR` for a network where the GitHub release
CDN is unreachable, and a writable `TEMP` for an environment that refuses `mkdtemp`
outside its own workspace.

### Updates

Versions from `0.2.0` check GitHub Releases ten seconds after launch and say nothing
when they are current. **`+` → Check for updates** asks immediately, and is the control
to use when the launch check failed or was skipped.

A newer release is offered with its notes. **Download** is a separate choice; the
installer is fetched in the background, its hash comes from the release's `latest.yml`
over HTTPS, and when it is ready the app offers **Restart and install** — choosing
**Later** installs it when the application quits. The first installer has to be
installed by hand; only the versions that contain the updater can update themselves.

## Using it

- **Tabs** are the local Harness and every device in the book. A tab is a
  *configured thing*, not a transient view, so it stays in the bar whether it is up
  or down; the `×` **disconnects** it rather than removing it, and removing a device
  is the `+` popover's job.
- **Selecting a tab does not connect it.** A click and `Alt+digit` move the
  selection and do nothing else: a tab that is not up shows a panel with **Connect**,
  and that button is what starts the machine. A failed tab's panel offers **Try
  again** the same way. This is the Android client's rule, adopted here because a tab
  switch used to start a Harness on somebody else's machine as a side effect of
  looking at it.
- **`⟲` restarts** the tab's Harness: it stops what is running, waits for the
  process to be gone, and connects again. This is how you pick up a change to `dsh`
  or to a profile — the operation that used to mean closing the application. A
  persistent host, including the local one, also has `■` to **Stop host**: `×` only
  lets go of it, and `■` is the one control that ends it.
- **`Alt+1…9`** selects a tab, from anywhere, including while you are typing
  inside a remote interface.
- **`+`** lists the devices, adds one, and removes one. A row's **Auto / address**
   selector writes the choice to the book; **Addresses** edits the full list, first
   line primary, each extra line `label=host`. The form's **SSH key**
  (the default) and **Password** choices are the two ways an account can be answered:
  a password device asks for its password the first time it is connected, keeps it in
  memory for the rest of the run — reconnects and terminals reuse it — and forgets it
  when the far side refuses it. Nothing about the password is written to disk.
- **Terminal** in a device's row opens an interactive ssh shell in a tab of its own.
  `×` closes it and ends the session, `⟲` reconnects it in place, and `exit` leaves
  the transcript on screen with a **Reconnect** button. `Ctrl+Shift+C` and
  `Ctrl+Shift+V` copy and paste; right-click copies a selection, or pastes when there
  is none.
- **On this machine** in the `+` popover opens a local tab with no device involved:
  **Shell** starts in your home directory, and **pi** or **opencode** asks for a
  project folder first and starts the agent there. They are terminal tabs like any
  other — `×` ends the session, `⟲` reconnects in the same folder, and `Alt+digit`
  reaches them from anywhere.
- **Launching it again does not start a second one.** `dsh-tabs --version` prints the
  version and exits; any other second launch brings the existing window forward,
  because a second copy would be a second local Harness nobody can see.

## Documentation

The rest of this file is the engineering record: why the architecture is what it is,
what was measured and how, and the failures that shaped it. It is long on purpose —
each section is a decision that cost something to learn.

| | |
| --- | --- |
| [Why this is not a plugin](#why-this-is-not-a-plugin) | The four things a plugin cannot have, and where the ceiling is |
| [Running it](#running-it) | The install, the Electron pin, and the version check the environment cannot poison |
| [Devices](#devices) | The book, its one write path, and the one field a shell sees |
| [What the remote needs](#what-the-remote-needs) | `dsh` on `PATH`, and enabling `sshd` on a Windows host |
| [How a connect works](#how-a-connect-works) | Two ssh connections, and the teardown contract that reaps the far side |
| [Windows remotes](#windows-remotes) | The PowerShell program, and why the local tab must not be made symmetric with it |
| [Terminals](#terminals) | A pty, xterm, the PowerShell selection, and the one native dependency |
| [Layout](#layout) | Every file and what owns it |
| [Test](#test) | The five offline suites, the live one, and the variables they read |
| [Android: a sibling client](#android-a-sibling-client-not-a-port-of-this-one) | The second client, the protocol both implement, and the artefacts it ports from |
| [The studies](docs/android-ssh-feasibility.md) | Why there is no embedded Node on Android — and [what a WebView does with the tunnel](docs/android-webview-proxy-feasibility.md) |
| [P2P transport](docs/p2p-transport-feasibility.md) | Whether the tunnel could be replaced by hole punching — and what closing Tailscale actually costs |
| [contract.json](docs/contract.json) | The protocol stated in one place a non-JavaScript client can read |

---

<a id="中文"></a>
# dsh-tabs 桌面端（中文）

[English](#dsh-tabs) | 中文

把 **DeepSeek Harness (DSH)** 的网页界面收进一个窗口：本地一个，其它机器上的若干个走 SSH
隧道，一台机器一个标签页，标签栏常驻。

**本地标签页和远程标签页是对等的**，它不是远程标签页的宿主 —— 这正是它必须做成应用、而不是
插件的原因，四条理由见 [Why this is not a plugin](#why-this-is-not-a-plugin)。

---

## 快速开始

1. **`PATH` 上一个足够新的 `dsh`**，用 Node 安装。**打包的桌面应用不算**：它的 Harness 装在
   `app.asar` 里，不提供 `dsh` 命令。
2. **装依赖，再单独下载 Electron。** Electron 44 没有 `postinstall`，那个约 150 MB 的二进制
   要自己跑一条命令：

   ```
   npm install
   npm run install-electron
   ```
3. **启动。**

   ```
   npm start
   ```

**把这个 checkout 放在 `$DSH_HOME` 以外的任何地方。** 在 Windows 上 Electron 从那个目录里
根本起不来 —— 静默退出，没有任何报错和输出；测量过程见
[Keep it out of `$DSH_HOME`](#keep-it-out-of-dsh_home)。

## 它能做什么

- **本地标签页**：在本机跑 `dsh web --no-open --port 0`，从它打印的就绪行里读回端口和会话
  token，让一个 `<webview>` 打开它。
- **远程标签页**：把同一个程序通过 SSH 在对端跑起来，再开一条裸的 `ssh -N -L` 隧道，转发到
  第一条连接报出的端口。对端不装任何东西。
- **关闭靠关 stdin**：对端程序正阻塞在 stdin 上，所以远端服务会被回收，而不是留着占住端口。
- **终端标签页**：通过同一条 SSH 打开一个真正的交互式终端（pty）：POSIX 是账号的登录
  shell，Windows 优先 PowerShell 7、没有就退回 Windows PowerShell。窗口缩放会同步到远端，
  `Ctrl+C`、`vim` 和全屏提示符都按终端的方式工作。
- **本机终端标签页**：不开 SSH，直接在本机跑 shell 或 coding agent（`pi`、`opencode`）：
  同一个 pty、同一个 xterm，少的是 ssh、设备记录和网络。

## 功能

| | |
| --- | --- |
| **标签栏常驻** | 标签栏就是窗口边框本身，不会跟着它切换的界面一起滚走。 |
| **跟随系统明暗** | 标签栏、弹出面板、提示面板和每个终端在窗口打开时实时跟随桌面系统的明暗设置，包括操作系统自己绘制的两处表面：页面背后的底色和标题栏按钮那条带。终端是换调色板而不是重建，切换时滚动历史不会丢。 |
| **任何位置都能 `Alt+1…9`** | 快捷键在主进程处理，所以焦点在远程界面深处时按键照样到达 —— 页面里的监听器永远看不到那些键。 |
| **本地 Harness 是对等的** | 本地和每一台远端在同一个窗口里共用同一套标签语义。 |
| **对端不装任何东西** | 只需要一个 SSH 服务和对端 `PATH` 上用 Node 安装的 `dsh`；端口由**远端**系统自己挑，绝不会和谁手动起的服务撞端口。 |
| **设备簿沿用插件 schema** | `$DSH_HOME/dsh-tabs.json`，独立一个文件，首次运行时从桌面插件的 `remote-devices.json` 播种，绝不会有两个进程同时写它。 |
| **每台设备可以选 key 或密码** | 默认走操作者自己的 ssh（agent、`~/.ssh/config`、默认私钥），带 `BatchMode=yes`，没 key 的机器立刻失败而不是挂住。把设备标成 **Password** 后，首次连接会问一次密码并在本次运行期间复用（重连、终端都用它）；密码不写入设备簿，回答 ssh 的 helper 从环境变量读它，而不是从命令行。 |
| **一台机器多个地址** | 设备可以同时保存局域网和 Tailscale 地址。**Auto** 并发探测，优先选通了的局域网地址，否则退回 overlay；在设备行里选了某个地址会写进设备簿，直到你改回来。终端和 Stop host 与 Harness 标签页用同一个选择。 |
| **失败能读懂** | 连接失败会引用对端自己的原话，包括 Windows 主机上 PowerShell 产生的 CLIXML 错误流。 |
| **版本下限会自己说话** | 本地标签页启动前，`src/localdsh.js` 先查 `dsh --version`；CLI 太旧会直接报名，而不是 45 秒后变成一个凭据错误。 |
| **每台设备一个终端** | `+` → 设备行 → **Terminal**，用同一条 SSH 打开交互式 shell：POSIX 用登录 shell，Windows 优先 PowerShell 7、退回 Windows PowerShell。窗口缩放会改变远端终端尺寸，`Ctrl+C`、`vim` 和全屏程序都正常。 |
| **本机自己的 shell 和 agent** | `+` → **On this machine** 打开本地 shell，或在选定的项目目录里跑 `pi` / `opencode`。程序在弹出面板绘制时就从 `PATH` 解析好，没装的是带原因的禁用按钮；真启动失败时，标签页上留着解析器给的原话。 |

## 环境要求

**被连的机器**：一个 SSH 服务，以及 `PATH` 上用 Node 安装的 `dsh`。Windows 主机还要额外启用
`sshd`，Windows 默认不开 —— 见 [What the remote needs](#what-the-remote-needs)。

**本机**：`PATH` 上 **`0.2.0-rc.2` 或更新**的 `dsh`，因为本地标签页跑的就是它。低于这个下限，
CLI 读不了凭据库，它报出来的是"API key 缺失"，而不是"CLI 太旧"。

**平台**：这里记录的一切都是在 Windows 上构建和实测的。POSIX 与 macOS 分支在源码里、也被离线
套件覆盖，但都没有从这个 checkout 对真实主机跑过。

## 安装

**用 Release。** 从 [Releases](https://github.com/OahzOb/dsh-tabs/releases) 下载
`dsh-tabs-<version>-setup.exe` 运行。它是按用户安装（不弹管理员授权），装到
`%LOCALAPPDATA%\Programs\dsh-tabs`，带开始菜单快捷方式，不碰 `$DSH_HOME` 和设备簿。

安装器**没有代码签名**，所以第一次运行会出现 SmartScreen 的 "Windows protected your PC"：
点 **More info → Run anyway**。安装器的 SHA-256 写在 release notes 里。

**从源码跑**仍然可用，[快速开始](#快速开始) 就是全部步骤。本机踩到的两个环境坑（GitHub
release CDN 不可达时设 `ELECTRON_MIRROR`、环境拒绝在 workspace 外 `mkdtemp` 时改 `TEMP`）见
[Running it](#running-it)。

### 更新

从 `0.2.0` 起，应用启动十秒后会检查一次 GitHub Releases，已是最新时什么都不说。
**`+` → Check for updates** 会立即检查，也是在启动检查失败或跳过时该用的入口。

发现新版本会先显示说明。**Download** 是单独的一次选择；安装器在后台下载，哈希来自 Release
的 `latest.yml`（走 HTTPS），下载完成后应用会问 **Restart and install** —— 选 **Later** 则
在退出时安装。第一个安装器仍要手动装；只有带更新器的版本才能自己更新。

## 用法

- **标签页** 是本地 Harness 和设备簿里的每一台机器。标签页是*配置好的东西*，不是临时视图：
  点击只是选中它，面板里的 **Connect** 才启动；`×` 是**断开**、不是删除。删设备在 `+` 面板里。
- **`Alt+1…9`** 切标签，在任何位置都有效，包括你正在远程界面里打字的时候。
- **`+`** 列出设备、添加设备、删除设备。设备行上的 **Auto / 地址** 下拉会把选择写进设备簿；**Addresses** 编辑完整列表（第一行是主地址，其余每行 `label=host`）。表单里的 **SSH key**（默认）和 **Password**
  是账号认证的两种方式：密码设备第一次连接时问一次，密码只在内存里留到本次运行结束 ——
  重连和终端会复用它，被对端拒绝就清掉重问。密码不会写到磁盘上。
- **Terminal** 在设备行里，点开是一个独立的终端标签页。`×` 关闭并结束会话，`⟲` 原地重连，
  在远端输入 `exit` 则保留输出并给出 **Reconnect**。`Ctrl+Shift+C/V` 复制粘贴；右键在有
  选中内容时复制、没有时粘贴。终端和 Harness 标签用同一套认证：密码设备复用本次运行已经
  问过的那个密码（平台探测也是 ssh 客户端，没有终端可以提示，所以不能等到 pty 里再问）。
  终端从登录 shell 的家目录开始，不吃设备的 `directory` 字段。
- **On this machine** 在 `+` 面板顶部：**Shell** 从家目录开一个本地终端；**pi** / **opencode**
  会先让你选项目目录，再从那个目录启动。它们就是普通终端标签页：`×` 结束会话，`⟲` 在同一个
  目录重连，`Alt+数字` 照样能切过去。重连是**新进程**，不是续接对话 —— 会话记录在 agent
  自己那里，用 `pi --continue`（或它的 `/resume`）接回来。

## 文档

本文件其余部分是工程记录（英文）：架构为什么是这样、实测了什么、怎么测的，以及塑造了它的那些
失败。它很长是有意的 —— 每一节都是一个花了代价才换来的决定。

> 技术细节一律以英文原文为准，中文部分不重复翻译，避免两份说明逐渐说不到一起去。

---

# The engineering record

The sections below are in English only. They are the record of what was measured and
why each decision is what it is: the failures that shaped this application, the numbers
behind its timeouts, and the two protocol artefacts a second client ports from.
Translating them would create two descriptions that drift apart, and the code and the
tests only ever reference one.

## Why this is not a plugin

The same feature exists as a Desktop plugin (`plugins/dsh-remote-devices`), and
it works. It also hits a ceiling that no amount of plugin code can lift, because
of where an embedded surface is allowed to live:

| Wanted | Plugin | Reason |
| --- | --- | --- |
| A tab bar that stays visible | no | It has to live inside the surface it switches, so it disappears with it |
| Tabs in the window chrome | no | That row is Electron's native menu; the one window-chrome seat is taken and macOS-only |
| `Alt+1…9` while focus is inside a remote interface | no | Key events do not cross into a `<webview>` guest, and the shell's shortcut registry **replaces** the whole definition list |
| A local tab that is a peer of the remote ones | no | The plugin is a guest of the local Harness, not its host |

Owning the window removes all four. In particular, `before-input-event` fires in
the main process for every web contents — guest included — before the key is
delivered anywhere, so the same handler covers focus in this app's chrome and
focus deep inside a remote interface.

## Running it

```
npm install          # installs the electron wrapper
npm run install-electron   # downloads the ~150 MB binary (Electron 44 has no postinstall)
npm start
```

### The Electron version is pinned, conservatively

The dependency is exact — `"electron": "44.0.0"` — which is what the Harness
desktop application on this machine runs (`Electron/44.0.0`,
`Chrome/152.0.7977.54`, read out of its own binary) and is therefore known to work
here.

**The evidence for the pin was weaker than it looked, and it has since been
re-measured properly.** A later patch release, `44.5.1`, had been observed producing a
real APPCRASH (`0xC0000005` inside `electron.exe`) while `44.0.0` produced a silent
`STATUS_BREAKPOINT` — but that comparison was made from inside `$DSH_HOME`, where
**every** Electron fails, so it may have been comparing two symptoms of one cause.

Re-run on 2026-10-04 from a scratch directory outside the Harness home, with the
harness's own `ELECTRON_RUN_AS_NODE` cleared:

| Binary | The file says | `--version` answers | Window | After 12 s | Closed |
| --- | --- | --- | --- | --- | --- |
| `44.0.0` (pinned) | `44.0.0` | `v44.0.0` | `dsh-tabs` came up | responding | WM_CLOSE, exit 0 |
| `44.5.1` | `44.5.1` | `v44.5.1` | `dsh-tabs` came up | responding | WM_CLOSE, exit 0 |

No Application-log entry naming `electron.exe` was written during either run, and
neither run leaked a `dsh web`. **So `44.5.1` is not broken, and the pin is not
holding back a fix.** Two reasons keep it where it is: `44.0.0` is the version the
Desktop application on this machine runs, which makes it the pair that is known to
work together, and a bump buys nothing that has been measured. The claim to distrust
was never "44.5.1 is bad" — it was "the earlier comparison showed that", and it did
not.

Whatever version is installed, the first thing to run when the window does not
appear is the binary on its own — it bypasses npm and prints an exit code:

```powershell
.\node_modules\electron\dist\electron.exe --version ; $LASTEXITCODE
```

A version string means the binary is fine and the problem is in the application.
Silence plus `-2147483645` means it did not start at all — check the directory
above first, then `Get-WinEvent -LogName Application` for an APPCRASH naming
`electron.exe`.

> **Clear `ELECTRON_RUN_AS_NODE` before believing either answer.** With that
> variable set, `electron.exe` is a Node interpreter: `--version` prints the Node
> version bundled inside Electron, so a **healthy** binary answers `v24.18.1`
> where this document promises `v44.0.0`, and a broken one answers nothing. The
> string is not a version of Electron, and a wrong-looking version is far more
> likely to send you hunting a broken download than a silent exit is.
>
> The variable is set per-process by whatever launched the shell, not at User or
> Machine scope, which is why it is invisible to any check except this one:
>
> ```powershell
> $env:ELECTRON_RUN_AS_NODE = $null                                   # clear it for the child
> (Get-Item .\node_modules\electron\dist\electron.exe).VersionInfo.ProductVersion
> ```
>
> The second line reads `44.0.0` out of the file itself and cannot be affected by
> the environment at all, which makes it the better primary check.
>
> The same variable silently costs you `npm start`, and that failure is worse
> than a wrong version number: Electron runs `src/main.js` as a plain Node script,
> `require('electron')` returns the path to the binary instead of the API, and the
> run dies with `TypeError: Cannot read properties of undefined (reading 'on')` at
> the first `app.on(...)` — a message that names a line of this application and
> not the variable. `main.js` now detects that state at the top of the file and
> exits with the diagnosis and the fix instead.

On a network where the GitHub release CDN is unreachable, point the download at a
mirror:

```powershell
$env:ELECTRON_MIRROR = "https://registry.npmmirror.com/-/binary/electron/"
npm run install-electron
```

If the install fails with `EPERM ... mkdtemp` under `%LOCALAPPDATA%\Temp`, give
the installer a writable temporary directory instead — `@electron/get` creates
its staging directory through `fs.mkdtemp`, which some environments refuse
outside the workspace:

```powershell
$env:TEMP = "$PWD\.tmp"; $env:TMP = $env:TEMP
npm run install-electron
```

## Devices

The book lives at `$DSH_HOME/dsh-tabs.json` and uses the same schema as the
plugin's, plus one field the plugin has no notion of — `auth`, which records that a
device is answered with a password instead of a key. It is a **separate file on
purpose**: two processes writing one JSON file would clobber each other, and this app
must not corrupt a book the Desktop plugin is still using. On first run the plugin's
`remote-devices.json` is copied over, so devices configured there are waiting here.

Each device is `{label, host, user, sshPort, directory?, auth?, addresses?,
addressChoice?}`. A Windows host needs nothing extra — the shell family is detected.
`auth: "password"` says the account is answered with a password instead of the
operator's key; its absence is the key, so a book written before the field existed
keeps its exact behaviour.

### One machine, several addresses

A device can be reached by more than one address — a LAN IP at home and a
Tailscale IP away from it. The book keeps `host` as the **primary** address and
puts the others in `addresses`, so a record copied to the Desktop plugin or to
the Android client (which both understand the older, single-address shape)
still names a machine:

```json
{
  "label": "box-a",
  "host": "10.0.0.2",
  "user": "deploy",
  "sshPort": 22,
  "addresses": [
    { "host": "<tailscale-ip>", "label": "Tailscale" }
  ],
  "addressChoice": "auto"
}
```

`addressChoice` is either `"auto"` or the host the operator picked in the `+`
popover; a pick is written to the book and survives a restart. In automatic
mode `src/addresses.js` probes every address **concurrently** with a short
timeout and takes the first reachable one in preference order: private IPv4
(`10/8`, `172.16/12`, `192.168/16`), IPv6 ULA and link-local first, then
everything else. Tailscale's `100.64/10` is deliberately in the second group —
it is the fallback, not a LAN. A name is never guessed to be local. When nothing
answers, the primary address is used anyway so ssh says exactly why it failed,
and the transcript names the addresses that were tried.

The decision happens before any ssh client starts, so the platform probe, the
server connection, the tunnel, a terminal and `Stop host` all reach the same
machine by the same path. A device with only one address is never probed: there
is no choice to make, and a connect should not pay a timeout for nothing. The
choice is made once per connect, never in the middle of a live session; the
host key pin stays per device, because the machine — not the path to it — is
what was trusted.

### Every write goes through one door

`src/devices.js` exposes `mutate(change)` and everything that edits the book uses
it: adding, removing, and the detected shell family. Nothing calls `load()` and
then `save()` in sequence any more.

That is not tidiness. **`load()` followed by `save()` is a lost update** whenever
anything else can write in between — the second writer's copy is the one that
survives and the first one's changes are gone. This book had two writers that
overlap in practice: every tab activation persists a detected platform, and the
`+` popover edits the same file. Measured on this project, that combination could
**resurrect a device that had just been removed**, or **silently drop an edit that
had just been saved** — and it did so often enough that the suite driving both
paths failed about one run in three.

The schema being shared with the plugin is what made that a real risk rather than
a theoretical one, and the fix has a matching limit worth stating plainly:
`mutate` serializes the writers **inside this process**. The separate file is what
keeps the plugin's process out, and that is the whole reason the file is separate.

### The book cannot hold everything the operator can type into it

Two rules the schema was missing, both of which were silent when broken, and both
reachable from a file the operator edits by hand:

- **An id is a tab.** `tabs` is keyed by device id, so a record whose id is `local`
  did not merely collide with the local tab: `tabFor` found the existing tab, wrote
  the device's label over it, and `devices:remove('local')` then tore the local
  Harness down and deleted its tab for the remainder of the session — nothing
  recreates it, because `ensureLocal` runs once, at boot. Two records sharing an id
  were the quieter half of the same problem: they collapsed into one tab and the
  second device was unreachable. `RESERVED_IDS` and the uniqueness check are in
  `devices.js`, checked when the book is read **and** when it is written, and
  refused at the `devices:save` boundary with a message naming the id.
- **A port is an argv element of `ssh`.** `Number(incoming.sshPort) || 22` turned
  `'2222x'` into a silent 22, and passed `'-5'` straight through to `ssh -p -5`
  because `Number` accepts it. `normalizePort` refuses anything that is not a whole
  number in range, for the same reason `remote.directoryProblem` refuses a directory:
  the alternative is a value that reaches a program as something other than what was
  typed. An empty field is the documented way to say "not specified" and still takes
  the default.

**A record the checks reject is dropped and reported, not repaired and not thrown
over.** Dropping, because the rest of the book is not made worse by its absence;
reported, because a device that has silently disappeared is the one failure a
hand-editable file must not have, and this application is the only thing that knows
why. Throwing would have been worse than either: the file is JSON with no editor
inside the window, so a single typo would lock the operator out of the application
that would have told them what was wrong. The messages travel with `devices:list`
and are drawn above the device rows in the `+` popover. The rewritten book is
written back out, so the message is not repeated on every launch.

### One field is placed inside a shell, so one field is restricted

`directory` is the only value in the book that is not merely *passed* to a program
but **written into a shell program as text** — in four different branches, and they
do not agree on how to quote it:

| Branch | How it is embedded | Safe? |
| --- | --- | --- |
| POSIX remote / local | `shellSingleQuote` — single quotes, embedded quotes doubled | yes, by construction |
| Windows **remote** | `windowsLiteral` inside the script sent as `-EncodedCommand` | yes, by construction |
| Windows **local** | `cd /d "<directory>" && dsh web …` handed to `cmd /c` | **no** — and it is the only one |

`cmd /c` takes a single command *string*, and `cd /d` needs its path in double
quotes, so a directory containing `"` closed the quote and everything after it
became a new command:

```
directory   ~/work" & calc.exe & "
cmd /c      cd /d "~/work" & calc.exe & "" && dsh web --no-open --port 0
```

**That is fixed by refusing the value, not by escaping it.** `%VAR%` and delayed
`!VAR!` expand even *inside* double quotes, so a path that looks safely quoted can
still be rewritten before `cd` ever sees it, and cmd's rules differ between its
command line and a batch file. Reproducing all of that correctly for a field that
normally holds something like `C:\work` is not worth the complexity. So
`remote.directoryProblem()` rejects `"` `'` `%` `!` `&` `|` `<` `>` `^`, and
everything else is quoted normally. POSIX is deliberately **not** restricted: a
single-quoted POSIX string has no metacharacters at all, so `~/work; rm -rf /` is
just an odd directory name there.

Two things worth knowing about it:

- **The value is checked twice** — when the popover saves it, so a typo is reported
  while the operator is still looking at the field, and again in `connectLocal`,
  because the book is a JSON file that can also be edited by hand.
- **The injection was latent, not live.** `activate()` never passed a directory to
  the local tab, so the unescaped concatenation was not reachable through the UI.
  It is fixed anyway: the parameter exists for exactly that purpose, and the next
  change to use it would have made it live.

### What the remote needs

A **Node-installed `dsh`**, not the packaged Desktop application. The Desktop
ships its Harness inside `app.asar` and installs no `dsh` command, so a machine
with only the Desktop installed cannot serve as a remote. The local tab has the
same requirement for the same reason, and it uses whatever `dsh` is on this
machine's PATH.

> If the local tab looks older than the Desktop application you are used to, that
> is why: this machine's global CLI is a different install from the Harness
> bundled inside the Desktop app. Update it with
> `npm install -g @deepseek-ai/dsh@latest`.

A Windows remote additionally needs an SSH server, which Windows does not enable
by default. In an **administrator** PowerShell there:

```powershell
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
Set-Service -Name sshd -StartupType Automatic
Start-Service sshd
New-NetFirewallRule -Name sshd -DisplayName 'OpenSSH Server' -Enabled True `
  -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22
```

Authorize the key. A **non-administrator** account reads
`%USERPROFILE%\.ssh\authorized_keys`; an **administrator** account reads
`%ProgramData%\ssh\administrators_authorized_keys` instead, and that file's ACL
must be restricted to SYSTEM and Administrators or sshd ignores it.

A key is not the only way: mark the device **Password** and the window asks for the
account's password instead. Windows' `sshd_config` ships `PasswordAuthentication no`,
so a password-only Windows host has to say `PasswordAuthentication yes` (and restart
the service) before it will accept one.

## Passwords: the half a GUI cannot type

`ssh` has no option that takes a password. What it has is `SSH_ASKPASS`: when ssh
needs a secret and has no terminal to read one from, it runs that program and reads
the first line of its stdout. That is the door this application uses, and it is a
deliberately narrow one — the secret is never an argv element, so it never appears in
a process list, a transcript, or an error message the renderer could echo.

**The Windows client was the open question, so it was measured** against a real
`sshd` on this machine (OpenSSH_for_Windows_9.5p2, with a temporary local account):

| asked | measured |
| --- | --- |
| Does the Windows port honour `SSH_ASKPASS` at all? | Yes: `debug1: read_passphrase: requested to askpass`, then `Authenticated to 127.0.0.1 … using "password"`. |
| Does it need `DISPLAY`? | No, not with `SSH_ASKPASS_REQUIRE=force`. The helper ran with the variable unset. |
| Will it run a `.cmd` helper? | Yes — a generated `askpass.cmd` was executed and returned the password. |
| Does a path with a space in it work? | Yes; tried with the helper under `…\askpass probe\`. |
| What happens with the wrong password? | `Permission denied (password).` — the helper was asked, and the answer was refused. |

So the password path needs **no extra binary**: not `sshpass` (which has no Windows
build), not `plink` (whose `-pw` puts the secret in the command line), and not an
in-process SSH library (which would replace the operator's own ssh config, agent and
`known_hosts` semantics for every device).

**How a password device differs.** `remote.sshPasswordOptions` replaces the key
block with:

```
-o BatchMode=no -o StrictHostKeyChecking=accept-new -o ConnectTimeout=… \
-o PreferredAuthentications=password,keyboard-interactive \
-o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1 -p <port>
```

Each line is load-bearing. `BatchMode=no` is the opposite of what the key block
wants: the key block's `BatchMode=yes` exists so a key-less GUI fails instead of
hanging, and it also forbids the askpass call. `keyboard-interactive` is not
decoration — a PAM-configured host often offers *only* that method, and a client
that names only `password` is refused with a perfectly good password.
`PubkeyAuthentication=no` is the requirement itself: the device was configured not
to depend on a key, and offering one first would spend an authentication attempt on
it. `NumberOfPasswordPrompts=1` matters because the helper answers every prompt with
the same string, so a second prompt is the same wrong password again — three
failures against a host with a lockout policy. `StrictHostKeyChecking=accept-new` and
the port are copied unchanged: the host-key policy belongs to the application, not
to how the account authenticates.

**Where the secret lives, and where it does not.** It is typed into a dialog the
renderer draws and is passed straight back to the main process, which keeps it in one
in-memory map keyed by device id for the run. It is written to
`SSH_ASKPASS`'s child environment as `DSH_SSH_PASSWORD`; the helper reads it there
and prints its UTF-8 bytes. The book is never written, the state pushed to the page
never contains it, and a terminal's transcript never shows it. The environment of a
live ssh child is readable by the same user's other processes — that is the same
threat model as `sshpass -e`, and no better or worse than the password being in the
application's memory — which is why there is no "remember" option rather than a
promise about one.

**The Windows helper is not `echo %DSH_SSH_PASSWORD%`.** That breaks on `&`, `|`,
`<`, `>` and `^`, and a PowerShell write through `[Console]::Out` transcodes non-ASCII
passwords through the OEM code page. The generated file therefore hands the whole
job to PowerShell by absolute path, and writes `[Text.Encoding]::UTF8` bytes to the
raw stdout handle; the smoke suite runs it with a password containing every one of
those characters and a Chinese word, and compares the bytes.

**A refused password is the only thing that forgets one.** `askpass.isAuthFailure`
matches `Permission denied` and `Auth fail` and nothing else, so a timeout or a
changed host key leaves the password in memory. A refusal clears it and the dialog
reopens with ssh's own sentence, which is what "asked again rather than retried"
means on the Android side too.

**A terminal asks for the same password, once.** Its platform probe is an ssh client
that runs before the pty exists, so the password has to arrive through askpass there
as well; typing it into the pty instead would ask for it twice. The probe and the
interactive session share the run's cached secret, and an ssh session that ends with
`255` on a password device clears it so the next `⟲` asks instead of replaying it.

**What a second client has to reproduce** is in `docs/contract.json` under
`sshAuth`: both option blocks, the helper variable and the `force` requirement, and
`stored: false`. The same section carries a `libraryRequirement` for a client that
speaks SSH through a library rather than the `ssh` binary: setting a password covers
only the `password` method, and a PAM-only host that offers `keyboard-interactive`
refuses a correct password unless the client answers that method too. That is not
theory — it is the bug the Android client had until it grew a `UserInfo`. The key
block's bytes did not change when this was added, which is what keeps an old book,
the plugin's pinned copy and the Android parity test untouched.

## How a connect works

Two ssh connections per device, deliberately:

1. **The server.** `dsh web --no-open --port 0` runs on the far side, so the
   remote's OS picks a free port and a connect can never collide with a server
   someone started by hand. The real port is read back from the readiness line.
2. **The tunnel.** A bare `ssh -N -L` forward to the port the first one
   announced.

The teardown is the load-bearing part. A remote command started over ssh does
**not** reliably die when the connection goes away — measured on this project, a
plain `exec dsh web` and even one under `ssh -tt` both survived the client being
killed outright, leaving an orphaned server holding the remote port. So the
server is backgrounded and the remote shell blocks on stdin instead: sshd hands
it a pipe that reaches EOF the moment the connection ends, however it ends, and
the server is always reaped. That is why the ssh client is always given a stdin
pipe that is never written to and never closed early, and why `stopTab` closes
that pipe *before* killing anything.

### A connect in flight is owned by the tab it is for

**The teardown above only ever ran on a connection that had finished connecting,
and that leaked.** `activate` attached its connection to the tab only after every
`await`, and `stopTab` stops what is attached — so for the whole of a connect,
which is seconds on a slow host, the tab looked idle to everything that stops tabs.
A read-only audit drove the real `src/main.js` through the stubbed-Electron harness
with the connect held open, and its probe output is the shape of the defect:

```
S1 after disconnect:     local:running dev-a:idle    | stops: 0
S1 after connect lands:  local:running dev-a:running | stops: 0
S2 after remove:         local:running dev-a:running
S2 after connect+quit:   local:idle dev-a:idle | stops: 2 | stopped ids: ["local","dev-a"]
```

The `×` beside a tab that said *starting* was a control that did nothing. Removing
the device deleted the tab and left the attempt running, so the far side kept a
`dsh web` holding a port that nothing in the application could name any more. The
quit path walked `tabs` and found nothing to stop for the attempt either.

Every activation now carries an **attempt record**, created before the first `await`
and reachable from the tab for as long as the attempt is alive. Three things follow
from it, and each was a separate bug found on the way:

- `stopTab` cancels the attempt as well as the connection, so `×`, removal and
  `before-quit` all reach a connect that is still running.
- The attempt holds **two** channels of cancellation, because a connect waits on
  things that are not processes. `abort` is the caller's `AbortSignal`, which covers
  the device-book read, the version probe and the platform probe; `stop` is the
  connect path's own teardown, handed over per spawn. A cancel has to work wherever
  the operator's click lands, so the two overlap on purpose.
- Ownership is `cancelled` on the attempt, **not** the absence of the tab's token.
  Comparing a token against a field that `stopTab` cleared meant a cancel issued
  before the token was written put the same value back and the attempt looked live
  again. That is not hypothetical: it is what the test written for this fix caught,
  and the tab came back up `running` under a `×` the operator had already pressed.

The attempt also stays reachable until `activate` is finished with it, rather than
being cleared the moment the connect returned. Clearing it there reopened a
microtask-sized window — connect resolved, tab not yet the owner — in which nothing
anywhere could stop two ssh clients that were already running. Measured as a removed
device that left its connect running.

### Nothing contains a throw in the connect path, and what that cost

`devices.normalize` keeps a NUL byte in `host` — the book is hand-editable, and
`spawn` answers it with `ERR_INVALID_ARG_VALUE`. With no `try` anywhere in
`activate`, the rejection went to whichever caller happened to be awaiting it, so
the tab stayed at `starting` with an empty panel, no `error`, and a second click
that did nothing: the one state this application can reach with no way out of it.
Unhandled, the same rejection terminated the process outright — Node's default for a
promise nobody handles — before the window had drawn anything.

`runConnect` now turns a throw into a result, and `activate` turns a result into
`state='failed'` with the message on the tab, which is what the panel already
renders and what the "Try again" button retries. The boot chain carries a `.catch`
as well, for a rejection above the connect, and prints it rather than exiting
silently. The message is the platform's own, not a sentence of ours: it names the
offending value.

**And the `.catch` needed something to write to, which is why two calls moved out of
the chain it protects.** `installIpc()` and `ensureLocal()` were the first two
statements inside `.then(...)`. A rejected `whenReady` therefore meant no IPC
handlers and no local tab — so the handler that exists to report the failure had
neither a channel to draw through nor a tab to draw on, and the recovery was one
line on a terminal in front of an empty screen. Neither call needs a ready
application (an `ipcMain.handle` is inert until a window asks; the local tab is a
plain object), so both run at load and the `.catch` can now put the reason on the
tab and open the window that shows it.

### The readiness reader let go of the output, and kept the listener

`awaitReady` accumulated everything the server ever printed and re-scanned the whole
buffer on every chunk: `raw += chunk` and `stderr += chunk` were unconditional, and
`readyUrl(raw)` slices at the last newline and runs a regular expression over the
result. So a session that ran for an hour held an hour of output, and each new chunk
cost a pass over all of it. Measured with a `PassThrough` in place of the child:
five chunks after the resolution produced five more `onLine` calls and 600 kB of
retained text; the same five now produce none and retain none. The failure path was
the worse half — the timeout fires once and a child that never announces a URL keeps
printing, on the path that already takes 45 seconds.

**The listener stays attached, and that is not an oversight.** A pipe nobody reads
fills, and the child then blocks on its next write — and the process that would
block is the one being waited for. So the handler returns immediately once the
question is settled, for both outcomes. What this gives up is the post-readiness
tail of the transcript: a tab records a connect, and a connect is not a session log.

The settled reader also answers `buffered()` — the bytes it is holding — because "it
did not grow" is otherwise a claim about a private variable, and the suite that pins
it has to be able to see the variable.

## Windows remotes

There is no `bash -lic` to ask for, so a Windows host gets a PowerShell program
instead. The shell family is detected, not configured: `uname -s` is sent as a
single argv element with no metacharacters, so a POSIX host answers `Linux` or
`Darwin` on stdout while cmd.exe and PowerShell both fail the command and print
nothing. Only ssh's own exit code 255 means the connection failed, and that is
reported straight through — an unreachable host fails **once**, with the ssh
error, instead of twice under a platform guess.

> **This path works, and it is worth saying so precisely, because the same
> construction fails for the local tab.** The Windows program starts the server
> with `Start-Process -NoNewWindow`, and that is exactly what broke the Windows
> *local* tab — there, PowerShell is spawned with pipes by this application and the
> server gets no usable stdout. Over ssh the same script is spawned by sshd
> instead, and **measured against a real Windows host it works**: the far side is
> classified `windows`, the readiness line arrives, the tunnel comes up and the
> interface loads.
>
> What is different is the handle setup the parent hands PowerShell — a console
> versus a set of pipes — and that has not been pinned down further. The point of
> recording it is that the two cases must not be "made symmetric" again: the local
> tab was changed to match this program, and it stopped launching entirely.

The Windows program keeps both halves of the POSIX contract: the server's stdout
is **inherited** so the readiness line streams down the channel with no temp
file, and `[Console]::In.ReadToEnd()` blocks until stdin reaches EOF. The script
is passed with `-EncodedCommand` (base64 UTF-16LE), which is the only quoting
strategy that survives ssh joining its argv, the remote's `cmd.exe`, and a script
full of characters cmd would otherwise eat.

One consequence of the watchdog is worth knowing before reading the next
section: the program spends its first **60 seconds** in the "did the child
exit?" loop and only then starts watching stdin. A connect that dies inside that
window is therefore torn down late rather than immediately (measured: the launch
exits at the end of the window, not at the moment stdin closes), which is
harmless — the pipe is already at EOF by then — and is not what the record below
is about.

### A launch that outlived its own connection

The stdin contract fires when the connection **ends**. It cannot fire while the
connection still exists, and sshd has no idle timeout of its own — so a client
that goes away without ending it (an app killed in the background, a Wi-Fi drop
with no FIN) can leave a Harness running on the far side with no client anywhere
that knows it exists. On POSIX that was measured to reap anyway; on Windows it
was written down in the sibling repository as a known leak with "minutes later"
as its symptom, and the two ended up mattering together:

> 2026-11-25, `box-a`, from the tablet. A Harness started by the 18:35 connection
> was still serving at 20:42, four minutes after the same tablet had reconnected at
> 20:41 on a new port. Every Session it had open stayed unopenable in the new
> window: DSH gives a Session **one writer**, the older Harness held the kernel
> lease on each, and the attempt failed with `session/writer-held` — the UI's
> "当前会话已被占用，可能是其他正在运行的 DSH 导致的…". Nothing was wrong with
> the Sessions; they were held by a process nobody could see.

Two Harnesses over one DSH home can never share those leases, so the useful
states are "one" and "none" — and the only place that can enforce that is the
**next launch**, because it is the first thing to arrive after the leak. So the
Windows program now records what it started and reaps that record before it
starts anything:

- the record is `%LOCALAPPDATA%\dsh-tabs\remote-harness.json`, written right after
  `Start-Process` returns (a failure to write it is swallowed — refusing a launch
  over bookkeeping would leak the very Harness the bookkeeping exists to find);
- it holds both `sup` (the launcher's own `$PID`) and `pid` (the Harness), because
  the supervisor is the ancestor `taskkill /T` can walk and a supervisor whose
  connection never ended otherwise waits on stdin for ever — the incident left two
  of them;
- a pid is not evidence on its own, so each is killed only while it still carries
  the identity this launcher gave it: a `powershell.exe` running `-EncodedCommand`,
  or a `node.exe` whose command line carries ` web --no-open --port 0`. A recycled
  pid, an operator's own `dsh web`, and the local tab's Harness are all out of
  reach;
- the launch that wrote the record removes it in its own teardown, so an ordinary
  quit never leaves the next launch something to kill.

Verified end to end against a fake shim and a fake `bin.js`, so no real DSH home
was involved: two launches that never see EOF, the second reaps both processes of
the first, takes the record over, and cleans up after itself; and a normal launch
torn down by stdin EOF removes the record and its Harness. What the mechanism
cannot do is stop a *live* second client: two windows open at the same time on one
far-side home still cannot share Session leases, and the newer launch wins. That
is the same rule as before, now with a repair instead of a manual cleanup.

The `dsh-remote-devices` plugin is the normative copy of these builders and was
not on this machine when the change was made, so `tools/smoke.mjs`'s
byte-identity check against it is one of the two checks it reports as **skipped**.
The same statements have to be carried into the plugin the next time it is
touched, or that check will fail on a machine that has it.

## Persistent hosts

A device can be marked **Persistent** in the popover. The ordinary connect is
built around the opposite promise: the far-side `dsh web` is a child of the ssh
session and is reaped by that session's stdin, because an orphan holding a remote
port is the failure this application exists to avoid. Persistent mode flips that
for one device, deliberately, and the cost is paid elsewhere — in a record, an
adoption rule and a visible stop control.

**The unit is the host, not a Session.** Everything in one DSH home lives in one
Harness process, so one switch makes every Session in that home persistent, and
there is no per-Session granularity to offer: two Harnesses over one home cannot
share a Session's write lease, so "one host" and "none" are the only useful
states.

### Adoption, not takeover

The lease a Session holds is a kernel object with **no expiry** — DSH's own
`session-persistence-jsonl/src/lease.ts` says a live but wedged holder keeps it
until its process exits, on purpose, because expropriating a stalled writer tears
the log. So nothing here steals a Session. Instead:

- a host writes `~/.dsh/dsh-tabs/host.json` (or under `DSH_HOME` when the device
  names one) with `{version, pid, port, token, started}`;
- a connect **adopts** a recorded host whose pid is alive, whose image is a node
  process still running `dsh … web` when the platform exposes that, and whose port
  accepts a connection — independent facts, because a pid is recycled and a port can
  belong to something else. An **unreadable** command line (a host started in another
  logon session) is unknown rather than a denial; see the section below;
- adoption prints the URL from the record, so a reconnect needs no log, no new
  token and no process;
- one `ensure.lock` directory serialises probe-and-start, so two clients that both
  see "no host" cannot both start one. The loser adopts the winner's.

The record holds a launch token, which trades for a browser cookie, so it is
written `0600` on POSIX.

### A host another session started, and the record that must not be deleted first

**Measured 2026-12-03, on the machine this was built on, and it made the local tab
unusable for hours.** A persistent host started over ssh runs in Windows **session
0** under the account's elevated token. A non-elevated process in the interactive
session gets the pid and the image name from `Win32_Process`, but **no
`CommandLine`**. Adoption required the command line to contain ` web `, so the local
tab decided the live host was not a Harness, deleted `host.json`, and then ran
`Set-Content` on `host.log` — which the host still held open through the launcher's
`>` redirect. The truncation threw a sharing violation, PowerShell serialised it as
CLIXML, and the operator saw `FAILED: #< CLIXML`. Worse, the record was already
gone, so the host could be neither adopted nor stopped by either client.

Four rules came out of it:

- **An unreadable command line is unknown, not a denial.** The pid must be alive,
  the image must be `node.exe`, the recorded port must accept a connection, and the
  record's token is what the client will present. On POSIX `ps` can read another
  process's command line, so the old rule still holds there.
- **The record is removed only after the log can be reset.** The reset is the proof
  that no live host holds this home's log; doing it second is what orphaned the
  host. A locked log is now reported as a `HOST error` sentence, not as CLIXML.
- **A start that fails kills what it started.** A WMI-created host has no parent to
  reap it, so a timeout or a readiness parse failure used to leave exactly the
  record-less host the recovery below exists for.
- **A lost record is rebuilt, not mourned.** The log's last readiness line names the
  port and the token, the listening socket names the pid, and the token must still
  answer on loopback before a fresh record is written. The connect prints
  `HOST adopted` — the host existed before it. `stop` applies the same lenient
  identity, and if the kill is refused it keeps the record and says so rather than
  removing the only handle on a process that is still running.

### A host that cannot show a dialog, and the chooser this window lends it

**A host in another logon session can serve Sessions perfectly and still be unable
to draw anything.** On Windows a process created *from* an interactive session
inherits that session — measured 2026-12-07: a scheduled task in session 1 asking
`Win32_Process.Create` for a child got a child in session **1** — so the host this
application starts for its own local tab is on the operator's desktop and its folder
dialogs appear. Adoption ignores logon sessions on purpose (the section above), and
that means the local tab can equally well be pointed at a host started **over ssh**,
which lives in session 0 where there is no desktop to draw on.

Measured on 2026-12-07 against exactly such a host: `add workspace` spawned the
picker worker (a child of the Host), the worker created `#32770 "Select Workspace
Directory"` with `WS_VISIBLE` set, and `IsWindowVisible` still answered **false** —
the session had no foreground window at all (`GetForegroundWindow()` returned 0) —
so the page's request never settled. The `+` was not broken; it was waiting for an
answer that could not be given, and nothing was logged on either side.

**The page is therefore given a chooser by the window that displays it.** DSH's
native picker prefers a desktop-provided chooser over the Host's own dialog when it
finds `__DSH_DIRECTORY_PICKER__` on the page's `globalThis`, and that is the seam
used here: `src/guest-preload.js` exposes one call (`pick() → path | null`) over one
channel, the main process answers it with the same `dialog.showOpenDialog` the
terminals use, and only the **local** tab is given the preload — a remote Host's
directory space is not this machine's, so a path chosen here would name nothing
there. The state push carries the preload's URL per tab (`pickerPreload`), so the
renderer applies a decision the main process made; it never invents one.

Two consequences worth knowing:

- **A guest now runs with one preload, where before it ran with none.** The rule
  that survives is narrower and is pinned in `tools/smoke.mjs`: the *privileged*
  bridge (`window.dshTabs`, which can write the device book) still reaches exactly
  one web contents, and the guest preload can name only the channel that opens a
  folder chooser.
- **A browser showing that same Host gets no such help.** The page is not this
  application's, so the invisible dialog stays invisible; the durable fix belongs in
  the Host, whose interaction chooser should resolve `browse` when it has no display
  to draw on. A client cannot repair that.

### Starting it

- **POSIX**: `nohup dsh web --no-open --port 0 </dev/null >>log 2>&1 &`. `nohup`
  execs, so `$!` is the Harness's own pid; `setsid` was rejected because it forks
  when its caller leads a process group and the pid it leaves behind is then not
  the Harness's.
- **Windows**: a generated `start-host.cmd` created by `Invoke-CimMethod
  Win32_Process Create`. The created process has a `WmiPrvSE.exe` parent rather
  than sshd's PowerShell, so no part of the ssh session owns it — measured on
  2026-11-26: the `dsh web` kept serving after its creator exited, with the chain
  `node → cmd → WmiPrvSE.exe`. The `.cmd` file is not tidiness either: the inline
  form `cmd /c ""set "X=…" && …""` is parsed wrong and reports
  `'"set "PROBE_INLINE' is not recognized`.

Readiness is read from `~/.dsh/dsh-tabs/host.log` — a detached process has no
stdout to watch — and a cold start on a fresh home announced in **6.6 s / 6.9 s**.

### The page, and why the port is fixed

A persistent device gets a **stable local forward port** (41000–41999, derived
from its id). The origin is what the browser keys everything by: the auth cookie
is named `dsh-auth-<host:port>` and signed by a secret persisted in the DSH
credentials, so on a fixed authority a cookie minted by an earlier process is
still accepted by a later one — measured: a restart of the host on the same port
answered `200` to the previous process's cookie, with no token. The page's own
`dsh.sessions.current` lives in the same origin's storage, which is what makes a
reconnect land back in the same Session without a deep link.

That is also why a persistent tab's guest is **not** destroyed when its tunnel
drops: `state: 'detached'` keeps the element, the URL and the partition, and the
page's own transport retries (500 ms → 10 s) heal it when the port comes back.
The `×` on such a tab means "let go", and its title says so; quitting detaches
every persistent tab. **Stop host** (`■`, and the banner while detached) runs the
stop program: kill the recorded pid, remove the record.

### What it deliberately does not do

- **No watchdog.** A host that dies stays dead until the next connect starts one;
  the Session log is still on disk, so the history is there and the interrupted
  turn is marked as such.
- **No stealing.** A host started by hand (`dsh web` typed into a shell) has no
  record, so it is invisible to this application. POSIX can name the lease holder
  from `/proc/<pid>/fd`; Windows cannot map a named kernel semaphore back to a pid,
  so there it can only be reported as occupied.
- **No second host per home.** Two clients on the same machine and home share the
  record on purpose: the local tab, a device tab and the Android client all adopt
  one host, because two Harnesses over one home cannot share Session write leases.
  What they must not do is start a second one while the first is alive, and the
  record, the lock and the log-reset check are what prevent that.

## Terminals

A device can also be opened as an interactive shell: **`+` → the device row →
Terminal** creates a tab of its own and runs `ssh -tt` into the account's shell. It is
not a Harness tab in disguise — the two sessions are independent, and closing one does
not close the other — and it is not a separate terminal window: it lives in the bar
like everything else, which is the point of the application.

### A shell needs a terminal, not two pipes

`src/terminal.js` runs ssh on a **local pseudo-terminal** (`node-pty`) and the page
draws it with xterm.js. Both halves are load-bearing:

- The local pty has a size, and ssh forwards it as the far side's window size; a
  shell on pipes gets 80×24 for ever, and `vim`, `top` and a wide prompt all wrap at
  the wrong column. Measured against a live Ubuntu host: `stty size` reported `42 130`
  in a 1024×768 window, and `33 103` after the window was resized to 820×620 — the
  window-change path works end to end.
- It also puts the local ssh client in raw mode, which is what lets `Ctrl+C` reach the
  far side as the byte its line discipline turns into a signal, and what lets a
  full-screen program talk to a terminal. `-tt` is still passed, because a
  command-carrying session (the Windows one) needs a pty of its own on the far side;
  the local pty is what gives that remote pty a size.

xterm is the other half. A `<pre>` can show the bytes, but it cannot answer the cursor
position report `vim` waits for, and it cannot repaint a prompt in place.

### Windows gets PowerShell, and the selection is not a shell one-liner

A Windows host's ssh default shell is whatever `DefaultShell` says, often `cmd.exe`.
The terminal starts a real PowerShell instead, preferring **PowerShell 7** and falling
back to Windows PowerShell 5.1:

```powershell
$shell = Get-Command pwsh -CommandType Application -ErrorAction SilentlyContinue
if ($null -ne $shell) { & $shell.Source -NoLogo } else { & powershell -NoLogo }
```

It is sent as `powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand
<base64>`, for the reason `remote.windowsCommand` already documents: ssh joins its argv
with spaces and hands the result to the far side's default shell, and Windows has three
of those in common use, each parsing quotes and metacharacters differently. Base64 of
UTF-16LE contains no character any of them acts on. The outer PowerShell is only the
selector; the inner one is interactive and loads the operator's profile, so `exit` ends
the session rather than dropping them into a wrapper prompt.

The obvious `where pwsh >nul 2>nul && pwsh -NoLogo || powershell -NoLogo` was rejected:
cmd's `||` also fires when pwsh exits with a **non-zero code**, so typing `exit 1` in
PowerShell 7 would start Windows PowerShell underneath it. The selection above runs
once, before the interactive shell starts, and cannot be re-entered.

POSIX takes the opposite approach on purpose: **no command at all**. ssh then starts
the account's login shell, which is the literal thing the operator would have got.
`terminalCommand` has no POSIX branch for that reason.

### This machine, with no ssh at all

The same module also opens programs locally: **`+` → On this machine → Shell / pi /
opencode**. Nothing about the pty or the emulator changes — a local tab is the same
`spawnSession` with a different `file` — and every difference is in how the program is
found and where it starts:

- **Resolution is on `PATH`, when the popover is drawn, and the answer is an absolute
  path.** That is not tidiness: ConPTY does **not** search `PATH` the way a shell does.
  Measured while this was written: `pty.spawn('pwsh', …)` throws `File not found:`,
  while the same call with the absolute `C:\Program Files\PowerShell\7\pwsh.exe`
  starts. (`ssh` never showed this because `connect.sshExecutable` resolves it first.)
  The same resolution fills the popover: `listPresets()` answers `available: false`
  with the reason, so a missing agent is a disabled button rather than a folder chooser
  that could only end in a failure.
- **A `.cmd` file is not an executable.** `pi` and `opencode` install as `.cmd` shims
  on Windows, which `CreateProcess` cannot run; the resolved shim is handed to
  `cmd.exe /d /s /c`. No quoting is added, because node-pty quotes each argv element
  itself — the first attempt at quoting around it produced
  `'\"<root>\pi.cmd\"' is not recognized`, measured, which is why the path is passed
  bare.
- **The directory is a property of the spawn, not a `cd`.** ConPTY honours `cwd` and
  `env` (measured: a child asked for `<root>\project`, with a variable set only in the
  spawn options, saw both), so `pi` starts in the project the operator picked and its
  first prompt is already there. **Shell** starts in the home directory; the other two
  ask for a folder, defaulting to the last one chosen **in this run** — a project from
  last month is a worse default than home.
- **A local tab is still a session, not a configured thing.** `⟲` starts a new
  generation in the same folder, `×` ends the process and removes the tab, and the
  label carries the folder (`pi — dsh-workspace`) because two agents in two projects
  are two conversations, not two identical tabs.

The resolution uses the `PATH` this application was started with. A Windows shortcut
inherits the user's environment and finds npm's and Pi's shims; a macOS or Linux
desktop launcher can start with a shorter `PATH` than a login shell, and a preset then
shows up disabled with that reason — start the application from a shell, or fix
`PATH` in the launcher, to make it available.

A **device** can already run an agent the same way: open its **Terminal** and type
`pi` there, if the far side has it installed. What a local tab adds is the button, the
folder chooser, and a `⟲` that reconnects to the same project without retyping
anything — the tool is the same process either way.

A reconnect is a **new process**, not a resumed conversation: the agent's own session
store still holds the transcript, so `pi --continue` (or its `/resume`) is how the
conversation comes back. The tab deliberately does not choose a session for the agent —
guessing "the most recent in this folder" could hand the operator somebody else's
conversation, and the agent already has a command for the question.

### The first thing a failing ssh prints has nowhere to go yet

The tab is `running` the moment the pty exists, but the renderer still has to receive
the state push, create an xterm and send `attach` back. A successful connect spends that
window printing a login banner; a failed one prints the reason, and the reason is the
only part anybody needs. So the session holds its output until `attach` (512 kB, oldest
dropped first) and releases it in order. Without the buffer a failed terminal would show
an empty screen and an exit code, which is the least useful pair it can produce.

### A terminal tab is a session, not a configured thing

A device's Harness tab stays in the bar whether it is up or down, because the device is
configured. A terminal is not: it appears when the operator asks for it, `×` closes it
(and ends the session), `⟲` reconnects in place, and `exit` leaves the tab with its
transcript and a **Reconnect** button rather than making the output disappear. The tab
carries a `generation`; a new one is what tells the renderer to clear the screen and
attach to the new session, because a state push alone cannot distinguish "this session
printed more" from "this is a different session".

The ssh options are the Harness tabs' — `remote.sshOptionsFor`, which is
`BatchMode=yes` for a key device and the askpass block for a password one — plus
`StrictHostKeyChecking=accept-new` and the device's port. A password device's terminal
uses the password the Harness tab already asked for, once per run: the platform probe
that runs before the pty exists is a second ssh client with no terminal to prompt on,
so letting the pty ask would mean typing the same password twice. The shell starts in
the account's home directory; the device's `directory` field belongs to the Harness
tab and is not applied to a terminal.

`Ctrl+Shift+C` and `Ctrl+Shift+V` copy and paste, right-click copies a selection or
pastes when there is none, and `Alt+1…9` still selects tabs from inside the terminal —
the shortcut lives in the main process and never depends on the page.

### The one native dependency

`node-pty` is a native module, and this is the only one in the application. Three
things make it survive packaging:

- **`npmRebuild: false`.** The published package carries a Node-API prebuild for
  win32-x64 (and darwin). A Node-API binary does not need rebuilding for Electron's
  ABI, and a rebuild would require a compiler on every machine that packages the app.
  The packaged build was launched and a terminal opened in it, which is the check that
  this is not just an intention.
- **`asarUnpack: ["node_modules/node-pty/**"]`**, because a `.node` file cannot be
  loaded from inside an asar archive, and the ConPTY helper (`OpenConsole.exe`,
  `conpty.dll`, `winpty-agent.exe`) has to sit beside it as a real file. The `.pdb`
  files that come with the prebuilds are excluded; they are debug symbols and most of
  the package's size.
- **A lazy `require`.** `src/terminal.js` loads the module on the first terminal, not
  at application start, so a machine where the binary cannot load still gets the local
  Harness, the device book and the offline suites; the one terminal tab reports the
  load error instead of the application failing to start.

## Layout

```
src/main.js        the window, the tabs, the tunnels, the shortcuts
src/preload.js     the renderer's entire view of the main process
src/remote.js      what to run on the far side — a copy, see below
src/askpass.js     the password half of an ssh login: the helper ssh asks, and the environment that makes it ask
src/devices.js     the device book
src/addresses.js   which of a device's addresses this connect uses
src/terminal.js    a device's terminal: the ssh argv, the pty, and its buffer
src/renderer/      the tab bar, the guest host and the terminal host
assets/icon.svg    the application icon, 32 pixels and up
assets/icon-small.svg  the same icon for 16, 20 and 24, where the detail above stops working
tools/smoke.mjs    offline checks
tools/terminal.mjs the terminal module against a fake pty
tools/render-icon.cjs  an icon SVG to PNGs, through Chromium, at the sizes a shell asks for
tools/make-ico.cjs     those PNGs into one .ico
```

**Two dependencies are application components rather than build tooling.**
`@xterm/xterm` and `@xterm/addon-fit` are loaded by the renderer from
`../../node_modules/…` and are inside the application archive in a packaged build;
`node-pty` is the pty binding and is unpacked beside the archive. Neither is copied into
`src/`, which would make a vendored file that nothing updates; the cost is that the
paths in `index.html` are relative to the packaged layout, and `test:smoke` is what
pins the files they name.

**A device in the popover is a card, not a line of controls.** The picker, the
action buttons and the inline address editor used to be siblings in one 380px flex
row; with several addresses configured they drew on top of each other. The card now
stacks what a machine *is*, what you can *do* to it and how you *reach* it, and the
editor is a full-width line below both. The popover width follows the window on a
narrow desktop, and `tools/renderer.mjs` pins the structure so the overlap cannot
come back quietly. The palette is the Android client's dark one — including the
contrast floors that client measures — and keyboard focus, reduced motion and
narrow-window rules live in `style.css` rather than in inline styles, which the
renderer's content policy forbids.

### Light, when the system asks for it

**The shell had one palette and the page it hosts had two.** A `dsh web` interface
is an ordinary Chromium document, so it has always followed the operating system's
light/dark setting; the window around it did not, because its colours were a single
`:root` of dark values. On a light desktop that read as a dark bar, a dark terminal
and a light page inside it — the one thing in the window that was not the same
application.

Electron feeds `prefers-color-scheme` from `nativeTheme`, and a renderer hears it
while running. Measured on 44.0.0 with a hidden window, flipping
`nativeTheme.themeSource` and reading the media query back: `true, changes=0` →
`false, changes=1` → `true, changes=2`, with no reload anywhere. So the window
needs no channel of its own to know the scheme — the stylesheet has a second
`:root` under `@media (prefers-color-scheme: light)`, and `app.js` reads the same
query for the part CSS cannot reach.

**Two surfaces are not CSS.** The background behind the web contents and the band
Windows paints the caption buttons on belong to the main process, which cannot read
a custom property, so `WINDOW_THEMES` in `src/main.js` restates the palette once per
scheme. They were `#16161a` — which is neither `--bg` nor `--bar` — before this, so
even a light window would have kept a dark caption strip in one corner. The overlay
now takes **the bar's** colour rather than the background's, because the buttons sit
inside the tab strip and a different shade there is a visible box. A `nativeTheme`
update repaints both with `setBackgroundColor` and `setTitleBarOverlay` without
touching the page, and `tools/main.mjs` builds a window on a light system and flips
it after the window exists.

**A terminal is a canvas, so it gets a palette rather than a variable.** `xterm`
restates both sets in `TERMINAL_THEMES`. A theme change assigns the new object to
`options.theme`; the emulator is not rebuilt, because it holds the scrollback the
operator is reading and a pty on the far side. The light ANSI set keeps the hues —
red is still a failure — and inverts brightness instead, so `white` is a dark grey
and `brightWhite` a light one; that pair is the one colour in the set that cannot
clear 4.5:1 on its own background, which is what "bright" means on light paper.

**Contrast is measured, not eyeballed.** On the light palette `--fg` on `--bg` is
16.5:1, `--dim` on `--bar` 5.8:1, the shortcut hint 4.8:1 and the destructive red
5.0:1, and every terminal colour clears 4.5:1 except `brightWhite` (3.7:1). The
dark set is untouched: a pixel comparison of the rendered window against the one
`HEAD` produced differs in 4,606 of 675,840 pixels (0.68%), and 4,528 of those are
the scrollbars, which used to be painted near-white in a dark window and now follow
the palette because `color-scheme` is declared per scheme. That declaration is the
other half of the change: scrollbars, text fields and the popover's `<select>`
dropdown are drawn by Chromium, and `color-scheme: light` on a light window is what
tells it to draw them light.

**The two palettes cannot drift apart quietly.** Every colour is a variable
declared in both blocks, and `tools/smoke.mjs` reads the stylesheet and fails when a
colour has no light value — a rule that keeps the dark value in a light window is
the bug itself. A second check refuses a `WINDOW_THEMES` value that is not one of
those variables, so the native strip cannot be painted a shade the page does not
use, and `tools/renderer.mjs` flips the fake media query to watch a live terminal
recolour without being rebuilt.

The Android client has no light mode, so this is a difference between the two on
purpose: the dark window is what keeps them the same application, and the light one
is the desktop following the machine it runs on.

**The icon is generated from a drawing, once per size, and the small rungs come from
a second drawing.** `assets/icon.svg` says what the application is — a window with a
tab bar, a dashed link out to two more machines, which is the sentence this whole
project is: one window, one session per machine, and the ones that are not here are
reached over a link. `tools/render-icon.cjs` rasterises it through Chromium — the
engine this application already is — and `tools/make-ico.cjs` packs the results into
the `.ico`.

Three things about that were decided by rendering the ladder and looking at it:

- **16 is rendered at 16, not scaled from 256.** A downscale is a different picture
  from a small render, and at 16 pixels the only question is whether the shape
  survives.
- **Below 32 the drawing changes rather than shrinks.** `assets/icon-small.svg` gives
  up the second tab, takes a wider margin, and draws the links solid: a dash rhythm
  says "across a distance" at 64 pixels and says nothing at all at 16, while a solid
  line still says the two shapes are joined. The small rungs keep the meaning and drop
  the detail.
- **The palette is measured, not chosen.** `#fbfbfb` and `#31343c` are the tile and the
  mark of the DeepSeek Harness desktop application's own icon, read out of its pixels.

The Android client's launcher icon is the same drawing split into an adaptive icon's
two layers, and its geometry lives in `design/ic_launcher.svg` there. The two are
kept in step by hand, so a change to the mark is a change in two repositories — the
alternative, one repository reading the other's assets, would break the rule that
each checkout stands on its own.

`src/remote.js` is a **copy** of the pure builders in the `dsh-remote-devices`
plugin. A standalone application cannot import from a plugin directory the
operator may delete, so the logic is duplicated rather than shared — and
`tools/smoke.mjs` asserts that every copied function is still byte-identical to
the original. Drift fails the suite instead of surfacing later as a mysterious
connect failure.

### Keep it out of `$DSH_HOME`

**This is the failure that cost the most time, and the cause is the directory, not
the code.** Electron cannot start from anywhere under the Harness home directory
on the machine this was built against. Measured with the same 73-file
distribution copied to five places — identical bytes, verified file counts:

| Location | `electron.exe --version` |
| --- | --- |
| `<home>\.dsh\apps\dsh-tabs\node_modules\electron\dist` | no output, exit `-2147483645` |
| `<home>\.dsh\apps\dsh-tabs\inside-dsh-dist` | no output, exit `-2147483645` |
| `<home>\.dsh\electron-probe3\dist` | no output, exit `-2147483645` |
| `<home>\dsh-probe3\dist` | `v44.0.0`, exit 0 |
| `<root>\dsh-electron-test` | `v44.0.0`, exit 0 |

It is the exact directory name, not the shape of the path: `.dshX`, `.dsh2` and
`.x` under the same parent all work, `C:\Users\…\.dsh` does not, and `.dsh` is a
plain NTFS directory on the same volume with no reparse point. `node.exe` runs
fine from inside `.dsh` — it is specific to Electron.

`-2147483645` is `0x80000003`, `STATUS_BREAKPOINT`, which is what Chromium's
`BreakDebugger()` terminates with when no debugger is attached: a fatal check
before anything can be logged. So the symptom is a silent no-op — `npm start`
prints its banner and returns to the prompt with no error at all.

The mechanism is **not** known. What is ruled out, each by measurement: it is not
the code signature (the same failure reproduces with a signed Electron), not Smart
App Control (turning it off and rebooting changes nothing, and the machine's
code-integrity log has no entry naming Electron), not the process that launched it
(a WMI-created process outside the launcher's job object behaves identically), not
the file name (renaming changes nothing), not `PATH` (a system-only `PATH`
changes nothing), not a corrupt download (the zip's SHA-256 matches Electron's own
`checksums.json`) and not an incomplete extraction (73 files, all present).

**So: put this application anywhere outside `$DSH_HOME`.** It lives in the workspace
container that holds it, beside its Android sibling, for exactly that reason — the
measurements above were taken from a directory one level shallower, and the move
changed nothing. Nothing about it depends on the location.

## The local tab needs a current `dsh`, not a credential of its own

**This section replaced a wrong diagnosis, so it is worth reading as a warning
about the class of bug rather than the instance.**

The symptom was a failed first turn in the local tab:

```
llm-deepseek: no API route for provider route "deepseek-official";
store DEEPSEEK_API_KEY through the credentials service (the web Models page
writes it), or export DEEPSEEK_API_KEY in the launching environment
MISSING_CREDENTIAL
```

The message says a shell-launched Harness needs `DEEPSEEK_API_KEY` in its
environment, and that reading was taken at face value: the conclusion recorded
here was that only the desktop shell can reach the encrypted store in
`$DSH_HOME/.credentials.yaml` and hand the key over, so a second local Harness
could never have it.

**That was wrong, and one timestamp disproves it.** The credential store had not
been written for two days, and the environment still had no `DEEPSEEK_API_KEY` —
yet the local tab started working. The only thing that changed in between was the
global CLI: it was `0.1.7-rc.2` and was upgraded to `0.2.0-rc.2`, the same version
the desktop application bundles. **`dsh` reads the credential store itself; the
version on `PATH` simply has to be recent enough to do it.** The old one falls
back to the message above, which tells you to export the variable because that is
the only route *it* has.

So there is nothing to configure — and there *was* a dependency this application did
not check, which it now does:

> **The local tab runs whatever `dsh` is on `PATH`, and its version is load-bearing.**
> Two releases behind is enough to break it, with an error that points at credentials
> rather than at the version.

`src/localdsh.js` runs `dsh --version` before the local tab launches anything, and
refuses with the version it found, the version it needs, and the command that fixes it.
Two things about it are worth knowing:

- **The floor is the version this application was measured against**, `0.2.0-rc.2`, not
  the oldest one that might work. `0.1.7-rc.2` is known to break; one release behind has
  not been measured either way, and a floor set optimistically is a floor that reports
  nothing while the operator gets the credential error anyway.
- **It does not make a broken install work — it makes it say so.** An old `dsh` used to
  hang until the 45-second readiness timeout and *then* report a credential error, which
  is the least actionable pair this application can produce. The check answers in about a
  tenth of a second and names the thing to change.
- **It resolves `%SystemRoot%\System32\cmd.exe` rather than trusting `PATH` to have
  it**, which is the same rule `connect.js` applies to `ssh` and `remote.js` applies to
  the local Harness, and it matters more here than in either of those. A packaged
  application is not launched from a developer shell, so PATH is not something to lean
  on — and this probe decides whether the local tab is *allowed to start*. With the bare
  name, a PATH-less environment produced no version and the refusal that followed blamed
  the operator's `dsh` install, sending them to `npm install -g` for a problem that was
  a `PATH`.

The POSIX probe asks for an interactive login shell (`bash -lic`), the same one the
Harness itself is started with, because an nvm install puts its bin directory on `PATH`
from `~/.bashrc` — a probe without `-i` would report "not found" for a machine where the
launch works.

The three remedies the message suggests (store it from the Models page, export it, or
run no second local Harness) remain valid, but none of them was the actual fix, and none
of them is needed on a current install. The third one is no longer something an
operator has to arrange: there is one instance and one local Harness, by construction.

## The local Harness is a host, not a child of this window

A cold start leaves the Local tab idle and starts nothing; the operator presses
**Connect** when they want the Harness. Closing the window does not end it either.
The local tab keeps the page's session only for the window that is showing it, so
a host that outlives the window has to outlive its port, token and pid too — which
is the problem the persistent-host protocol in `remote.js` already solves for
machines reached over ssh. `connectLocalPersistent` runs that same ensure program
on this machine: it adopts the host recorded in `$DSH_HOME/dsh-tabs/host.json`, or
starts one detached and records it. `stopLocalHost` runs the matching stop program
from an explicit **Stop host** action, and nothing else ends one.

That is why the tab now has both `×` and `■` like a persistent device: `×` lets go
of the host, leaving the tab idle so the next Connect adopts it; `■` ends the host
and its Sessions, and `⟲` is the one operation that replaces it with a new one.
`before-quit` no longer kills a local Harness. The three obligations this removes
from the application are the reason for the change: no process to auto-start at
boot, no port to hold hostage until the window closes, and no second Harness over
one DSH home after a restart — two such processes contend for Session write
leases and produce `session/writer-held`.

`tools/main.mjs` drives the application with a stubbed connect path and asserts
that a cold boot connects nothing, that quitting ends device tunnels but not the
local host, and that only Restart/Stop host end one. `tools/connect.mjs` checks
that the local argv really runs the recorded-host programs on both shell families.

## Restarting, one instance, and what "the web process is still there" was

> The first paragraph below describes how things worked when the local Harness was
> a child of this application. It is kept as the record of that design and of the
> leak it fixed; the process that describes the current design is the section above.

Closing the window is clean — verified on a real instance with nothing else running:
`CloseMainWindow` on the window quits the application, the tree kill in `connect.js`
runs, and `cmd.exe`, the `dsh web` node process and its listening port all disappear
within six seconds. That is the path an operator actually takes, and it works.

**Terminating the process outright still leaks it, and that part is not fixable from
inside.** Nothing in the child can prevent it: the application is the one that knows
the process tree, and a terminated application runs no code. What *is* fixable — and
what the rest of this section is about — is every case where the application was not
what got terminated, and where the web process therefore looked permanent.

**And a copy nobody closed looks exactly like a leak.** Two things used to produce a
second `dsh-tabs` with its own `dsh web`, with nothing on screen to say so:

- **`dsh-tabs.exe --version` came up as a whole application.** A packaged Electron
  application has no version flag of its own, so the command that reads like a
  version probe was a launch: window, local Harness, a loopback port held until
  somebody noticed. Reproduced on this machine — probing the installed binary's
  version left a second `dsh-tabs.exe` with its own `cmd.exe → node` tree alive, and
  the process listing is what found it.
- **A second launch was a second application.** There is no single-instance lock in
  `requestSingleInstanceLock`'s absence, so double-clicking the shortcut, or a script
  that runs the binary, produced another window and another Harness. Closing the
  window the operator was looking at left the other one's web process serving.

Both are fixed in `main.js`, before anything is created:

| | |
| --- | --- |
| `--version`, `-v` | prints `package.json`'s version and exits — no window, no Harness |
| `--help`, `-h` | prints what the binary does and exits |
| a second launch | the lock is refused, one line goes to stderr, the existing window is raised, and the process exits |

The exit is `app.exit(0)` rather than `app.quit()`, and the losing branch registers
nothing at all. Both are load-bearing rather than tidy: with no window and no
`window-all-closed` handler, a `quit()` is a process that sits there looking alive —
measured, the refused second launch printed its line and stayed running — and anything
registered on the way out is a Harness started by the copy that was supposed to do
nothing.

### The register-then-declare crash, which shipped and was caught in the installed build

The first version of the lock put `app.on('second-instance', …)` above the module's own
state, and the handler reads `mainWindow`. **A `let` cannot be read until its
declaration has been evaluated**, so a second launch that arrived while `main.js` was
still being evaluated threw

```
Uncaught Exception:
ReferenceError: Cannot access 'mainWindow' before initialization
    at …\resources\app\src\main.js:164:3
```

and Electron answered that with a main-process error dialog **over the running
application**. Seen from outside, with no terminal attached: the installed window's
title became `Error` instead of `dsh-tabs`, which is how it was found — a `shot.ps1`
capture looking for the window by its exact title stopped matching.

The window for it is the whole of the rest of the module — `startApplication`
registers the IPC handlers, the boot chain and the local tab — so it is tens of
milliseconds wide, wide enough to hit by double-clicking a shortcut twice. Two things
came out of it:

- **The declarations sit above the lock**, so everything a registered handler can reach
  exists before the handler is registered. That is the fix, and it is the general rule
  rather than a patch for this one handler.
- **`tools/smoke.mjs` now fires the event while the module is loading**, by replacing
  `Module._load` and calling the registered listener from a `setImmediate` scheduled
  before `src/main.js` is evaluated — the last moment a launch can arrive while the
  first instance is still loading. Confirmed to bite: putting the declaration back
  where it was makes that check fail with `mainWindow is not defined`, and no timing
  benchmark is involved.

Verified afterwards in a real window across second launches at 250, 400, 700, 1200 and
2500 ms (`e2e-lock.ps1` in the ignored `scratch/`): every one exited, said `dsh-tabs is
already running`, and left the first instance titled `dsh-tabs`.

Restarting is also a first-class control now (`⟲` on a tab), because the honest way
to replace the local Harness should not be to close the application — that is the
operation which, when it does not go cleanly, is what leaves the stray process behind.

### A tab that says running and shows nothing

**The complaint that started this: the window came up, the Local tab said running with a
green dot, and the content area was a flat rectangle.** No panel, no message, and
pressing F5 did not help — which ruled out a document that failed to load, because a
failed load in Chromium draws an error page, and what was there was the application's own
background colour. The guest renderer process existed, so a webview had been attached.

What the server answers is the whole story, and it was measured against a real Harness on
this machine:

| request | answer |
| --- | --- |
| the URL from the readiness line, token included | `303` + `Set-Cookie: dsh-auth-…`, then the app |
| the same URL with the token stripped, or wrong | `400`, **empty body**, in 13–16 ms |
| the same URL with a stale `dsh-auth-…` cookie from an earlier run | `401 dsh web authentication required; reopen the URL printed by dsh web.` |

A guest navigated to one of those refusals has nothing to paint: the empty `400` is a
blank rectangle, and the one-line `401` is a blank rectangle with a sentence in it that
disappears against the dark chrome. Either way the tab strip goes on saying **running**,
because the *tab* is running — the Harness is up and answering; it is the URL the webview
holds that the server will not serve. Reloading re-asks with the same URL.

Two changes follow from that, and they cover the failure from both ends:

1. **The connect path now requires the announced URL to serve the application.**
   `waitForHttpReady` accepts a `303`/`302`/`307`, or a `200` whose document contains the
   Web UI's mount point, and reports anything else as a failed connect naming what
   answered. A refusal is *settled* rather than retried — `400` and `401` do not improve
   with age — while a connection error is retried until the deadline, which is the
   genuinely transient case. A tab can therefore no longer be called running on a URL that
   serves nothing: the operator gets a failure panel with the address and the answer in it.
2. **A guest that fails to load is repaired where it is visible.** `did-fail-load`
   (filtered against `ERR_ABORTED` and subresource failures) and `render-process-gone`
   reload on a short schedule, and when the schedule runs out the element is dropped so
   the next state push rebuilds it — a fresh navigation, which is the one thing left to
   try, and what pressing the tab's own `⟲` does without replacing a Harness that is
   already up.

The marker the check looks for is a string in the frontend's own document, so
`tools/smoke.mjs` asserts it against the installed `dsh-web-frontend`: a future release
that renames the mount point fails a suite here rather than producing blank windows.

What is *not* claimed: the exact route by which a URL lost its token was never
reproduced, so the cure is not "the token can no longer be lost" — it is that a URL that
cannot serve the app can no longer be presented as a running tab, and a guest that fails
to paint is no longer something the operator has to notice for themselves.

### The cookie jar outgrew the header limit, and the guest went blank again

**The second failure with this symptom is not the token at all, and the application had
been making it worse by using itself.** It arrived as the same report — every tab says
`running`, the content area is a rectangle — but the server was not refusing the URL: it
was refusing the *request*, before any handler ran.

The chain is in the name of `dsh web`'s authentication cookie.
`@deepseek-ai/dsh-client-connection` names it `dsh-auth-` plus a digest of the request's
**authority**, so it is `127.0.0.1:<port>` — one cookie per Harness *port*. Cookies have
no port dimension: a browser sends every cookie it holds for `127.0.0.1` to every port on
it. `dsh-tabs` started a fresh Harness on a fresh port for the local tab and for every
remote connect, and every guest shared the window's one persistent session, so each
connection left one more cookie in a jar in which all of them were sent on every
request. Measured on this machine on 2026-11-21: **70 cookies, 15,750 bytes of
name+value** for `127.0.0.1`, accumulated in about four weeks of ordinary use (the
cookies' own 30-day expiry dates date the oldest to 2026-10-24). Every one of the 70 had
its `last_access` written at the same instant, 07:58:56 — that is one page load sending
all of them.

With Chromium's own request headers on top, the Cookie header block crossed Node's 16 KiB
`maxHeaderSize`, and Node answers an over-long header block with `431` and an empty body
**before the request reaches the Harness**. That is why nothing was logged on either
side, and why the tab stayed `running`: the connect path's own check is a Node `fetch`,
which holds no cookies — it got its `303` and declared the tab up, and then the
`<webview>` asked again, with the jar. Reproduced end to end against the installed build
and a copy of the operator's own profile: with the 70-cookie jar, the guest's document
was `<html><head></head><body></body></html>` and a `fetch` from inside the guest to the
Harness origin answered `431` with 0 bytes; with the same profile trimmed to five
cookies, the same build painted the whole Web UI. Both halves are worth knowing because
either alone sends you looking at the Harness or at the token.

**The fix is a session per tab, in memory, emptied before each connect.** `src/main.js`
names the partition (`dsh-tabs-guest-<tab id>`), `src/renderer/app.js` creates the guest in
it, and `activate` calls `clearStorageData({ storages: ['cookies'] })` on it before the
Harness is started. That is what a guest's cookies actually are: they are minted by the
Harness for the authority of *that process*, so a cookie from a previous connection can
never authenticate anything, and the partition is emptied rather than pruned. In memory,
because the alternative — a persistent partition per tab — would only move the same leak
into a smaller jar: one cookie per restart, kept for 30 days.

**It is deliberately not "delete stale cookies from the default session".** Every running
tab's cookie lives in the same jar there, so a cleanup that made room for a new connection
would sign the other tabs out — the failure would move from "blank page" to "some tabs
suddenly need their URLs reopened". A session per tab makes the cleanup local to the tab
that is connecting. The window session's own jar is still cleaned at boot
(`clearLegacyGuestCookies`), because that is where earlier builds accumulated the 16 KB;
nothing reads it any more, but a pre-fix build is one launch away and the profile should
not keep the debris.

Verified on the same machine and profile: after the fix, the guest's own session held
**one** cookie (225 bytes) instead of 70, its document was the whole Web UI, and a
`fetch` from inside it answered `200` with the mount point. `tools/main.mjs` pins the
ordering that is load-bearing — the session is emptied *before* the connect starts, with
one ordered event log rather than two counts — and the in-memory part of the partition
name; `tools/renderer.mjs` pins that the element is created in that session. Removing the
clear or the attribute makes those checks fail rather than pass quietly.

For a build that predates this section the immediate cure is the same one the Android
client documents: with the application closed, delete the `dsh-auth-` cookies from
`%APPDATA%\dsh-tabs\Network\Cookies` — they are worth nothing, and there are about 70 of
them.

### A restart waits for the process, and the wait is measured

`restartTab` stops the tab, waits for the connection to report its process gone, and
only then connects again. Starting the replacement first makes "restart" look like it
did nothing: the operator's next turn is served by the process they asked to replace,
and a tab that says "running" either way is the only evidence.

Two numbers decide the shape of that wait, and both were measured on this machine
against a real Harness (the throwaway probe `still-running-probe.cjs`, kept in the
container's ignored `scratch/` beside this repository — the same place the end-to-end
driver below lives):

| | |
| --- | --- |
| `stillRunning()` immediately after `stop()` | **true** — the tree kill is synchronous, but Node has not delivered the child's `exit` yet |
| gone after | **717 ms** and **771 ms** over two runs (one poll interval each) |
| the port, once gone | **0 listeners**, so the replacement is not racing the old one for anything |

So the wait is check → one event-loop turn → check again, not check → sleep → check:
a process that is already dead costs one turn rather than one interval, and a process
that is genuinely taking its time is still caught. The ceiling is **5 s**, and reaching
it fails *open* — the replacement starts anyway and the tab's transcript says
`still alive after 5s; started anyway`, because a restart that refuses to happen is
worse than a restart on top of a stale backend, and the operator has to be able to
tell the two apart.

The line is written **after** the connect, not before it, and that is not a style
choice: `activate` clears a tab's transcript when it starts, so a note written before
the wait is erased by the very connect it was describing. Measured — the line was in
the buffer while the old process was being waited for and gone by the time the tab was
up, which is when somebody reads it.

Verified end to end in a real window rather than only in the offline suite — the
driver is `e2e-restart.ps1` in the same ignored `scratch/`, and it presses the actual
`⟲` button through Electron's debugger protocol against a copy of the application
whose connect layer writes a marker file:
`local-1` on port 60411 → one `stop` of `local-1` → `local-2` on port 63191, with the
guest repointed at the new port; and a second launch of the same build exited with
`dsh-tabs is already running` while the call log stayed at two connections.

### How the Windows local tab is started, and why it is not symmetric

The local tab used to be wrapped in the same PowerShell program as a Windows
remote, so that it would inherit the same `stdin`-EOF teardown. **That was wrong,
and it broke the local tab entirely** — the symptom was `the Harness never
announced a URL within 45s`. Measured against the same `dsh`:

| launch | result |
| --- | --- |
| `cmd /c "dsh web --no-open --port 0"` | readiness line in **1.5 s** (re-measured 2026-10: 1.4 / 1.4 / 1.5 / 1.7 s over four runs) |
| `powershell -Command "dsh web …"` | exit 1 |
| the `Start-Process -NoNewWindow` wrapper | **no output at all for 30 s** |

The repeat was not idle: a first attempt at re-measuring this read **23.7 s**, which
against a 45 s budget would have made the timeout a live risk. It was a measurement
artefact — `Start-Process -RedirectStandardOutput` plus a polling loop — and the
same four runs under `tools/readiness.cjs`, which spawns what the application
actually spawns, came back at the original figure. The number above is the one to
trust because the probe and the application share a launch path; a hand-rolled
`cmd /c` in a terminal shares neither the stdio shape nor the process tree.

`Start-Process -NoNewWindow` does not give the server a usable stdout when
PowerShell was itself spawned with pipes, which is how this application spawns it.
So Windows uses `cmd /c`, which means **the Windows local tab has no `stdin`
contract** — POSIX still does — and what reaps it is the tree kill instead:

```js
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
```

Two details there are load-bearing and were each paid for by a leak:

- **`/T`** — an npm global install puts a `.cmd` shim between the shell and the
  Harness, so the tree is `cmd.exe → dsh.cmd → node` and killing one leaves two.
- **`spawnSync`, not `spawn`** — an asynchronous `taskkill` is a child of the
  application, and this runs during `before-quit`: the application exits and takes
  it along before it has done anything. Blocking the quit for the tens of
  milliseconds it takes is the entire point.

A leaked Harness is a stray process holding a loopback port, not a corrupted
state: the next launch starts a fresh one on a fresh port.

### A third detail, found by accident: the kill has a window

**`stopLocal` closes stdin before it runs the tree kill, and that ordering opens a
window in which the tree walk finds nothing.** `taskkill /T` walks children of the
pid it is given; if the shell has already exited — which is exactly what closing
stdin is asking it to do — there is no child list left to walk, and the Harness
underneath it survives holding its port.

This was found from the outside: a probing run of `tools/readiness.cjs` left a
Harness **listening on `127.0.0.1:55747`** minutes after the run that created it had
reported success. The other runs in that batch were reaped normally, so the window
is narrow rather than wide, and the probe has since been reordered to kill the
tree *before* closing stdin — after which five consecutive runs reaped cleanly,
with the probe checking for new listeners after every one.

No run in those five was reaped by EOF: every one reported `taskkill /T /F`, which
is independent confirmation that the Windows local tab has no `stdin` contract to
fall back on.

The application now follows that order on Windows: `stopLocal` runs the tree kill
before it closes stdin. It kept the other order for a while because that order was
the only measurement of whether the shell's own `stdin` contract did anything — but
the window it allowed was a real leak, and a failed local connect is exactly when the
shell is on its way out. POSIX keeps stdin first, where the contract is the one that
works. The remaining hole is a shell that had already exited when `stopLocal` was
called: its pid can no longer reach the tree, and a supervisor or a Windows job
object is the fix for that, not a different order.

## Android: a sibling client, not a port of this one

**The Android client exists and is in use.** It lives in a sibling repository,
`../dsh-tabs-android`, and it was built from the two studies below after they decided
what it should be. The studies are kept here because their conclusion is not history:
it is a decision about what may be shared between the two clients, and that decision
constrains what either repository is allowed to grow into.

The studies are a pair, and they were researched separately:

| Study | The question it answers |
| --- | --- |
| [android-ssh-feasibility.md](docs/android-ssh-feasibility.md) | Embed Node, port to Kotlin, or vendor an `ssh` binary — and which JVM SSH library |
| [android-webview-proxy-feasibility.md](docs/android-webview-proxy-feasibility.md) | What the `WebView` does with the resulting `http://127.0.0.1:<port>` URL |

### The decision worth recording: the Node code is not shared

The obvious plan — embed a Node runtime in the APK and reuse `src/remote.js` —
**cannot work, and it fails totally rather than partially**: `nodejs-mobile`, the
only real candidate, does not implement `child_process` at all, and
`src/connect.js` is *defined* by it — spawn `ssh`, parse the readiness line, spawn
a second `ssh -N -L` for the tunnel. The same runtime's last release was
2024-10-07 on Node 18, which reached end-of-life on 2025-04-30.

So the Android client is a **native Kotlin client with an in-process SSH
session** — `com.github.mwiede:jsch` plus BouncyCastle — and it shares **no
source** with this application. What it shares is the **protocol**: the readiness
line, the remote program, the platform split, and the teardown-by-EOF contract.

That protocol has two artefacts, and they play different roles:

| Artefact | Role |
| --- | --- |
| [contract.json](docs/contract.json) | The protocol, stated in one place a non-JavaScript client can read — the readiness pattern, the budgets, the ssh options, and the exact bytes of every remote program. Generated by `node tools/contract.cjs` from `src/remote.js`, so it cannot drift from the code. |
| `src/remote.js` | This repository's **copy** of the builders. |

> **`src/remote.js` is the copy, not the original.** The original is the
> `dsh-remote-devices` Desktop plugin, and `test:smoke` asserts the thirteen shared
> builders here are byte-identical to it. A port that copies `src/remote.js`
> therefore copies a copy — and when the plugin moves, the copy follows it and the
> suite re-pins both, which is the only thing keeping them honest. The contract is
> the stable artefact to port *from*; neither JavaScript file is.

> **The thirteen are not the whole of what is shared, and the gap was silent.**
> `platform.*` — the POSIX name match and the meaning of ssh's exit code 255 — had no
> function to compare, because the plugin inlined it inside `detectPlatform`, whose
> body is `ctx.subprocess` calls this application does not have. A change to that
> regex regenerated nothing and failed nothing: the thirteen do not reach it, and the
> contract is generated from *this* copy, so a regeneration would have re-pinned the
> drift as if it were the protocol. **The plugin has since given the rule a name**,
> `classifyRemotePlatform(stdout)`, and `test:smoke` now compares the rule itself
> between the two files. It still prints a SKIP, rather than passing quietly, if the
> plugin on the machine inlines it again — losing the comparison is losing the only
> thing that would notice.

### The three rules a port gets wrong by default

The contract carries them, and they are worth reading before writing Kotlin rather
than after, because each is a case where the *obvious* implementation is the
insecure one:

| Rule | Where it lives | The trap |
| --- | --- | --- |
| A **changed** host key is refused, not accepted | `hostKeys` | JSch's `StrictHostKeyChecking=no` also accepts a changed key — the `i == CHANGED` branch only throws for `ask`/`yes`. Copying the switch name from `sshOptions` downgrades every connection after the first. |
| A launch directory can contain shell metacharacters and must be quoted **or refused** | `remoteProgram.directoryRule`, `directorySafety` | Only the Windows local branch is unsafe, and it is unsafe because `cmd /c` takes one command string. POSIX is fine unquoted-looking; a port that "simplifies" the quoting breaks `~/...` paths. |
| Teardown is **closing stdin**, not killing the process | `teardown` | Killing the client leaves the far side's server running and holding its port — measured, and the reason the remote program blocks on `cat > /dev/null`. |

The contract is also the reason these can be checked at all: a Kotlin client can
read `docs/contract.json` in a test and compare its own builders against the
reference bytes, which is the same property `test:smoke` enforces between this
repository's copy and the plugin.

Both artefacts answer one question — *what must a second client produce?* — and
`tools/readiness.cjs` is how the part of that question living outside this
repository stays honest:

```
node tools/readiness.cjs        # start a real local dsh web, time it, stop it
```

Run five times on this machine it produced **1.5 / 1.6 / 1.6 / 1.6 / 1.7 s** against
a 45 s budget, every run with the readiness line in the shape `READY_LINE` parses
and no run leaking a process. That is `npm test`'s one deliberate blind spot: the
suites are offline, and a `dsh` that changed its output format would break the
local tab, every remote tab, the Desktop plugin and the Android client at once
without any offline check noticing.

> **The library caveat that will bite first.** JSch's
> `StrictHostKeyChecking=no` accepts a **changed** host key silently, so it is
> weaker than the `accept-new` this application passes to `ssh`
> (`src/remote.js:sshOptions`, and `sshOptions` in the contract). Reproducing this
> client's actual behaviour needs a custom `HostKeyRepository` — roughly 40 lines
> — and no default JSch configuration provides it.

### What the studies do not claim, and what the client has since settled

Neither study was tested on a device or an emulator: every library claim in them comes
from published source, documentation, or artifact inspection, and both carry an
explicit list of what could not be verified. The items that decided the port were on
that list — the BouncyCastle provider collision on Android, the `minSdk` floor for
Ed25519, and whether a `specialUse` foreground service survives Play review — and the
first was expected to be settled by a spike before any application code.

**It was, and worse than the study feared.** JSch ships its Ed25519 implementation
under `META-INF/versions/15/` in a multi-release JAR, and Android's runtime does not
implement those: it links the base class, whose constructor throws
`UnsupportedOperationException("SignatureEd25519 requires Java15+")`. BouncyCastle is
therefore the only route JSch has, and it has to be *registered* at start-up or the
handshake fails with the library sitting unused on the classpath. That, and the rest
of what the client measured on real hardware, is in `../dsh-tabs-android`'s README —
which is the record now, not these studies.

The studies also rule out more than they choose: vendoring an `ssh` binary is legal
but needs a Node fork anyway, Termux is excluded by requiring the user to install
Termux, and no pure-JS SSH client avoids the Node built-ins that a WebView-resident
runtime cannot provide.

### The Windows remote: what the watchdog does not cover

The Windows branch reports a child that dies before announcing a URL — but **only
after the child has been launched.** A failure before that line, such as
`Set-Location` refusing a directory that does not exist, exits the program with the
watchdog never reached. Measured against `box-b`: the far side printed

```
Set-Location : Cannot find path 'C:\definitely-not-a-directory-dsh-tabs' because it does not exist.
```

and exited in **2.9 s**, while the client waited out its full **45-second** readiness
timeout.

**What that cost has since been paid off, without touching the watchdog.** The remote
had already said what was wrong; the client was throwing it away. `awaitReady` now
keeps the stderr it was only transcribing and quotes it in the failure, so the same
connect reports within 2.9 seconds:

```
the remote command exited with code 1 before announcing a URL —
it said: Set-Location : Cannot find path 'C:\…' because it does not exist.
```

Getting that sentence out is its own small problem, because PowerShell serialises its
error stream as **CLIXML** when stderr is redirected: the far side's 1131 bytes were
one `<Objs …>` document in which the useful line sat inside an `<S S="Error">` record
with its newlines escaped. `connect.js` decodes it and keeps the **first** error record
— the sentence that names the fault; the records after it are the source excerpt and
`CategoryInfo`, which are for whoever edits the script rather than whoever is trying to
connect.

What remains, and why it is not fixed: the watchdog would have to run *concurrently*
with blocking on stdin rather than before it, because those are the two things the
program does and blocking is its whole teardown contract. That is a change in shape to
a program now verified end to end against a real Windows host, and the operator no
longer has to guess — they get the reason either way. The watchdog's own message also
prints an empty exit code, because `Start-Process -PassThru` leaves `$proc.ExitCode`
unset without `-Wait`, and `WaitForExit()` and `Refresh()` do not fill it in either
(PowerShell 5.1).

## Test

```
npm test                              # every offline suite
npm run test:live                     # against a real device, no window
npm run test:live -- <device-id>      # pick one from the book
npm run test:persistent -- <device-id>  # a real host started, adopted, and stopped
npm run contract -- --check           # fail if docs/contract.json is stale
npm run readiness                     # start a real local dsh web, time it, stop it
```

**`test:persistent` is the one check the offline suites cannot make**, and the one
the mode is named for: it starts a real Harness on a real machine through
`src/connect.js`, lets go of the tunnel, connects again and asserts that the same
pid, port and token were adopted, then stops it. It uses a scratch DSH home on the
far side (`/tmp/dsh-tabs-live`; a Windows device needs `--home`), so the device's
own Sessions are not touched. Measured against a real Linux host on 2026-11-26:
`HOST started pid=858839` → `HOST adopted pid=858839` on the same local port →
`HOST stopped pid=858839`.

`npm test` runs five suites, each aimed at a layer that can be exercised without a
window:

| Suite | What it drives | Why it exists |
| --- | --- | --- |
| `test:smoke` | the source, the builders' output, and this document | drift, platform rules, byte-parity with the plugin, the protocol contract, and the runbook's own claims |
| `test:connect` | `src/connect.js` | port allocation, the readiness reader, tunnel probing |
| `test:terminal` | `src/terminal.js` against a fake pty | the ssh argv, the local presets' resolution, the buffer before attach, clamped input and size, and the Windows command's encoding |
| `test:main` | `src/main.js` against a stubbed Electron | the tab lifecycle, the local tabs' folder and reconnect rules, and **the `Alt+digit` routing** |
| `test:renderer` | `src/renderer/app.js` in jsdom | the tab bar, guest reuse, panels, terminal views, the local preset buttons, and the IPC calls it makes |

**`test:terminal` is about the parts a real device cannot be asked about offline.**
The pty is not the risk — `node-pty` has its own suite — and neither is xterm. What is
ours is the argv that reaches ssh, the program and directory a local preset resolves
to, the environment the child inherits, and the window between "the pty exists" and
"the renderer has a screen": a fake pty makes all of them observable, including the
buffer releasing in order and the caps on what a renderer can ask a pty to swallow. The
real pty is exercised by running the application; the `stty size` measurement in
[Terminals](#terminals) is what that check looks like.

**`test:main` drives a connect that has not finished, which is the state the suite
could not describe before.** The stub used to answer before the code under test
looked at anything, so every window in which a tab is `starting` and its processes
exist but the tab does not own them yet collapsed to nothing — and those windows are
where the leaks were. Three checks now fire the three triggers (`×`, removal,
`before-quit`) into a connect that is provably in flight, and the ordering is the
narrow part: `h.state()` and `stopTab` are synchronous, so a check that `await`s
anything before acting lets the connect resolve and then passes against the case that
was never in doubt. The first version of these checks did exactly that and asserted
nothing; the comments say so where the next person will look.

**`test:main` wires a guest through `did-attach-webview`, not just
`web-contents-created`.** The headline feature is `Alt+digit` with the focus inside a
remote interface, and the harness emitted only the first hook — so every behavioural
check ran against the window's own contents, which is the case that was never the
problem. A regression in the guest path would have failed nothing.

**Both halves of the boot chain's failure path are asserted**, which is why the
rejection is injected rather than caused by breaking something inside: what has to
hold is that a throw from *anywhere* above the `await` is survivable, and that the
recovery is visible. The injection is delicate in one place worth knowing about — the
harness cannot answer `whenReady()` with `Promise.reject(...)`, because `main.js`
attaches its `.catch` a microtask later and an immediately-rejected promise is
already unhandled by then, which terminates the process under Node's default policy.
It is settled on the next microtask instead, which is the order the real
`whenReady` has.

`test:smoke` also reads **this document**. Four of its checks exist because each
names a defect that no amount of source inspection would have caught: the
`electron.exe --version` recipe in *Running it* has to stay paired with the
`ELECTRON_RUN_AS_NODE` warning beside it, every `DSH_*` variable named here has to
be one a source file actually reads — the table at the end of this section once
named a variable by a spelling no file contained — no heading may be left standing
over nothing at all, and **every local link has to resolve**, which is the only
thing watching the paths to the studies above: no source file names them, so a
moved or renamed one is a dead end nothing else would notice.

Four more read **every file in the repository**, this document included, and they are
about what it is allowed to carry once it is somebody else's checkout: no
drive-absolute path that only exists on the machine this was built on, no user
profile, no private or carrier-grade address, and `.shots/` has to stay ignored —
the screenshots are evidence and they show a real device book. The fourth exists
because the first two fail silently when their patterns stop matching, which is
exactly what a clean repository looks like: it assembles a path belonging to nobody
and asserts that the guards would fire on it.

They are written as patterns rather than as a list of names to avoid, because **a
check that spells out what it forbids publishes it**. Every machine-local path that
had reached this document is now written as a place rather than a path:
`<root>\dsh-electron-test`, or an elided `C:\…`.

Two tools are deliberately outside `npm test`, because the suites are offline and
these are not:

| Tool | What it does |
| --- | --- |
| `tools/contract.cjs` | Regenerates `docs/contract.json` from `src/remote.js`. `test:smoke` fails if the file is stale, so the regeneration is a deliberate act with a reviewable diff. |
| `tools/readiness.cjs` | Starts a real local `dsh web`, checks the readiness line still arrives in the shape `READY_LINE` parses, times it against the 45 s budget, and reaps it. This is the blind spot the offline suites cannot cover. |

Both are CommonJS (`.cjs`) rather than ESM (`.mjs`) like the suites: they `require`
`src/remote.js`, which is CommonJS, and `.mjs` cannot `require`.

jsdom is not Chromium, so `test:renderer` does not prove the window looks right.
What it proves is the reconciliation logic — one guest per (tab, url), one xterm per
terminal tab, correct hiding, correct panels and terminal banners, correct calls —
which is where the bugs were: it caught a popover marker that was true for every device,
and `test:connect` caught a readiness line that resolved with a truncated URL when the
pipe split it.

`test:live` drives `src/connect.js` against a real device end to end: platform
detection, the readiness line, the tunnel binding, the token → cookie exchange,
the Harness document, the unauthenticated fence, the unary RPC carrier, the
teardown leaving no orphan on the far side, and a throw after the readiness line
leaving nothing behind either. It reads the device book and never writes to it.

`test:main` is why the shortcut lives in the main process rather than the page:
key events do not cross into a `<webview>` guest, so a renderer-side listener
would only ever see focus in the app's own chrome. The suite presses keys through
`before-input-event` and checks which tab wins.

Two environment variables make the suites work from a directory that is not
inside `$DSH_HOME`, which is where this application has to live:

| Variable | Why |
| --- | --- |
| `DSH_REMOTE_DEVICES_PLUGIN` | The path to the plugin's `index.js`, for the parity check. Without it a few plausible locations are tried, and if none matches the check reports **SKIP** rather than passing quietly — losing it means losing the only thing that notices the copy drifting. |
| `DSH_TABS_TEST_HOME` | Where `test:main` puts its scratch device book. The suite creates a directory, and some environments refuse that outside their own workspace. Unset, it tries `<repo>\.tmp-main-test` and then the system temp directory, and prints which one it used. The value is **validated** before anything is removed: a path that is, contains, or would delete `$HOME`, `$DSH_HOME`, a system directory, or this repository is refused with an error instead of being deleted. |

> **Never run these files directly against a real `$DSH_HOME`.** `test:main`
> overwrites the device book it is pointed at — that is how it arranges each
> test's world — so `node tools/main.mjs` from a shell that already exports
> `DSH_HOME` to the real home puts test fixtures in place of the operator's
> devices. That happened while this suite was being written, and it emptied a book
> holding two real devices; they survived only because the plugin's
> `remote-devices.json` still had them and this application seeds from it.
>
> Both suites now defend themselves. `test:main` ignores a `DSH_HOME` that is
> `$DSH_HOME` or the home directory itself and falls back to
> `DSH_TABS_TEST_HOME`, saying so; it redirects rather than refusing, because
> refusing would break `npm test` in exactly those shells. `test:smoke` moves
> itself to a scratch directory for the same reason, since it only needs a book to
> write and throw away.
