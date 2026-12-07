# P2P 直连可行性：能否"先用 Tailscale/局域网，再切 P2P，关掉 Tailscale 后继续用"

**问题：** dsh-tabs 能不能用 P2P 连接？设想是：先用局域网或 Tailscale 建立连接，再尝试打洞直连，之后关掉 Tailscale、离开局域网，用另一个 WiFi 或移动数据继续连接。

**研究日期：** 2026-11-29

**结论：**

1. **dsh-tabs 现在没有、也完全不依赖 P2P。** 它的网络模型是"用系统 `ssh` 连到设备簿里的某个地址，在远端跑 `dsh web`，再用 `ssh -L` 把端口转发回 127.0.0.1"；设备簿里的 LAN/Tailscale/其它地址只是连接开始前的一次路径探测。没有 STUN、没有打洞、没有中继，也没有在远端安装守护进程的机制。
2. **"关掉 Tailscale 后继续"要拆成两件事。**
   - **不换网络**：一条已经打通的直连 UDP 路径，在映射被保活、Tailscale 被关闭后仍然可以继续用。但 dsh-tabs 目前没有这种传输，要用就得自己造一个。
   - **换网络**（WiFi 切到流量、或换到另一个 WiFi）：旧路径一定断——TCP/SSH 不能跨 IP 漫游，打洞出来的 UDP 路径在客户端地址变化后通常也断。要重新建立路径，必须有下面两者之一：**家里端点能被直接寻址**（公网 IPv4 端口转发、IPv6 入站、UPnP/NAT-PMP/PCP），或**一个双方都能到达的协调/中继服务**。Tailscale 的协调服务器与 DERP 中继正是后者的实现；把它关掉，这个能力就一起没了。
3. **所以"纯 P2P + 关掉 Tailscale + 换网络 + 无缝继续"是不成立的**，除非家里做端口转发/IPv6，或者保留某种自建协调服务（Headscale+DERP、TURN、自建 rendezvous）。把 P2P 当成"不再需要任何第三方"的方案，通常会在换网络那一刻失败。
4. **但"换网络后自动回到原来的 Session"这个用户体验，dsh-tabs 已经有基础。** Persistent 模式让远端 Harness 脱离连接存活、重连时 adopt 同一个进程、固定本地端口/固定 origin 让 cookie 和"上次的 Session"对上；隧道断开后还会退避重连。真正缺的是"新网络下重新找到一条路"，以及两个可以单独修的小缺陷（第 4 节）。
5. **推荐顺序：** 先评估"保持或自建 overlay"和"家里直接可达"这两条几乎不用改客户端代码的路；把"给 dsh-tabs 内建 P2P 传输"当作一个独立的、明显更大的项目（需要远端 agent 的分发/更新/信任链），只有在明确不能接受任何协调服务时才值得做。

---

## 1. 现状：连接、地址、持久与重连的确切事实

以下均为当前工作树的代码事实，路径相对仓库根。

### 1.1 连接模型是"ssh 到地址 + 回环转发"

- 远端标签页的激活链路：`src/main.js:1331`（`activate`）→ `src/connect.js:720`（`connectRemoteBody`）→ 两次 ssh：
  - **server**：`uname -s` 探测平台（`src/connect.js:663-705`），然后跑一段远端程序启动 `dsh web --no-open --port 0`（POSIX 是 `bash -lic` 内联脚本，见 `src/remote.js:146-151`、`389-391`；Windows 是 `powershell -EncodedCommand`，见 `src/remote.js:362-364`）；
  - **tunnel**：`ssh -N -L <localPort>:127.0.0.1:<remotePort> <user>@<host>`（`src/connect.js:850-853`）。
- 所有 ssh 都经过同一个 `spawnSsh`（`src/connect.js:111-116`），选项块在 `src/remote.js:422-429`（密钥）与 `459-469`（密码）。**始终没有** `ServerAliveInterval`/`ServerAliveCountMax`，也没有 `HostKeyAlias`/`UserKnownHostsFile`。
- 就绪 URL 从远端 stdout 的 `dsh web: http://…` 行解析（`src/remote.js:21`、`63-67`、`510-513`），隧道起来后在本地做 HTTP 检查（`src/connect.js:226-289`、`880-888`）。
- 传输层假设"`host:port` 是 TCP 可达的"：地址探测是裸 TCP connect（`src/addresses.js:116-151`），隧道是 `ssh -L`，就绪检查走 `127.0.0.1`。这是未来任何 P2P 传输真正要替换的一层。

### 1.2 多地址只是连接前的一次选择

- 设备记录可带 `addresses: [{host,label}]` 与 `addressChoice`（`src/devices.js:41-59`、`305-317`）；`addresses.resolve` 在每次 `connectRemote` 最前面跑一次（`src/connect.js:729`、`1354-1356`）。
- 自动模式并**发**探测所有候选（各 1.5 s 超时），按"私有 IPv4/IPv6 ULA 优先，Tailscale 的 `100.64/10` 作为回退"排序取第一个通的；全都不同就仍用主地址让 ssh 报错（`src/addresses.js:183-218`）。手动选择不探测。
- 因为重连走的是完整的 `activate`，**每次重连都会重新做地址选择**，所以"LAN 地址失效、Tailscale 地址可用"这种换路是已经支持的。反过来，如果手动钉死了一个死地址，自动回退不会发生。

### 1.3 Persistent 模式给了会话连续性的基础

- 打开 Persistent 的设备，远端 Harness 不再是 ssh 会话的子进程：POSIX 用 `nohup … &`，Windows 用 WMI 创建脱离进程（`src/remote.js:758`、`850-920`）；记录写在 `$DSH_HOME/dsh-tabs/host.json`（pid/port/token，`src/remote.js:637-649`），连接时按"pid 活着 + 命令行仍是 `dsh … web` + 端口可连"三条 adopt（README「Persistent hosts」）。
- 隧道断开时标签页进入 `detached`，保留 URL 与页面，按 1 s→2 s→4 s…上限 30 s 退避重连（`src/main.js:1555-1567`、`595-608`、`1083-1086`）；重连成功会重新 adopt 同一 host，固定本地端口与固定 origin 让页面 cookie 和"上次的 Session"继续可用（`src/main.js:1460-1469`，README「The page, and why the port is fixed」）。
- **没有看门狗**：远端 host 不会被自动清理，也没有 TTL；只有显式 Stop host、进程死亡或重启会结束它（README「What it deliberately does not do」）。

### 1.4 两个影响"换网络继续"的实际缺陷

1. **一次失败的重连就停止自动重试。** `scheduleReconnect` 只在 `onTunnelExit` 里被调用（`src/main.js:1565`，唯一调用点）；重连本身失败时走 `result.error` 分支，标签页置为 `failed` 并直接 `return`（`src/main.js:1504-1528`），不会安排下一次。也就是说：网络切换后，若第一次退避重连时新路径还没就绪（DNS、路由、overlay 都常见），标签页会停在 `failed`，需要人手点 Try again。
2. **没有 SSH keepalive。** 路径被静默黑洞（不是物理断网、没有 RST）时，要等 OS 的 TCP 超时才会发现，这段时间标签页可能仍显示 running。网络切换场景下这会放大"看起来在、实际已死"的窗口。

另外两个体验问题不属于传输层，但一起决定换网体验：

- 重连会把标签页置回 `starting`，渲染层只保留 `running`/`detached` 的 guest（`src/renderer/app.js:529-562`），所以页面会重建、DOM 状态（滚动位置、输入到一半的内容）丢失；Session 本身靠 cookie 恢复。
- host key 用 `StrictHostKeyChecking=accept-new` 写进当前用户的 `known_hosts`，按目标字符串区分；同一台机器的第二个地址会生成第二个 TOFU 条目。README 里"host key pin 按设备"的说法与实现不一致（没有 `HostKeyAlias`/独立 known_hosts）。

### 1.5 远端需要什么、以及"装东西"的成本

- 远端只需要两样：一个 sshd，和一个在 PATH 上的 `dsh`。dsh-tabs 不往远端装任何组件（`README.md`「What the remote needs」）；持久宿主也只写 `$DSH_HOME/dsh-tabs/` 下的记录/日志。
- 打包现状：单个未签名的 NSIS 安装器、asar、唯一原生依赖是 `node-pty`（`package.json`）。任何需要"远端 agent"的方案都要额外解决**分发、更新、权限与信任**，这是 P2P 方案里最容易被低估的一块成本。

---

## 2. 把设想拆成四个独立问题

| # | 问题 | 现有能力 | 卡点 |
| --- | --- | --- | --- |
| A | 引导（先建立一条能用的连接） | 有：LAN/Tailscale SSH | 无 |
| B | 打洞得到直连路径 | **无** | 需要 STUN/协调 + 双方 NAT 允许；对端网络不一定配合 |
| C | 关掉协调后继续 | 有路径时成立 | 换网络后要重新打洞/重新寻址，又回到"需要可达端点或协调" |
| D | 会话连续（回到原来的 Session） | **有基础**：persistent + adopt + 固定 origin | 重连失败即停、无 keepalive、页面重建 |

关键点：**D 不需要传输层保活 SSH。** dsh-tabs 的持久宿主本来就是"连接可以断，Session 不断"；只要新网络下能重新建立一条到同一台机器的 SSH，页面靠固定 origin 的 cookie 会回到同一个 Session。所以真正要解决的是 B/C 的"找路"，而不是"让一条 TCP 活过 IP 变化"——后者用 OpenSSH 做不到，也不必要。

顺便：**Tailscale 本身就是 P2P**。它的数据面 direct 模式是 WireGuard over UDP 的端到端直连，DERP 只是打洞失败时的中继兼协调通道。关掉 Tailscale，等于同时关掉"直连路径"和"重新找到对方的能力"。

---

## 3. 实测与调研要点

### 3.1 本机与两类对端的实测（2026-11-29）

- 本机到某台移动网络上的平板：Tailscale 状态为 **direct**（对端公网端点直连）。说明本机这侧的网络具备被 P2P 打洞的条件。
- 本机到另一台外网 Linux 主机：Tailscale 状态为 **DERP 中继**，`tailscale ping` 明确报 "direct connection not established"。
- 另写了一个最小 STUN + 双向同时打洞脚本做独立验证：两端用同一个 UDP socket 向多个公共 STUN 目标查询，均得到**每个目标一致的映射**（endpoint-independent mapping 的特征）；随后双方在同一 socket 上互相向对方公网映射连续发送 40 s（各 600–800 包），**两个方向都是 0 包到达**。同一脚本的 loopback 正控制双向收到 60 万+ 包，说明逻辑本身没问题。
- 结论：**这条链路不可直连**，与 Tailscale 对同一对端只能 DERP 的判断一致。能不能 P2P 取决于对端网络（对称 NAT、UDP 过滤、双 NAT/CGNAT 都会让打洞失败），不是客户端单方面努力能解决的。

**没有测到的：** 真实的"WiFi → 移动数据"切换。本机是只有一条公网出口的桌面机，唯一可脚本控制的外部主机又正好落在不可打洞的链路上；这一条必须用真实漫游设备再验。

### 3.2 协议层面的硬约束（决定方案边界）

- NAT 有两个独立属性：映射（EIM 还是按目的地址变端口，即 symmetric）与过滤（全锥/地址受限/端口受限）。打洞要求**双方映射都是 EIM**；而"客户端换网络后旧路径还能不能用"取决于**静止一侧** NAT 的过滤：端口受限是常见家用配置，它会丢掉来自新地址的包，于是必须重新打洞。
- TCP/SSH 没有连接迁移：本地 IP/路由/NAT 映射任何一项变化都会让连接死掉，SSH 也没有会话恢复。能"跨地址活下来"的传输只有 QUIC connection migration、WebRTC ICE restart、Mosh/WireGuard 式 roaming 等，它们各自都要求一个可达的协调通道或静态可达的服务器端点。
- 因此，"关掉 Tailscale 后换网络继续"的最小诚实架构只有两种：
  1. **静态可达端点**：家里公网 IPv4 端口转发 + DDNS，或 IPv6 入站放行；客户端从任何网络直接拨号，断线只是重连。
  2. **协调 + 中继**：自建 Headscale+DERP、NetBird、TURN，或一个自建 rendezvous；数据尽量直连，失败时走中继。
- 纯自研 UDP 隧道可行但工量不小：本地 TCP↔UDP 端口桥 + 远端 agent（转发到 127.0.0.1:22）+ 可靠流/重放 + 打洞 + 中继回退 + 密钥 pin + 远端组件分发/更新。它**不能消除**第 2 条里的协调依赖，只是把协调服务换成自己维护。

---

## 4. 建议：先做低成本的两件事，再决定要不要自研 P2P

### 4.1 路线对比

| 路线 | 要做什么 | 关 Tailscale 后换网络能继续吗 | 客户端改动 | 主要代价/风险 |
| --- | --- | --- | --- | --- |
| **A. 保持/自建 overlay** | 继续用 Tailscale；或自建 Headscale+DERP/NetBird，客户端仍是现有 ssh | 能（overlay 自己会重新打洞/中继） | 无 | 仍依赖一台协调服务器；但可控、成熟 |
| **B. 家里端点直接可达** | 路由器端口转发 + DDNS，或 IPv6 入站；把公网地址加进设备簿 `addresses` | 能（直接拨号重连） | 无（用的就是多地址能力） | 安全加固（只密钥、非 22 端口、限源/防爆破）；家宽可能没有公网 IPv4（CGNAT） |
| **C. dsh-tabs 内建 P2P** | ProxyCommand + 常驻本地 UDP 隧道进程 + 远端 agent/bridge + STUN/打洞 + 中继回退 | 仅当同时满足 C 的静态端点或自建协调 | 大 | 远端 agent 分发/更新/信任、Windows 无原生 TUN、原生依赖打包、NAT 场景覆盖、测试与 contract/Android parity 联动；≥ 数十人日 |
| **D. WebRTC/QUIC 直嵌** | 在 Electron 里做 WebRTC data channel 或 QUIC 客户端 | 需要 signaling+TURN，本质同 C | 很大 | Node 侧 QUIC 生态不成熟；WebRTC 仍需协调与中继；收益不比 C 明显 |

**推荐顺序：** 先 B（如果家宽条件允许，这是零代码、最稳的"关掉 Tailscale"方案），否则 A 的自建版；C 只有在"明确不允许任何外部协调服务、且家里有静态可达端点"时才值得。

### 4.2 无论选哪条路，都值得先修的两个缺陷（小改动、独立价值）

1. **让失败的重连继续重试。** 在 persistent 标签页的 `activate` 失败分支里安排下一次退避重试（可以设上限并把次数显示给用户），而不是直接停在 `failed`。涉及 `src/main.js:1504-1528` 与 `595-608`。
2. **加 SSH keepalive。** 在 `src/remote.js` 的选项块加 `-o ServerAliveInterval=15 -o ServerAliveCountMax=3`，让黑洞路径更快暴露成"隧道结束"，从而进入重连。注意：`docs/contract.json` 由 `tools/contract.cjs` 从 `src/remote.js` 生成、`tools/smoke.mjs` 钉住选项块，Android 仓库的 `RemoteParityTest` 也读这份契约；改选项块要同步跑两边的测试。
3. （可选，体验向）persistent 标签页在 `starting` 期间保留 guest 而不是重建页面；以及给每个设备加 `HostKeyAlias`，让一台机器的多个地址共享一个 host key 身份。

这两项不会让 P2P 出现，但能让"Tailscale 在、网络切换"的场景从"可能停在 failed"变成"自动回来"。

### 4.3 今天就能零代码试的三种方式

1. **保持 Tailscale（或换自建 Headscale+DERP）。** overlay 已经负责打洞、中继和换网恢复；dsh-tabs 的 persistent + 重连负责回到同一个 Session。代价是需要一台协调服务器，但这是现状最稳的路。
2. **家里端点直接可达。** 在路由器上做端口转发 + DDNS（或放行 IPv6 入站），把公网地址作为设备簿里的一个 `addresses` 项。客户端从任何网络直拨，dsh-tabs 不用改。安全上建议：只用密钥、换非默认端口、能限源就限源。
3. **不改 dsh-tabs、但自己接一条传输。** 应用调用的是系统 `ssh`，没有传 `-F`、也没设 `ProxyCommand`/`HostKeyAlias`，所以会读当前用户的 `~/.ssh/config`。在 `ssh_config` 里给一个设备名配 `HostName` + `ProxyCommand`（例如接一个自建的 UDP/QUIC 隧道程序、或云厂商的 SSH 访问代理），然后把设备簿的 `host` 填成这个名字即可。注意两点：应用启动时若设备只有一个地址路径，`addresses.resolve` 会跳过 TCP 探测（`src/addresses.js:195-198`），所以用单地址写法可以绕开"探测不到"的问题；persistent 模式会开两条 ssh（server + tunnel），两条都会走同一个 ProxyCommand。

### 4.4 如果以后真的要做 C：最小架构草案

- **不改 ssh 协议**：`ssh -o ProxyCommand=<tunnel>` 或 ssh 连 `127.0.0.1:<bridge port>`；本地桥以 TCP 终结 SSH，把字节流封进自研 UDP/QUIC 通道。
- **远端**：agent 监听 UDP，校验 pin 住的静态公钥，只允许转发到固定的 127.0.0.1:22；引导阶段由现有 SSH 会话来安装/启动 agent 并交换密钥（可以复用 persistent 程序的执行模型）。
- **寻址**：STUN 得到双方公网映射；两端同时打洞；失败回落到自建中继（或直接把 TURN 的思路借来）。
- **换网**：桥进程不退出，重握手并按序列号重放未确认数据；SSH 的连接终结在本地，因此不会因为远端地址变化而断开。
- **需要的测试**：地址探测不再等价于 TCP 可达（`src/addresses.js` 语义要扩）、ssh 选项块/契约、远端 agent 的生命周期与清理，以及"打洞失败/中继回退"的确定性用例。

---

## 5. 结论一句话

**可以做到"P2P 直连 + 保持 dsh-tabs 的会话连续性"，但做不到"纯 P2P + 关掉 Tailscale + 换网络"这条完整链路——后者要么需要家里端点直接可达，要么需要保留一个协调/中继服务。** 对 dsh-tabs 来说，最划算是：短期修重连/keepalive 并用 B 或 A 解决可达性；把内建 P2P 留给"确实不能有任何协调服务"的独立项目。

---

## 附：本次实验方法（脚本未入库）

- `STUN`：同一个 UDP socket 向多个公共 STUN 目标发 binding request，比较 XOR-MAPPED-ADDRESS；用于判断 endpoint-independent mapping。
- 打洞：两端把各自公网映射通过一条已有通道（SSH）交换，在同一 socket 上同时向对方发送带 token 的心跳 40 s，统计到达包数。
- 正控制：同机两个 loopback 实例互发，确认脚本逻辑与收发路径正常（>60 万包到达）。
- 反向控制：上述外网主机对端 0 包，同时 Tailscale 对该主机 DERP-only。
