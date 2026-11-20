# 专用虚拟机模式

每个队友有一条持久的主线程，也有自己的工作目录、进程命名空间和浏览器画面。工作区默认共用**一台**持久虚拟机。某个队友可以单独拨到自己的专用虚拟机。沙盒只在明确要求时使用。

执行后端和智能体循环（harness）是两件独立的事。换计算机不会换循环，换循环也不会换计算机。

## 沙盒后端改了什么

工具调用（shell、文件、浏览器）原来直接长在会话运行时上。现在它们经过 `ExecutionBackend`：

| 模式 | 类 | 行为 |
|---|---|---|
| `shared`（默认） | `DedicatedVmBackend` | 工作区一台持久机器。停机保留磁盘，下次有活再开机。 |
| `dedicated`（按队友） | 同一后端，另一台机器 | 只这一位队友用自己的虚拟机。拨回去会停那台机器并留着磁盘。 |
| `sandbox` | `SandboxBackend` | 每个任务会话一块临时磁盘。会话结束就删掉。只在 `AGENTSKY_EXECUTION_MODE=sandbox` 或设置里选 Sandbox 时使用。 |

缺省和无法识别的值都是共享虚拟机。`dedicated-vm` 这个旧名字也指这台共享机器。已有的 Session 列表和 `POST /sessions` 没有改：Agents 视图之外的会话仍走原来的云端接口。

正在跑的任务会记着它启动时的后端。中途拨开关，这一次跑完才换；新任务用新模式。从专用虚拟机拨回沙盒会关机（休眠），磁盘留着，再拨回去还是同一批文件。

## 一台共享虚拟机

不是一个智能体一台机器。一个工作区（一个用户的工作区）默认一台，上面所有智能体共用文件系统里已安装的工具。

每个智能体仍然隔开：

- 工作目录 `agents/<agent>/workspace`，任务会话都写在这里，所以这个智能体的文件和登录态跨任务还在。
- 进程命名空间 `ns-<agent>`。命令带上 `AGENTSKY_NAMESPACE`、`AGENTSKY_AGENT`、`AGENTSKY_SESSION`。
- 独立显示器（`:100` 起）和浏览器配置目录 `agents/<agent>/browser`，避免抢同一块屏幕。
- 同一智能体的 shell 和浏览器进同一条队列；`apt` / `brew` 这类安装再加一把工作区锁。
- 并发上限 `AGENTSKY_MAX_CONCURRENT_EXECS`（默认 2）。排满时返回 `agent_busy`。
- CPU / 内存配额写在机器上的 `cgroup/<namespace>/`（`cpu.weight`、`memory.max`）。主机的 cgroup 不可写时，进程内的并发帽仍然生效。`AGENTSKY_CGROUP_ROOT` 可写时会再写一份到系统 cgroup。

### 生命周期

1. **Provision。** 第一次有工具调用时，`ComputeProvider.ensureRunning(machineKey)` 创建或找到这台机器。GCP 上是带持久启动盘的 Compute Engine 实例（`autoDelete: false`）。
2. **Resume。** 实例是 `TERMINATED` / `STOPPED` 时调用 `instances.start`。本地和内存实现只把状态改回 running，目录不动。
3. **Idle-stop。** 没有在跑的任务，并且距离上次活动超过 `idleMs`（运行时默认 15 分钟）时 `hibernate` → `instances.stop`。磁盘还在。
4. **Persistence。** 停机、进程重启、从专用虚拟机拨回沙盒再拨回来，工作目录和浏览器配置都还在。沙盒模式没有这一步。
5. **Cleanup。** `runtime.cleanup()` 删除实例并删除同名磁盘。这是显式操作，空闲停机不会删盘。

### 以后拆成多台

`VmAssigner` 决定智能体落在哪台机器上。执行接口（`exec` / 文件 / 浏览器）只认 `AgentPlacement`，不认供应商。

- `SingleSharedVmAssigner`：永远一台，`machineKey` 就是工作区 id。
- `CapacityPoolAssigner`：人数不超过 `AGENTSKY_VM_AGENTS_PER_MACHINE` 时仍然一台。超过之后，**新**智能体按序号分到 `workspace--1`、`workspace--2`。已经分配过的不会自己搬家。
- `rebalance({ machineKey })` 才会把某个智能体迁到另一台。迁的时候目录约定不变，调用方不用改。

## 怎么开关

环境变量（进程启动时的默认值；已经保存过的工作区状态优先）：

```sh
# 默认：工作区一台共享虚拟机。可以不设。
AGENTSKY_EXECUTION_MODE=shared

# 回到临时沙盒
AGENTSKY_EXECUTION_MODE=sandbox
```

`AGENTSKY_RUNTIME_MODE` 是同一个开关的别名。`dedicated-vm` 仍表示共享机器。

Web Starter 顶栏 **Computer** 是工作区默认（Shared VM / Sandbox）。打开一位队友后，**Dedicated VM** 只拨这一位，**Harness for this teammate** 只换这一位的循环。Mac 的 Settings → This Mac 保存同样的工作区默认（`executionMode`：`shared` 或 `sandbox`）和全局 harness（`agentHarness`）。

安全地来回切：

- 先等当前任务结束，或在任务会话里按 Stop。
- 拨到 Sandbox：共享机器关机，磁盘保留，新任务用临时沙盒。
- 再拨回 Dedicated VM：同一块磁盘被唤醒。
- 不要在拨开关的同时假设「这一次」已经跑在新机器上。看任务上的 `executionMode`。

本地没有 GCP 项目时，专用虚拟机用本机目录（`AGENTSKY_VM_PROVIDER=local`，默认）或纯内存（`memory`）。CI 走这两条，不连真机。

## GCP

供应商是可替换的 `ComputeProvider`。`GcpComputeProvider` 调 Compute Engine REST API。密钥只来自环境变量或服务账号文件，源码里没有。

| 变量 | 作用 | 默认 |
|---|---|---|
| `GCP_PROJECT` 或 `GOOGLE_CLOUD_PROJECT` | 项目 id | 必填，否则不会选 GCP |
| `GCP_ZONE` | 区域 | `us-central1-a` |
| `GCP_MACHINE_TYPE` | 机型 | `e2-standard-4`（4 vCPU / 16 GB，适合一台共享机器） |
| `GCP_DISK_SIZE_GB` | 启动盘 | 50，类型 `pd-balanced`，不随 stop 删除 |
| `GCP_SOURCE_IMAGE` | 镜像 | Debian 12 公共镜像族 |
| `GCP_NETWORK` / `GCP_SUBNETWORK` | 网络 | `default` |
| `GCP_SERVICE_ACCOUNT` | 挂在**虚拟机**上的服务账号邮箱 | 不设则用项目默认账号 |
| `GCP_ACCESS_TOKEN` | 控制面的访问令牌 | 与下面二选一 |
| `GOOGLE_APPLICATION_CREDENTIALS` | 控制面服务账号 JSON | 用 JWT 换 compute 范围的令牌 |
| `AGENTSKY_GUEST_TOKEN` | 客户机上 guest 进程的 bearer | 不设则由进程生成并写进实例 metadata |
| `AGENTSKY_GUEST_PORT` | guest 端口 | 8788 |
| `AGENTSKY_VM_PROVIDER` | `local`、`memory` 或 `gcp` | 在 Node 上默认 `local` |

建议的控制面角色：`roles/compute.instanceAdmin.v1`（实例的 get/insert/start/stop/delete 和磁盘 delete）。使用共享子网时再加 `roles/compute.networkUser`。不要把这份密钥放进镜像或聊天记录。

虚拟机上的服务账号只需要它自己的工作（拉包、写日志），不需要能删实例。

网络：

- 启动脚本会装 `agentsky-guest`（systemd，监听 8788），校验 metadata 里的 `agentsky-guest-token`，再在该智能体的目录里跑命令，并带上它的 `DISPLAY`。
- 防火墙只放行**控制面来源 IP** 访问 `tcp:8788`，目标标签 `agentsky-vm`。不要对 `0.0.0.0/0` 开放。
- 更稳妥的做法是不挂公网地址，改用 IAP 隧道，把 guest 的基址设给 `guestUrl`。代码不会自动创建防火墙规则。

实例名稳定为 `agentsky-<工作区>`，小写，最长 63 字符。启动盘 `autoDelete: false`，所以 stop 之后文件还在。`cleanup` 才会删实例和同名磁盘。

## 智能体、主线程、任务会话

```
Bot
  └── 主线程（一条，一直在，记住上下文）
        └── 任务会话（多条，各有历史、状态和停止/改道）
```

点开一个智能体，打开的是它的主线程，不是一条新的临时会话，也不是大家共用的一条。再点一次还是同一条。

在主线程里发一句话，只进入这条连续对话。选 **Run task** 会另开一个任务会话，在当前计算机（沙盒或共享虚拟机）上后台执行。离开这个视图不会取消它。里程碑进度写回主线程，结束时报告也写回主线程。

打开任务会话可以看进度、在里面继续说（Redirect，运行中会改道，已经结束则会在**同一条**任务历史里接着跑），或 Stop。Stop 不会清掉主线程。

## 任务汇报

Harness 通过 `progress(text, milestone)` 和 `report(text)` 汇报。里程碑会进主线程；每一步都留在任务会话里。失败和停止也会在主线程留一句。

Echo harness 把不以 `$` 开头的任务记在 `scratch/last.txt` 并回复 `Noted. …`。以 `$` 开头的，以及 Shell harness 的全部文本，会在当前计算机上执行。

## 智能体之间的消息

```ts
interface AgentEnvelope {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  kind: "message" | "handoff" | "question" | "reply";
  body: string;
  delivery: "wake" | "next-turn";
  correlationId?: string;
  idempotencyKey?: string;
  hop: number;
  createdAt: string;
}
```

- `wake`：立刻写进对方主线程。`question` 和 `message` 会马上让对方跑一轮。`handoff` 在对方名下开一个任务会话。`reply` 只落在线程里，不再自动开一轮，避免一问一答把自己叫醒。
- `next-turn`：放进收件箱，对方下一次主线程回合或任务开始时才读到。

循环和刷屏：

- 不能给自己发。
- `hop` 达到 `AGENTSKY_MSG_MAX_HOPS`（默认 4）就拒绝，主线程里会写 `hop_limit`。
- 每个智能体每分钟 `AGENTSKY_MSG_PER_AGENT`（默认 20）条，每一对之间 `AGENTSKY_MSG_PER_PAIR`（默认 8）条。
- 同一个 `idempotencyKey` 只投递一次。
- 正文上限 8000 字。

## 可替换的 harness

`AgentHarness.run(ctx)` 是循环。`ctx.tools` 走当前 `ExecutionBackend`，所以同一个 harness 可以跑在沙盒或专用虚拟机上。

内置 `echo` 和 `shell`。`registerHarness` 可以再挂别的（别的框架、别的模型）。`setGlobalHarness` 对整个工作区生效，`setAgentHarness` 只改一个智能体。和 Computer 开关互不影响。

## 限制和费用

- 沙盒没有持久磁盘，也没有 GCP 账单。
- 一台 `e2-standard-4` 加 50 GB `pd-balanced` 在空闲关机后仍为磁盘付费；实例 stop 之后计算费用会停，磁盘不会。人多了再用 `AGENTSKY_VM_AGENTS_PER_MACHINE` 加机器，费用近似线性增加。
- 本仓库的 CI 不连 GCP。没有项目时用 `local` 或 `memory`。`local` 的命令是本机 `sh -c`，配额文件会写，但没有可写 cgroup 时不会真的限制 CPU。
- Guest 端口一旦暴露到公网就是控制面。只允许来源 IP，或改走 IAP。
- 浏览器隔离是每个智能体一个 display 和 profile，不是每条任务会话一个。同一智能体的任务会排队用它的浏览器，这样登录态才留得住。
- Web Starter 的「Agents」视图在浏览器里用内存机器演示专用虚拟机（刷新后由 localStorage 恢复）。真正的 GCP 或本机目录要在 Node 里用 `createNodeRuntime`（`@agentsky/runtime/node`）。
- Mac 设置里的开关会记住选择。云端托管的会话沙盒仍由现有 `/v1` 会话执行；这台开源运行时负责本地和专用虚拟机这条路径。
