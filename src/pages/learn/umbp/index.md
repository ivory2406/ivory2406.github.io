---
layout: ../../../layouts/ArticleLayout.astro
title: "UMBP：把 KV Cache 留在 NVMe，为什么能加速推理"
description: "从多轮会话的重复 Prefill 出发，理解 AMD MoRI UMBP 的分层缓存、透明卸载、异步恢复与 NVMe 性能边界，并设计可验证的 Study。"
chapter: "02·B"
readingTime: "约 15 分钟"
difficulty: "从入门到工程"
updated: "2026-12-02"
tags:
  - KV Cache
  - NVMe
  - AMD MoRI
  - vLLM
  - LLM Serving
---

> **UMBP 用更大的存储池保留已经计算过的上下文，在后续请求中恢复 KV Cache，减少重复 Prefill。** 加速来自计算复用，以及传输与计算的重叠。NVMe 自身的访问速度仍低于 DRAM 和 GPU 显存。

本文对应 AMD MoRI 的 **Unified Memory & Bandwidth Pool**，资料核对日期为 2026-12-02。文中的实测数字均注明来源与条件；分析公式和评估方案是便于规划的简化模型，并非本地实测结果。

建议先读：[PD 分离：LLM 为什么要拆成两个阶段](/learn/pd-disaggregation/)。PD 分离关注一次请求的计算如何分工，UMBP 则进一步关注已经生成的 KV 如何保存、恢复和跨请求复用。

## 1. 从一个暂停的 Agent 开始

一个编程 Agent 读取了大量代码，随后执行工具，几分钟后继续工作。它再次发送的输入包含大段已经处理过的历史。

LLM 的 **Prefill** 阶段处理输入并生成 KV Cache；**Decode** 阶段利用已有 KV 逐步产生新 token。如果公共前缀的 KV 仍在缓存里，引擎可以复用它，只处理新增输入。如果 KV 已经被淘汰，就需要重算相应前缀。

前缀缓存因此主要节省输入处理开销，并不直接消除后续输出 token 的生成计算。复用还要求前缀与模型状态匹配，语义相似的两段文字不能直接当成同一段 KV。[vLLM 前缀缓存说明](https://docs.vllm.ai/en/stable/examples/features/automatic_prefix_caching/)

在这个例子里，缓存需求有两个时间尺度：正在生成时，需要快速访问活动 KV；会话暂停后，则希望以合理成本把历史状态保留得更久。将后者保存在容量更大的外部池，是 UMBP 的切入点。

## 2. UMBP 统一管理什么

UMBP 是 MoRI 中面向 KV Cache 的键值池。推理引擎以 key 保存和读取 KV 块，底层可以使用 GPU HBM、主机 DRAM、SSD，以及其他节点上的存储资源。[MoRI 官方概览](https://rocm.github.io/mori/umbp-overview.html)

| 组成 | 职责 |
| --- | --- |
| 引擎中的 Client | 提交 KV 块的查询、保存和恢复 |
| Master | 维护块位置等元数据，参与放置与查询 |
| 存储节点 / 后端 | 提供 DRAM、HBM 或 SSD 容量及本地传输 |
| MoRI-IO | 通过 RDMA 搬运跨节点数据 |

这是一套逻辑架构，部署不必包含所有组件。进程内模式可使用私有 DRAM 池；standalone 模式把池放入独立服务进程；分布式模式进一步引入跨节点索引和访问。[部署模式](https://rocm.github.io/mori/umbp-overview.html)

“Memory & Bandwidth Pool”里的 bandwidth 强调并行利用多个节点、多个设备的数据通路。聚合能力受数据放置影响：所有请求都落到一块盘或一个节点时，增加其他设备不会自动带来收益。[Pure-SSD 与多盘部署](https://rocm.github.io/mori/umbp-pure-ssd-mode.html)

## 3. “透明卸载”的边界与请求路径

透明主要面向调用模型的应用：应用继续发送推理请求，由引擎 connector 对接外部池。引擎和部署层仍需显式接入；它不是操作系统自动把任意 GPU 内存交换到 SSD。

vLLM 使用 `UMBPStoreConnector`，需启用前缀缓存；SGLang 通过 HiCache 的 UMBP 存储后端接入。不同引擎与版本的参数、模型支持和部署模式需分别核对。[vLLM 接入说明](https://docs.vllm.ai/en/stable/features/umbp_store_connector_usage/)、[MoRI 概览](https://rocm.github.io/mori/umbp-overview.html)

![UMBP 请求路径：先查 GPU 前缀缓存，再查外部池；池命中后恢复到 HBM，未命中时重新 Prefill；新 KV 可异步保存到池中。](/images/umbp-kv-pool.svg)

[放大查看架构图（SVG）](/images/umbp-kv-pool.svg)

可以把请求处理理解成五步：

1. 引擎查找 GPU 中可复用的公共前缀。
2. 对未在 GPU 中找到的部分，查询 UMBP。
3. 池命中时，读取并恢复所需 KV；未命中时计算缺失部分。
4. 相关状态就绪后，处理新增输入并继续 Decode。
5. 按引擎和池的策略保存新 KV，供后续请求复用。

图中是概念路径，并不要求每个请求经过所有层。Pure-SSD 模式可以去掉用于长期留存的主机 DRAM 层，但仍需要传输缓冲。MoRI 的文件型 SSD 后端支持 Direct I/O 与 `io_uring`；跨节点访问还可能加入 RDMA 传输。[Pure-SSD 文档](https://rocm.github.io/mori/umbp-pure-ssd-mode.html)

**读取后恢复到 GPU，再执行相关计算，是理解这一方案的关键。** 不能从“NVMe 上保存了 KV”推导出“Attention 每一步直接以显存速度读取 SSD”。

## 4. 慢存储如何换来更快的服务

以下是用于分析的简化模型。比较同一个可复用前缀的两条路径：

```text
恢复成本 ≈ 查询 + 读取 + 搬运 + 额外等待
重算成本 ≈ 对缺失前缀重新执行 Prefill

当恢复成本 < 重算成本时，缓存命中有机会降低 TTFT。
```

其中 **TTFT** 是从请求到达至首 token 返回的时间。单请求获益还不等于整个系统吞吐提升：新增读写可能占用 CPU、PCIe、NIC、GPU 拷贝引擎，并与其他请求竞争。

vLLM connector 支持后台加载，调度器可以在该请求等待 KV 时继续处理其他请求。这让恢复与其他计算重叠，但实际能隐藏多少延迟取决于负载和调度；空闲系统没有同样的排队窗口。[异步加载配置](https://docs.vllm.ai/en/stable/features/umbp_store_connector_usage/)

| 希望获得的收益 | 需要验证的条件 |
| --- | --- |
| 首 token 更早返回 | 恢复前缀比重算快，且新增等待可控 |
| 更高服务吞吐 | 减少的 Prefill 工作超过数据搬运与管理成本 |
| 会话暂停更久仍能命中 | 池容量及淘汰策略覆盖实际重访间隔 |
| 更低单位服务成本 | 收益足以覆盖存储、网络、内存与 SSD 更换成本 |

如果每一步 Decode 都需要从 SSD 搬回大量历史 KV，传输就容易成为关键瓶颈。本文讨论的跨请求复用收益，不能直接当成逐 token 生成速度的提升。

## 5. 公开实验说明了什么

AMD 与 Embedded LLM 在 2026-11-23 的 vLLM 文章中，用 Kimi-K3、16 张 MI355X、FP8 KV、1P1D（TP8 Prefill + TP8 Decode）回放 AgentX 会话。两组池容量均为 1.8 TB：

| 并发会话 | DRAM：tok/s/GPU | NVMe：tok/s/GPU | NVMe 相对差异 |
| --- | --- | --- | --- |
| 48 | 12,240 | 12,275 | +0.3% |
| 70 | 13,380 | 13,492 | +0.8% |
| 96 | 13,313 | 13,284 | −0.2% |

这些是端到端吞吐，**包含缓存命中的输入 token**。GPU 已服务大部分输入，外部池最多服务约 16%；不能据此推断重读盘场景也接近 DRAM。NVMe 路径经 `io_uring` / Direct I/O 读盘，再通过 DRAM staging 恢复至 GPU，使用 64 GB 写缓冲和 16 GiB 读缓冲。文中部分优化在发表时仍未合入上游。[实验、配置与限制原文](https://vllm-project.github.io/2026/11/23/skip-the-dram-tier.html)

阅读这组数据时，应把“同容量下服务吞吐接近”与“底层介质访问速度相同”分开。前者是系统调度、命中率和实际流量共同形成的结果，后者并未被证明。

## 6. 研究时最容易漏掉的工程问题

### 缓存位置与调度要配合

仅知道“某个前缀存在”还不够：保存它的节点可能已经很忙。AMD 的架构介绍提出让路由器使用块位置、访问历史、容量和传输状态来选择执行与恢复路径，并提供可扩展的缓存策略。完整成本模型、Agent 提示等能力在该文中按阶段推进，不能将所有设计目标视作默认已有功能。[AMD 架构介绍](https://www.amd.com/en/developer/resources/technical-articles/2026/rebuilding-agentic-ai-for-amd-gpu.html)

### 复用身份与失败行为要明确

模型 revision、精度、KV 布局及并行拓扑都会影响缓存身份。即使查询命中，加载前对象也可能被淘汰。vLLM 文档建议设置 `kv_load_failure_policy: "recompute"` 以处理加载失败；但服务停滞、重启后的 GPU 注册等问题仍有各自的行为，不能概括为所有故障都会无感恢复。[缓存身份与故障行为](https://docs.vllm.ai/en/stable/features/umbp_store_connector_usage/)

### SSD 必须按实际数据通路测量

MoRI 文档强调 Direct I/O：若测试读取落在 Linux page cache，观测到的可能是 DRAM 性能。还需要观察多盘分布、staging 容量和读写排队，而不仅是标称带宽。[SSD 部署说明](https://rocm.github.io/mori/umbp-pure-ssd-mode.html)

### 留存容量与写入寿命是两个约束

以下是容量规划的初始估算，不代表 UMBP 的精确淘汰模型：

```text
留存所需容量 ≈ 净新增缓存速率 × 目标保留时间
耐久所需盘容量 ≈ 每日实际写入量 ÷ 额定 DWPD
规划盘容量至少覆盖二者，再考虑空间及写放大余量。
```

DWPD 表示额定周期内每天可写入多少个整盘容量。例如，假设每天写入 20 TB、设备额定 1 DWPD，仅耐久约束就需要约 20 TB 的盘容量。主机逻辑写入、设备写入与实际寿命还需按厂商口径对齐。

对于 LRU、重复触碰和不同对象大小混合的真实缓存，容量除以新增速率只能提供粗略时间尺度。最终应通过会话 trace 的重访间隔与实际淘汰情况验证。

## 7. 如何设计一项可复现的 Study

研究问题可以写成：**在目标模型和真实会话轨迹下，UMBP 能否用 NVMe 扩大 KV 复用范围，在满足延迟要求的同时，减少重复 Prefill 和单位服务成本？**

以下是建议的评估方案，不是已完成的测试。

### 实验矩阵

| 组别 | 配置 | 用途 |
| --- | --- | --- |
| A | 仅 GPU 前缀缓存 | 测量缓存容量不足造成的重算 |
| B | GPU + DRAM 池 | 建立外部缓存基线 |
| C | GPU + NVMe 池及必要缓冲 | 测量 SSD 恢复与留存成本 |
| D | GPU + DRAM + NVMe 分层池 | 观察冷热分层是否值得 |

先让 B/C 的逻辑容量与淘汰策略尽量一致，分离介质影响；再做同预算比较，评估更大池带来的留存收益。使用相同模型版本、KV 精度、并行配置、输入/输出长度分布及到达节奏。

### 必须一起记录的指标

- **体验**：TTFT 的 P50/P95/P99、输出 token 间隔、满足延迟目标的请求吞吐。
- **复用**：GPU、DRAM、NVMe 各自服务的输入 token 数，以及实际重算的 token 数。
- **计算**：完成请求数、输出吞吐、GPU 计算与拷贝开销；单独标识包含缓存输入的吞吐。
- **I/O**：读写 GB/s、I/O 尾延迟、staging 占用、网络和 PCIe 竞争、每日写入量。
- **稳定性**：淘汰与恢复冲突、失败后的重算、取消与超时后的资源回收。

### 需要覆盖的工作负载

1. 冷启动、温缓存、池满后持续淘汰三个阶段。
2. 低并发与持续高并发，避免只在排队很长时看到收益。
3. 长短前缀、不同公共前缀比例、不同会话暂停时间。
4. 外部池服务大部分输入的读密集场景。
5. 目标模型真实的每 token KV 大小与特殊状态，不能直接套用其他模型的数据。

建议用实际工作负载多次回放，在相同 SLO 下比较成本与 goodput，并保留版本、配置和完整测量口径。

## 8. 放回 AI Infra 的学习地图

基于前述机制，可以作出以下适用性判断；它们是工程推导，仍需以目标环境验证。

| 场景 | 研究优先级 |
| --- | --- |
| 长上下文、多轮 Agent，经常暂停后继续 | 高：存在跨轮复用与长时间留存需求 |
| 多请求共享稳定的长前缀 | 高：先确认缓存身份与命中范围 |
| 每次输入都不同 | 低：持久保存后可能很少再读 |
| 工作集已完全容纳于 GPU | 较低：外部容量的增量价值有限 |
| 低并发且首 token 要求严格 | 单独测恢复延迟 |
| 每 token KV 很大、外部读取频繁 | 优先核算带宽与恢复成本 |

继续阅读：[PD 分离](/learn/pd-disaggregation/)帮助理解计算分工；[NVLink 与 PCIe](/learn/nvlink-pcie/)帮助理解搬运成本；[TP / DP / EP](/learn/parallelism/)帮助理解并行拓扑与 KV 布局。回到[学习路径](/learn/)可以按顺序串起这些主题。

## 9. 原始资料

- [MoRI：UMBP Overview](https://rocm.github.io/mori/umbp-overview.html) — 组件、模式与引擎接入。
- [MoRI：Pure-SSD mode and multi-drive SSD tiers](https://rocm.github.io/mori/umbp-pure-ssd-mode.html) — 多盘路径、Direct I/O、staging 和分布式放置。
- [vLLM：UMBPStoreConnector Usage Guide](https://docs.vllm.ai/en/stable/features/umbp_store_connector_usage/) — 接入参数、缓存身份与失败行为。
- [vLLM：Automatic Prefix Caching](https://docs.vllm.ai/en/stable/examples/features/automatic_prefix_caching/) — 前缀复用的基础机制。
- [vLLM Blog：Skip the DRAM Tier](https://vllm-project.github.io/2026/11/23/skip-the-dram-tier.html) — NVMe 与 DRAM 的实验、配置和适用边界。
- [AMD：Rebuilding Agentic AI for AMD GPU](https://www.amd.com/en/developer/resources/technical-articles/2026/rebuilding-agentic-ai-for-amd-gpu.html) — 调度与分层缓存协同的设计方向。

文档与实现持续演进。复现时应固定 MoRI、推理引擎和模型 revision，按对应版本检查支持范围。
