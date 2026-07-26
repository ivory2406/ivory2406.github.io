---
layout: ../../../layouts/ArticleLayout.astro
title: "PD 分离：LLM 为什么要拆成两个阶段"
description: "从 Prefill、Decode 和 KV Cache 开始，理解 TTFT、TPOT、数据传输、全局调度与生产落地。"
chapter: "02"
readingTime: "约 35 分钟"
difficulty: "从入门到工程"
updated: "2026-07-24"
tags:
  - LLM Serving
  - Prefill / Decode
  - KV Cache
  - SLO
  - RDMA
---

> 这里的 **PD 分离** 指 Prefill/Decode Disaggregation：把大模型推理的预填充（Prefill）与逐 token 解码（Decode）放到不同实例或资源池执行。  
> **SLO** 全称 Service Level Objective，即“服务等级目标”：为服务质量设定的可量化目标，例如“99% 请求的 TTFT 小于 1 秒”。  
> 资料整理日期：2026-07-23。论文中的性能数字均为作者在特定模型、硬件、流量和 SLO 下报告的结果，不能直接横向比较或当作本地收益承诺。

## 0. 先给结论

PD 分离真正解决的不是“单请求算得更快”，而是 **在混合长度、高并发、严格流式延迟 SLO 下，让 Prefill 不再干扰正在进行的 Decode，并让两阶段独立扩缩容和选型**。

它最有价值的场景通常同时具备：

- 中大型模型，尤其是 70B+、长上下文或推理型模型；
- 持续并发，长 Prefill 会明显抬高其他请求的 TPOT/ITL；
- 输入、输出长度分布差异大，P/D 负载比例随时间变化；
- 对 TTFT 与 TPOT/ITL 都有明确 SLO，而不是只追求离线总吞吐；
- 集群有 NVLink、InfiniBand、RoCE、EFA 等高带宽低延迟通道；
- 有能力做全局路由、KV Cache 生命周期管理、背压与故障恢复。

以下场景通常应先保留共置（colocated）：

- 小模型、低并发、短输入短输出；
- 主要是离线批处理，只看总吞吐或成本；
- 高前缀缓存命中，Decode 节点本地 Prefill 已很便宜；
- 只有普通 TCP，或 RDMA 经常静默退化到 TCP；
- 尚未建立 TTFT、TPOT/ITL、队列、KV 传输的端到端观测。

**工程上的推荐形态不是“所有请求强制 PD”，而是混合/选择性 PD：长且未命中缓存的请求走远端 Prefill，短请求或高缓存命中请求直接在 Decode 节点完成。**

---

## 1. PD 分离在分离什么

### 1.1 两个阶段的差异

**Prefill**

- 一次处理完整输入序列，生成首 token 所需结果和全部输入 token 的 KV Cache；
- 通常更偏计算密集，输入越长，单次算子越大；
- 用户主要感知 TTFT（Time to First Token）；
- 长 Prefill 与 Decode 混批时，容易阻塞已有请求的逐 token 输出。

**Decode**

- 基于已有 KV Cache 自回归地产生后续 token；
- 每步只产生一个 token，通常更偏显存带宽和 KV 容量约束；
- 用户主要感知 TPOT（Time Per Output Token）、ITL（Inter-token Latency）或 TBT（Time Between Tokens）；
- 活跃请求数量和输出长度决定 Decode 池的持续压力。

“Prefill 一定计算受限、Decode 一定带宽受限”是有用近似，不是定律。小 batch、极长上下文、MLA/GQA、量化、MoE、投机解码和不同内核都可能改变瓶颈，必须用目标模型实测。

### 1.2 典型请求链路

1. 路由器根据输入长度、前缀命中、P/D 队列、网络和 SLO，决定本地共置或远端 PD。
2. 选择 Decode 节点并预留 KV block，避免 Prefill 完成后无处落盘。
3. 选择 Prefill 节点执行输入计算。
4. Prefill 节点把 KV Cache 直接或经缓存层传给 Decode 节点。
5. Decode 节点开始生成并向客户端流式返回。
6. 请求结束、取消或失败时，双方释放 KV block、传输句柄和控制面状态。

第 6 步经常被低估：取消、超时、Decode 崩溃或客户端断连都可能在 Prefill 侧留下无法回收的 KV。

### 1.3 应共同观察的指标

SLO（Service Level Objective，服务等级目标）规定服务应达到的具体质量目标，通常由“指标、阈值、统计分位和时间窗口”组成。例如：`过去 24 小时内，99% 请求的 TTFT < 1 秒，P95 TPOT < 50 ms`。SLI（Service Level Indicator）是实际测量值，SLA（Service Level Agreement）则是面向客户、可能包含赔付责任的服务等级协议；本文讨论的主要是内部容量规划和性能评估所使用的 SLO。

- TTFT（Time to First Token）：从请求到达至生成第一个 token 的延迟，需拆成路由、P 排队、P 计算、KV 传输和 D 排队；
- TPOT（Time Per Output Token）：首 token 之后，每生成一个输出 token 的平均耗时；常见近似计算为 `(请求总延迟 - TTFT) / (输出 token 数 - 1)`，反映 Decode 阶段的平均生成速度；
- ITL（Inter-Token Latency）：流式输出中相邻两个 token 之间的实际时间间隔。它是一组逐 token 延迟，适合观察 P95/P99、最大间隔和抖动；TBT（Time Between Tokens）通常表达相近含义；
- TPOT 偏向请求级平均值，可能掩盖局部卡顿；ITL/TBT 更能反映用户感知到的流式输出是否平滑；
- E2E latency / JCT：完整请求耗时；
- goodput：同时满足 TTFT 与 TPOT SLO 的请求速率，而不是裸 tokens/s；
- P/D 队列长度、队龄、服务时间和拒绝率；
- 每请求 KV 字节数、有效带宽、传输排队、重试和失败率；
- Prefix Cache 命中 token 数，而非仅“是否命中”；
- GPU HBM、计算利用率、显存带宽、NIC 带宽及 PCIe/NVLink 拥塞；
- 因 KV 拉取失败而在 Decode 侧重算 Prefill 的次数；
- 请求取消后遗留 block、句柄和注册内存量。

---

## 2. 建议阅读的关键论文

### 2.1 第一层：理解为什么要分

#### DistServe — OSDI 2024

- 论文：[DistServe: Disaggregating Prefill and Decoding for Goodput-optimized Large Language Model Serving](https://www.usenix.org/conference/osdi24/presentation/zhong-yinmin)
- 核心贡献：以 TTFT、TPOT 双 SLO 下的 goodput 为目标，系统化论证 P/D 干扰和资源耦合问题，并联合搜索两阶段资源、并行策略与网络感知放置。
- 关键启示：PD 的目标不是峰值 tokens/s，而是“满足延迟约束的最大请求率”；网络带宽从一开始就是规划变量。
- 作者报告：在其评测条件下可服务最多 7.4× 请求，或支持 12.6× 更严格的 SLO。
- 阅读优先级：**最高**。它提供 PD 分离最完整的问题定义和基准口径。

#### Splitwise — ISCA 2024

- 论文：[Splitwise: Efficient Generative LLM Inference Using Phase Splitting](https://doi.org/10.1109/ISCA59077.2024.00019)
- 核心贡献：从性能、成本和功耗角度刻画两个阶段，设计同构和异构 GPU 池，并用优化网络库传输状态。
- 关键启示：Decode 未必需要与 Prefill 相同的高算力 GPU；硬件异构是 PD 的重要经济价值，但模型支持、KV layout 与跨代互联会放大工程复杂度。
- 作者报告：在其设计点下最高 1.4× 吞吐且成本降低 20%，或同成本/功耗预算下 2.35× 吞吐。
- 阅读优先级：**最高**。适合回答“为什么分离可能省钱”。

#### TetriInfer — arXiv 2024

- 论文：[Inference without Interference: Disaggregate LLM Inference for Mixed Downstream Workloads](https://arxiv.org/abs/2401.11181)
- 核心贡献：固定大小的 Prefill chunk、P/D 实例分离、基于输出长度预测的两级调度；实例角色可随负载切换。
- 关键启示：只消除 P/D 互扰还不够，长短 Decode 请求之间仍会形成热点；输出长度预测即使不完美，也可用于容量风险分桶。
- 作者报告：在其工作负载下减少 38% 资源，同时平均 TTFT 与 JCT 分别下降 97% 和 47%。
- 阅读优先级：**高**。重点看 chunking、长度预测和热点规避。

#### DéjàVu — ICML 2024

- 论文：[DéjàVu: KV-cache Streaming for Fast, Fault-tolerant Generative LLM Serving](https://proceedings.mlr.press/v235/strati24a.html)
- 核心贡献：用 DéjàVuLib 做 KV streaming，支持 prompt-token 分离、微批 KV 在 GPU/CPU 间换入换出，以及 KV 状态复制和故障恢复。
- 关键启示：KV 传输层不只是性能通道，也可以成为内存管理和容错的基础设施。
- 作者报告：相对其基线，吞吐最高提升 2×。
- 阅读优先级：**中高**。适合关注 pipeline parallel 和容错的人。

### 2.2 第二层：从“传一次”走向 KV Cache 基础设施

#### Mooncake — FAST 2025 Best Paper

- 论文：[Mooncake: Trading More Storage for Less Computation — A KVCache-centric Architecture for Serving LLM Chatbot](https://www.usenix.org/conference/fast25/presentation/qin)
- 项目：[kvcache-ai/Mooncake](https://github.com/kvcache-ai/Mooncake)
- 核心贡献：Kimi 的生产系统；除 P/D 分离外，把 GPU 集群中 CPU、DRAM、SSD、NIC 组织成分布式 KV Cache，使用全局 Conductor 做缓存位置和工作负载感知调度。
- 关键启示：长上下文服务中，核心资产从“某张卡上的临时 KV”变成可索引、可迁移、可复用、可分层的分布式对象。
- 作者报告：真实 trace 下有效请求容量提高 59%–498%；论文所述生产系统跨数千节点、每日处理超过 1000 亿 token。
- 阅读优先级：**最高**。它最接近大规模长上下文生产实践。

#### MemServe — arXiv 2024

- 论文：[MemServe: Context Caching for Disaggregated LLM Serving with Elastic Memory Pool](https://arxiv.org/abs/2406.17565)
- 核心贡献：MemPool 统一管理 GPU HBM 与 CPU DRAM 中的活跃/历史 KV；全局 prompt tree 做 locality-aware 调度，把请求内 PD 与请求间前缀复用结合起来。
- 关键启示：PD handoff 与 Prefix Cache 不应是两套互不理解的系统；调度器需要知道“哪些 token 已在哪里”。
- 阅读优先级：**高**。适合设计缓存 API、全局索引和多级缓存。

#### P/D-Serve — arXiv 2024

- 论文：[P/D-Serve: Serving Disaggregated Large Language Model at Scale](https://arxiv.org/abs/2408.08147)
- 核心贡献：面向万级 NPU 商用部署的细粒度 P/D 组织、拒绝驱动的按需转发、动态 P/D 比例和连续化 RDMA KV 传输。
- 关键启示：大规模下，定时上报的队列状态很快过期；固定 block 的大量小传输也无法自然吃满 RDMA。
- 作者报告：在其 Ascend/MindSpore 系统中，E2E 吞吐、TTFT SLO 和 D2D 时间分别改善 60%、42%、46%，整体相对聚合部署达到 6.7× 吞吐。
- 阅读优先级：**高**。适合研究生产规模控制面和 NPU 场景。

### 2.3 第三层：把 KV 传输成本压下来

#### KVDirect — arXiv 2025

- 论文：[KVDirect: Distributed Disaggregated LLM Inference](https://arxiv.org/abs/2501.14743)
- 核心贡献：tensor-centric 通信、自定义 GPU RDMA 库、由 Decode 主动读取的 pull 模式，减少同步和 GPU 空等。
- 关键启示：KV handoff 的 push/pull 选择会改变内存预留、流控、失败恢复和背压边界；让消费者掌握读取时机通常更容易与 Decode 容量对齐。
- 作者报告：相同资源约束下，请求延迟相对其基线降低 55%。
- 阅读优先级：**高**。适合深入数据面协议。

#### FlowKV — arXiv 2025

- 论文：[FlowKV: A Disaggregated Inference Framework with Low-Latency KV Cache Transfer and Load-Aware Scheduling](https://arxiv.org/abs/2504.03775)
- 核心贡献：针对分页 KV 内存不连续、逐 block/逐 layer 调用过多的问题做聚合传输，并引入负载感知调度与动态角色。
- 关键启示：理论带宽足够不代表传输快；kernel launch 数、内存 layout、注册与 scatter/gather 代价可能才是瓶颈。
- 作者报告：其场景中平均 KV 传输从 0.944s 降至 0.053s，LongBench 加速 15.2%–48.9%。
- 阅读优先级：**高**。适合定位“RDMA 已开但仍然慢”。

### 2.4 第四层：动态调度成为主问题

#### Arrow — arXiv 2025

- 论文：[Arrow: Adaptive Scheduling Mechanisms for Disaggregated LLM Inference Architecture](https://arxiv.org/abs/2505.11916)
- 核心贡献：根据实时指标动态切换无状态实例角色和 P/D 数量，处理输入/输出长度与流量波动。
- 关键启示：静态 1P:1D 或 xP:yD 只在某段 trace 上成立；角色切换速度和模型副本成本决定弹性是否真实可用。
- 作者报告：不同真实工作负载下请求服务率最高提升 2.55×。
- 阅读优先级：**中高**。

#### ARES — arXiv 2025

- 论文：[Adaptive Rescheduling in Prefill-Decode Disaggregated LLM Inference](https://arxiv.org/abs/2510.13668)
- 核心贡献：Decode 过程中持续预测剩余输出长度，并在满足迁移收益和显存安全时重调度请求。
- 关键启示：初次 D 节点选择不是终局；长推理请求会逐步造成 D 池倾斜，但迁移本身又会产生 KV 搬运。
- 阅读优先级：**跟进**。

#### DOPD — arXiv 2025

- 论文：[DOPD: A Dynamic PD-Disaggregation Architecture for Maximizing Goodput in LLM Inference Serving](https://arxiv.org/abs/2511.20982)
- 核心贡献：基于监控和历史负载主动调整 P/D 配比，以 goodput 和 SLO attainment 为目标。
- 关键启示：自动扩缩容应看“预测服务需求”而不是单一 GPU utilization；P/D 是生产者—消费者系统。
- 阅读优先级：**跟进**。

#### NetKV — arXiv 2026

- 论文：[NetKV: Network-Aware Decode Instance Selection for Disaggregated LLM Inference](https://arxiv.org/abs/2606.03910)
- 核心贡献：将拓扑距离和动态拥塞纳入 Decode 选择，而不只看负载和缓存命中。
- 关键启示：在长上下文下，选到“缓存更多但网络更远”的节点可能更慢；调度器需要网络 cost oracle。
- 阅读优先级：**前沿跟进**。截至整理日是较新的预印本，结论应等待更多真实系统复现。

#### Load-aware Prefill Deflection — arXiv 2026

- 论文：[Towards Load-Aware Prefill Deflection for Disaggregated LLM Serving](https://arxiv.org/abs/2607.02043)
- 核心贡献：P 池拥塞时，在不破坏现有 TBT SLO 的前提下，把部分 Prefill 以 chunk 形式放回 Decode 节点本地执行，从而消除这些请求的跨节点 KV 传输。
- 关键启示：PD 的终态很可能是“可逆、选择性、负载感知”的混合执行，而非物理上永久分开的两个世界。
- 阅读优先级：**前沿跟进**。

### 2.5 一条高效阅读路线

1. **DistServe**：建立 SLO goodput 和资源规划框架。
2. **Splitwise**：理解异构硬件与成本价值。
3. **Mooncake**：理解 KV Cache 中心化、长上下文与生产调度。
4. **P/D-Serve**：理解超大规模控制面和传输细节。
5. **KVDirect + FlowKV**：深入 RDMA/pull/内存 layout。
6. **Arrow + NetKV + Prefill Deflection**：理解动态、网络感知和混合 PD 的演进。

---

## 3. 核心技术拆解

### 3.1 阶段专用执行引擎

- P 与 D 使用独立 continuous batching、最大 token 数、CUDA Graph 和显存水位；
- Prefill 可采用 chunked prefill，避免一个超长输入独占设备；
- 两侧可以使用不同 TP/PP/DP/EP，但 KV layout、head 分片和 block 映射必须能转换；
- 对 MoE/MLA/混合注意力模型，P/D 的最优并行度不能从 dense Transformer 经验直接外推；
- 异构 GPU 可降低成本，但需要确认算子、精度、缓存 dtype 和传输库的交集支持。

不要机械地认为“P 用更大 TP、D 用更小 TP”或相反。Prefill 看计算饱和与 TTFT，Decode 看权重/KV 容量、显存带宽和 batch；两者应通过 profile 搜索。

### 3.2 KV Cache 数据面

关键能力包括：

- GPU Direct RDMA / NVLink / IPC，避免 GPU→CPU→网络→CPU→GPU 的多次复制；
- NIXL、Mooncake Transfer Engine、UCX、libfabric、NCCL 等传输抽象；
- 直接写入 Decode 已分配的目标 block，或由 Decode pull；
- 连续化、coalescing、scatter/gather，减少逐 layer/逐 block kernel 和网络消息；
- 计算—传输 overlap：layer-wise pipeline 或完成后批量异步传输；
- 内存注册缓存、连接复用、多 NIC/multi-rail 与拓扑感知；
- 异构 TP 时的 staging buffer、重分片和 HND/NHD layout 转换；
- 传输校验、超时、幂等、取消和精确回收。

### 3.3 KV 体量与网络预算

普通 GQA/MHA Transformer 的理论 KV 大小近似为：

`KV bytes/token = 2 × layers × kv_heads × head_dim × dtype_bytes`

这里的 2 表示 Key 和 Value。实际还会受 block 对齐、元数据、TP 分片、量化和 layout 影响；MLA 等结构应使用模型自身的 latent KV 公式。

两个示例，仅用于量级判断：

- Llama 3.x 8B（32 层、8 KV heads、head_dim 128、BF16）：约 **128 KiB/token**；4K 输入约 0.5 GiB，32K 输入约 4 GiB。
- Llama 3.x 70B（80 层、8 KV heads、head_dim 128、BF16）：约 **320 KiB/token**；4K 输入约 1.25 GiB，32K 输入约 10 GiB。

若应用层有效带宽只有 25 GB/s，70B 的 4K KV 理论净传输就约 50 ms，32K 约 400 ms；这还没算排队、注册、内存重排和协议开销。若链路是 25 **Gb/s** 而非 25 **GB/s**，耗时还要约放大 8 倍。

因此必须记录“有效 payload 带宽”，不能只看网卡标称带宽。

### 3.4 KV Cache 控制面与缓存复用

- 用内容 hash / block hash 标识可复用前缀，处理 tokenizer、chat template、模型版本和 adapter 维度；
- 维护 GPU HBM、CPU DRAM、远端内存、SSD 的多级目录与驱逐策略；
- 路由时同时考虑命中 token 数、拉取成本、节点负载和未来复用价值；
- 将当前请求的 P→D handoff 与跨请求 Prefix Cache 统一建模；
- 模型滚动升级、LoRA 切换、KV dtype 或 RoPE 参数变化时，缓存 namespace 必须隔离；
- 多租户场景要避免通过共享 prefix 索引泄露提示词存在性或内容。

### 3.5 全局调度与选择性 PD

调度目标至少包含五个量：

1. 未缓存输入 token 数和预计 P 计算时间；
2. 预计输出 token 数、D batch 和显存占用；
3. P/D 队列等待；
4. 目标 D 已有的前缀命中；
5. P→D 路径的拓扑、拥塞和有效带宽。

推荐的选择性逻辑：

- 短输入、D 本地高命中、P 过载或网络拥塞：直接在 D 本地 Prefill；
- 长且未缓存输入、D 侧有活跃 Decode：走远端 P，保护 ITL；
- D 无足够 KV block：不要先启动 P；
- P 完成而 D 尚未 ready：有界等待，超过预算应重路由、暂存或失败，不可无限占用 P 的 HBM；
- 极端过载：早拒绝或降级比让请求排到必然违反 SLO 更好。

### 3.6 弹性与异构资源

- 以输入 tokens/s 估算 P 需求，以输出 tokens/s、活跃序列和 KV 容量估算 D 需求；
- 扩容速度受模型权重加载、通信组建立、内存注册和 warmup 限制，不能照搬无状态 Web 服务 HPA；
- 可以预热“可切换角色”实例，代价是两套优化配置和预留资源；
- 角色切换前必须 drain、释放或迁移 KV，避免破坏正在生成的请求；
- P/D 比例应按 workload class 分层，RAG、代码补全、长文总结、推理模型不应混成一个平均值。

---

## 4. 实践中最容易遇到的问题

### 4.1 网络“看起来是 RDMA，实际上走了 TCP”

**症状**

- KV 传输耗时随输入长度线性陡增；
- GPU 空等、CPU 占用异常、吞吐抖动；
- UCX/NIXL 日志只显示 TCP transport；
- 同节点快，跨节点突然慢一个数量级。

**原因**

- Kubernetes 未注入 RDMA device resource；
- Pod 缺少 `IPC_LOCK` 或内存锁定额度；
- NIC、GID、RoCE PFC/ECN、EFA/IB 配置错误；
- 容器内传输库与宿主驱动/固件不匹配；
- benchmark 经过 port-forward 或控制面代理。

**处理**

- 把 RDMA 连通性和 NIXL/UCX microbenchmark 设为上线前置门；
- 在生产请求指标中暴露实际 transport，而不是只记录配置值；
- 同时测单流延迟、多流聚合带宽和与 NCCL/EP 流量并发时的退化。

### 4.2 KV 很碎，标称带宽吃不满

**症状**

- 大量小 kernel、小 RDMA write/read；
- NIC 带宽低但传输延迟高；
- block size 越小性能越差。

**原因**

- PagedAttention 的 block 在物理内存中不连续；
- 逐 layer、逐 block 发起传输；
- 内存注册、同步和 kernel launch 次数过多。

**处理**

- 聚合描述符和请求，采用 contiguous staging 或 scatter/gather；
- 对比 layer-wise overlap 与一次性 bulk transfer，不能假设前者一定更快；
- 分别测 payload copy、layout transform、注册和网络时间。

### 4.3 P/D 参数或内存 layout 不兼容

**高风险项**

- 推理框架、connector、模型 revision 不同；
- attention backend、KV dtype、block size 不同；
- TP 数、KV head 分片、HND/NHD layout 不同；
- 动态 KV 量化 scale 没有随 block 传输；
- Mamba/SSM、encoder-decoder、稀疏/混合注意力支持不完整；
- LoRA、RoPE scaling、滑动窗口或 speculative decoding 配置不一致。

vLLM 的 NixlConnector 会做兼容性握手；不要为了“先跑起来”长期关闭校验。异构 TP 需要框架明确支持重分片或 staging，不能只修改启动参数。

### 4.4 KV 拉取失败后静默重算

**风险**

- Decode 节点以面向 Decode 优化的配置执行长 Prefill；
- 当前请求 TTFT 变差，并干扰所有在途 Decode；
- 监控只看到请求成功，掩盖传输层故障。

**处理**

- 生产初期优先 fail-fast 或显式标记 fallback；
- 单独统计 `kv_load_failure`、`prefill_recompute_on_decode`；
- 只有在容量和 SLO 允许时才启用重算，并设置熔断。

### 4.5 请求取消、超时和半开状态导致 KV 泄漏

典型竞态：

- P 已算完，客户端取消，D 从未发起 pull；
- D 预留了 block，P 崩溃；
- 传输完成通知丢失，双方都认为对方会清理；
- Router 重试后出现同一 request_id 的多份 KV。

需要：

- request/transfer epoch、幂等状态机和单一所有权；
- P、D 两侧的 lease/TTL；
- 显式 free notification + 超时回收；
- 定期 reconciliation，核对控制面目录和实际内存分配；
- cancellation chaos test。

llm-d 的 SGLang/NIXL 实践文档明确记录过“取消发生在 Decode 拉取之前时，Prefill KV 可能滞留直到 Pod 重启”一类限制。这说明清理协议必须作为选型项，而不是边缘功能。

### 4.6 P/D 生产者—消费者失衡

**P 堵塞**

- TTFT 主要消耗在排队，D 计算空闲；
- 可做动态加 P、Prefill deflection、chunking、按工作负载分池。

**D 堵塞**

- P 很快完成但 KV 等待落位；
- 可增加 D、改善输出长度预测、限制超长输出、调整 batch 与 admission。

**两边都忙但 goodput 低**

- 可能是 SLO 配置、路由、KV 传输或尾部请求拖累；
- 不要只凭 GPU utilization 判定健康。

### 4.7 前缀缓存命中与负载均衡冲突

- 总把相同前缀路由到同一节点可提高命中，但会产生热点；
- round-robin 能均衡负载，却可能重复计算大型系统提示词；
- 应比较“节省的 Prefill 时间”与“额外排队 + 网络距离”，采用命中 token 数而非二元命中；
- 热前缀可主动复制，冷前缀按需拉取。

### 4.8 输出长度不可知导致 Decode 热点和 OOM

- `max_tokens` 是上限，不是可靠预测；
- 推理模型输出重尾，早期静态分配易失衡；
- 可用历史 workload class、轻量预测、运行中剩余长度更新；
- 所有迁移都要同时检查收益、目标 KV 容量与对其他请求的 TBT 影响；
- 必须保留 admission control，预测器不能替代硬内存水位。

### 4.9 与 MoE、TP/EP 通信争抢网络

- 大模型 Decode 可能同时运行 expert parallel all-to-all；
- KV transfer 与 EP、TP、模型加载、检查点流量竞争同一 NIC；
- 单独的 KV microbenchmark 很好，真实运行却退化；
- 需要 QoS、多 rail 绑定、拓扑放置、带宽配额和联合压测。

### 4.10 成本不一定下降

PD 会带来：

- P、D 两边各持一份或多份模型权重；
- Router、缓存服务、传输侧车和监控的额外资源；
- 为吸收波峰而预留的阶段性冗余；
- RDMA 网络、运维和故障排查成本；
- 低负载时两个池都难以充分合批。

因此成本比较必须使用相同 workload、相同 SLO attainment 和相同容错等级。只比较 GPU tokens/s 会误导。

---

## 5. 这件事情的价值

### 5.1 性能价值

- 隔离长 Prefill 对在途 Decode 的干扰，显著改善 TPOT/ITL 尾延迟；
- P/D 分别合批和调参，提高严格 SLO 下的 goodput；
- 长输入与长输出可以落到不同资源比例，减少一刀切过配；
- 把 KV 传输与计算 overlap，释放阶段间流水并行。

### 5.2 成本与资源价值

- Prefill 和 Decode 可选择不同 GPU、并行度和功耗策略；
- 按输入 tokens/s 与输出 tokens/s 独立扩缩容；
- 结合 Prefix Cache，减少重复 Prefill 计算；
- 利用 CPU DRAM、SSD 和远端内存扩大 KV 容量，减少昂贵 HBM 常驻。

### 5.3 产品价值

- 在多租户、长短请求混合时提供更稳定的流式体验；
- 可以为交互式、批处理、长上下文、推理任务设置不同路由和 SLO；
- 过载时做可解释的早拒绝、降级或本地 Prefill，而不是不可控地拖慢所有用户；
- 为长会话、Agent、多轮 RAG 建立跨请求的状态复用基础。

### 5.4 架构价值

PD 把推理系统从“无状态模型副本 + 负载均衡”推进为：

- **计算资源分池**：P 与 D 独立规划；
- **KV 成为一等数据对象**：有身份、位置、生命周期和一致性；
- **路由变成多目标调度**：同时理解缓存、计算、内存、网络和 SLO；
- **执行可混合**：远端 Prefill、本地 Prefill、缓存命中和多级存储可按请求选择。

这也是 PD 最长期的价值：它为 Encode/Prefill/Decode 三阶段分离、多模态 encoder 解耦、KV 共享和更细粒度 attention disaggregation 提供了基础。

---

## 6. 是否值得做：一个可落地的判断方法

### 6.1 先建立共置基线

按真实 trace 回放，至少分桶：

- ISL：P50/P90/P99 及 0–1K、1–4K、4–16K、16K+；
- OSL：同样分桶，特别关注推理请求重尾；
- 并发与到达过程：平均 QPS 不够，要保留 burst；
- Prefix overlap：共享系统提示词、多轮历史、RAG 文档；
- 模型/adapter/量化组合；
- TTFT 和 TPOT/ITL SLO。

若共置下长 Prefill 并未显著抬高其他请求的 P95/P99 ITL，PD 的第一性收益就不足。

### 6.2 建立每请求成本模型

可先用以下近似做路由：

`remote_TTFT ≈ P_queue + P_compute + KV_transfer + D_admission`

`local_TTFT ≈ D_queue + local_prefill`

但最终目标不能只选较小 TTFT。远端 PD 可能牺牲少量 TTFT，换取所有在途 Decode 的 ITL 改善。更合理的目标是：

`maximize goodput subject to TTFT_SLO and TPOT_SLO`

选择性 PD 的特征至少包括：

- uncached input tokens；
- 目标 D 的 prefix hit tokens；
- P/D 队列和显存水位；
- 预计输出长度；
- P→D 有效带宽与拥塞；
- 当前 Decode batch 的 TBT slack。

### 6.3 推荐上线门槛

在同资源或同成本约束下，只有同时满足以下条件才进入扩大试点：

- P95/P99 TPOT/ITL 明显改善；
- TTFT 增量处于产品可接受范围，或 TTFT SLO attainment 同样改善；
- goodput 而非裸 throughput 有明确提升；
- KV 传输 P99 可控，无频繁 TCP fallback；
- 取消、故障、重试下无持续 KV 泄漏；
- P/D 一侧过载时有 admission、降级和恢复策略；
- 观测能把一次慢请求定位到队列、计算、传输或缓存。

不存在通用的“4K token 一定应该 PD”。4K 可作为初始阈值，但应通过本模型、本链路和真实并发下的交叉点校准。

---

## 7. 推荐实施路线

### 阶段 0：只做观测与建模

- 补齐 TTFT/TPOT/ITL、ISL/OSL、prefix overlap、KV bytes；
- 记录 Prefill 对 Decode iteration 的干扰；
- 计算不同模型的 KV bytes/token；
- 明确 SLO 和成本口径。

**退出条件**：知道瓶颈是否真是 P/D 干扰，而不是低效 kernel、错误 batching 或模型并行。

### 阶段 1：单机 1P1D 验证正确性

- 同节点 NVLink/IPC；
- P/D 同版本、同模型、同 KV dtype 和同 TP；
- 强制 PD 与共置做输出一致性；
- 测正常、取消、超时、P/D 崩溃与重复请求。

**退出条件**：正确性稳定，KV 生命周期无泄漏。

### 阶段 2：跨节点 RDMA

- 先跑 NIXLBench/KVBench 或等价 microbenchmark；
- 再跑真实分页 KV layout；
- 验证 transport、有效带宽、P99、multi-rail；
- 与 TP/EP 流量并发压测。

**退出条件**：跨节点收益仍高于传输和排队成本，且不会静默退化。

### 阶段 3：选择性 PD 与缓存感知路由

- 短请求直达 D，长且未缓存请求走 P；
- D 优先选择或预留 block；
- 加入 prefix hit tokens、P/D load 和网络 cost；
- 校准 token threshold，避免固定经验值。

**退出条件**：混合流量下 goodput 和 SLO attainment 稳定优于全共置与全量 PD。

### 阶段 4：多副本、弹性和分级缓存

- xP:yD、多模型和 workload class 分池；
- 动态 P/D 比例与早拒绝；
- HBM→DRAM→SSD/远端 KV 层级；
- 热前缀复制、故障恢复和滚动升级。

**退出条件**：完成容量模型、故障演练、成本核算和版本兼容矩阵。

---

## 8. 当前开源技术栈如何选择

### vLLM + NIXL

- 适合：已有 vLLM、希望直接 GPU-to-GPU KV 传输；
- 优点：NixlConnector 异步 send/recv，多种 transport；
- 注意：相关能力仍快速演进；需核对模型架构、TP、block size、attention backend、KV dtype 和量化兼容矩阵；
- 文档：[Disaggregated Prefilling](https://docs.vllm.ai/en/latest/features/disagg_prefill/) 与 [NixlConnector Usage Guide](https://docs.vllm.ai/en/stable/features/nixl_connector_usage/)。

### SGLang + Mooncake 或 NIXL

- 适合：SGLang/RadixAttention 体系、长上下文、后续考虑 HiCache；
- 优点：官方支持 Mooncake 和 NIXL；Mooncake 提供高性能传输及向分布式 KV Store 扩展的路径；
- 注意：异构 TP 可能需要 staging buffer；辅助数据可能仍走 TCP；应查看当前版本限制；
- 文档：[SGLang PD Disaggregation](https://docs.sglang.io/docs/advanced_features/pd_disaggregation)。

### NVIDIA Dynamo

- 适合：NVIDIA 集群、需要 Router + NIXL + 动态拓扑的一体化方案；
- 优点：KV-aware routing、PrefillRouter、非阻塞 VRAM 直传、对短请求/高命中请求支持本地 Prefill 的设计；
- 注意：Kubernetes RDMA 资源、权限、UCX transport 和控制面版本；
- 文档：[Dynamo Disaggregated Serving](https://docs.nvidia.com/dynamo/dev/design-docs/disaggregated-serving)。

### llm-d

- 适合：Kubernetes、希望组合 prefix-aware/load-aware routing 与 vLLM/SGLang；
- 优点：将 PD/EPD 拓扑放到统一推理调度控制面，提供生产化部署路径；
- 注意：不同引擎的取消回收、平台支持和 release 验证范围并不完全相同；
- 文档：[llm-d P/D Guide](https://github.com/llm-d/llm-d/tree/main/guides/pd-disaggregation)。

### LMCache

- 适合：除当前请求的 P→D handoff 外，还需要跨请求 Prefix Cache 和多级存储；
- 优点：可组合 NixlConnector 与 LMCache MP，实现传输和复用；
- 注意：优先采用当前推荐的 MP 模式，避免沿用已弃用的 in-process 示例；
- 文档：[LMCache Disaggregated Prefill](https://docs.lmcache.ai/mp/disaggregated_prefill.html)。

### Mooncake

- 适合：KV Cache 中心化、长上下文、多级存储、vLLM/SGLang 集成；
- 优点：Transfer Engine + Mooncake Store + 生产论文；
- 注意：不要把“接入 Transfer Engine”与“完整复现 Mooncake 全局调度和缓存架构”混为一谈；
- 文档：[Mooncake Documentation](https://kvcache-ai.github.io/Mooncake/)。

---

## 9. 设计评审清单

### 工作负载

- [ ] 是否有真实 ISL/OSL/并发/到达 trace，而非均匀随机请求？
- [ ] 是否按业务类型区分 RAG、对话、代码、推理和批处理？
- [ ] 是否知道 prefix overlap 和 uncached input tokens 分布？
- [ ] 是否同时定义 TTFT 与 TPOT/ITL SLO？

### 模型与引擎

- [ ] P/D 模型 revision、tokenizer、chat template、adapter 完全一致？
- [ ] attention backend、KV dtype、block size、TP/PP/EP 有兼容验证？
- [ ] MLA、Mamba、滑动窗口、KV 量化、投机解码有专项测试？
- [ ] 滚动升级期间缓存 namespace 是否隔离？

### 数据面

- [ ] 实际 transport 可观测，能识别 TCP fallback？
- [ ] 记录每请求 payload bytes、有效 GB/s 和 P99 传输时间？
- [ ] 分页 KV 的 kernel/message 数是否受控？
- [ ] 与 TP/EP/NCCL 流量并发压测过？
- [ ] 跨 NUMA、PCIe root complex 和 NIC 拓扑是否合理？

### 调度与容量

- [ ] D 是否先预留 KV 容量，再启动远端 P？
- [ ] 是否支持短请求/高缓存命中请求本地 Prefill？
- [ ] P/D 队列是否有背压、admission 和早拒绝？
- [ ] 是否使用输出长度风险控制，而非只信任 `max_tokens`？
- [ ] P/D 比例能否按 workload class 调整？

### 可靠性

- [ ] P、D、Router 任一崩溃时的状态机清楚？
- [ ] 取消、超时、重试、重复 request_id 是否幂等？
- [ ] KV block、注册内存和传输句柄有 lease/TTL？
- [ ] 传输失败是 fail、重路由还是 D 侧重算？是否可观测？
- [ ] 做过故障注入和长时间泄漏测试？

### 收益

- [ ] 对比采用相同硬件成本、SLO 和容错等级？
- [ ] 看 goodput/SLO attainment，而不只看 tokens/s？
- [ ] 计算了双份模型权重、网络和控制面成本？
- [ ] 有明确回退到共置模式的开关？

---

## 10. 进一步资料

### 官方/生产文档

- [vLLM — Disaggregated Prefilling](https://docs.vllm.ai/en/latest/features/disagg_prefill/)
- [vLLM — NixlConnector Compatibility Matrix](https://docs.vllm.ai/en/stable/features/nixl_connector_compatibility/)
- [SGLang — PD Disaggregation](https://docs.sglang.io/docs/advanced_features/pd_disaggregation)
- [NVIDIA Dynamo — Disaggregated Serving](https://docs.nvidia.com/dynamo/dev/design-docs/disaggregated-serving)
- [llm-d — Disaggregation Architecture](https://github.com/llm-d/llm-d-inference-scheduler/blob/main/docs/disaggregation.md)
- [LMCache — Disaggregated Prefill](https://docs.lmcache.ai/mp/disaggregated_prefill.html)
- [Mooncake Documentation](https://kvcache-ai.github.io/Mooncake/)
- [Ray Serve — Prefill/Decode Disaggregation](https://docs.ray.io/en/latest/serve/llm/architecture/serving-patterns/prefill-decode.html)

### 与 PD 正交但应一起阅读的基础技术

- vLLM / PagedAttention：分页 KV 内存管理与 continuous batching；
- Sarathi-Serve：chunked prefill 与 stall-free scheduling；
- SGLang / RadixAttention：前缀树缓存与复用；
- CacheGen：KV 压缩和流式传输；
- NIXL：跨 GPU、CPU、存储的统一高性能数据移动抽象；
- Prefix-aware / KV-aware routing：缓存局部性与负载的联合调度。

---

## 11. 最终建议

如果目标是近期落地：

1. 先用真实 trace 证明共置系统确有 P/D 干扰；
2. 以 vLLM+NIXL、SGLang+Mooncake/NIXL 或 Dynamo/llm-d 的现成功能做 1P1D；
3. 第一阶段保持同模型、同 TP、同 KV dtype，减少变量；
4. 先解决正确性、取消回收和 RDMA 可观测，再追求动态 P/D；
5. 上线时默认选择性 PD，并保留共置回退；
6. 用 goodput、TTFT/TPOT SLO attainment 和单位有效请求成本作最终决策。

一句话概括：**PD 分离的价值来自“隔离 + 独立规划 + KV 复用”，其成败取决于“传输 + 调度 + 生命周期”，而不只是把两个进程部署到不同 GPU。**
