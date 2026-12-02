---
layout: ../../../layouts/ArticleLayout.astro
title: "PD 分离的新核心：让 KV Cache 可复用、可搬运、可调度"
description: "截至 2026 年 12 月，梳理 PD 分离与 KV Cache 的六层技术：前缀复用、缓存感知路由、异步传输、分层存储、状态兼容与 SLO 评估，并比较 vLLM、SGLang、Dynamo、LMCache、Mooncake 和 UMBP。"
chapter: "02·C"
readingTime: "约 18 分钟"
difficulty: "系统工程进阶"
updated: "2026-12-03"
tags:
  - PD 分离
  - KV Cache
  - Cache-aware Routing
  - NIXL
  - 分层存储
---

> **PD 分离把计算拆成两池；缓存系统决定它们能否高效协作。** 核心问题已经扩展为：哪些状态能够复用、它们在哪里、搬回来是否比重算划算，以及恢复后是否足以继续生成。

本文核查截至 **2026-12-03** 的官方文档、项目与论文，侧重有代表性的技术进展。`latest`、`stable` 和仓库主分支会继续变化；下文标明实验性与研究方案，不把文档出现的能力等同于所有版本默认可用。基础概念见 [PD 分离入门](/learn/pd-disaggregation/)，NVMe 专题见 [UMBP](/learn/umbp/)。

## 1. 为什么关注 Cache，而不只关注 P 和 D

Prefill 处理输入并产生上下文状态；Decode 读取状态，逐步生成输出。分离后可以独立调整两阶段资源，并控制长输入对生成间隔的干扰。vLLM 当前仍将 disaggregated prefilling 标为实验性，强调 TTFT 与尾部 ITL 的独立调优，而非保证裸吞吐提高。[vLLM 功能说明](https://docs.vllm.ai/en/latest/features/disagg_prefill/)

**TTFT** 是首 token 延迟，**ITL** 是相邻输出 token 的间隔，**TPOT** 是请求内的平均生成时间。系统要优化的是同时满足这些目标的 **goodput**，而不是把缓存命中的输入 token 都计入后得到的漂亮吞吐数字。[DistServe，OSDI 2024](https://www.usenix.org/conference/osdi24/presentation/zhong-yinmin)

分离还引入了新成本：P 计算完的 KV 必须让 D 可用。会话再次访问时，如果缓存留在另一台机器，调度器还要在“去找缓存、搬运缓存、重新计算”之间选择。下图将计算、传输和留存分开画出，便于定位瓶颈。

![PD 与缓存的概念架构：路由器选择 Prefill 和 Decode；传输层搬运 KV；CPU 与 NVMe 留存可复用状态，索引维护位置及生命周期。](/images/pd-cache-frontier.svg)

[放大查看架构图](/images/pd-cache-frontier.svg)

## 2. 六层技术，各自解决什么

### 第一层：分页管理与精确前缀复用

**PagedAttention** 把逻辑连续的 KV 映射到物理块，降低碎片与重复存储；它是内存管理基础，不会自动完成跨机器路由或 NVMe 卸载。[PagedAttention 论文](https://arxiv.org/abs/2309.06180)

在此之上，vLLM 的前缀缓存按块及此前上下文构造身份；SGLang 的 **RadixAttention** 用前缀树组织可复用状态。二者关注“已有计算能否再用”。相同文本出现在不同上下文位置时，不能直接认为 KV 相同；模型、LoRA、多模态输入等身份也需匹配。[vLLM 前缀缓存设计](https://docs.vllm.ai/en/stable/design/prefix_caching/)、[SGLang 论文](https://arxiv.org/abs/2312.07104)

### 第二层：缓存感知路由

只做轮询容易把请求发到没有历史状态的节点；只追求最高命中率又会形成热点。Dynamo 的 KV-aware router 将缓存重叠与在途 Prefill、Decode 负载一起计入选择。**路由负责选位置，传输层负责搬字节**，两者不是同一个组件。[Dynamo 路由说明](https://docs.dynamo.nvidia.com/dynamo/knowledge-base/concepts/system-architecture/kv-aware-routing)

工程上可用这个简化判断：比较候选节点的排队、未命中部分计算和必要传输时间。远端命中很多 token，但排队很长或网络拥堵，仍可能输给本地重算。这是成本分析思路，不是统一的生产调度公式。

多模态请求还要区分两种缓存：**视觉编码结果缓存**省去重复的图像编码，**LLM KV Cache**省去重复的上下文计算。Dynamo 的多模态路由把图片身份纳入前缀匹配，再与节点负载共同评分；图片重复并不意味着可以忽略其文本上下文。[多模态 KV 路由](https://github.com/ai-dynamo/dynamo/blob/main/docs/fern/pages/use-cases/multimodal-serving/multimodal-kv-routing.md)

### 第三层：异步 KV 传输

**NIXL** 提供跨 HBM、DRAM 与存储后端的数据传输抽象；**Mooncake Transfer Engine** 是另一条可接入推理引擎的数据通路。它们不负责模型前向计算，且可用传输方式取决于硬件、后端与注册配置。[NIXL 概览](https://docs.nvidia.com/nixl/getting-started/overview/)、[Mooncake 项目](https://github.com/kvcache-ai/Mooncake)

Dynamo 的分离架构支持非阻塞 KV 传输，让 GPU 在搬运期间处理其他工作。但“异步”不表示当前请求可以忽略数据依赖：相关层的状态就绪后，计算才能消费它。[Dynamo 分离架构](https://docs.nvidia.com/dynamo/latest/knowledge-base/concepts/system-architecture/disaggregated-serving)

**Chunked Prefill** 是把输入计算切成小段、改善混批与延迟；**按层/按块传输** 是切分数据搬运、争取与计算重叠。两种粒度需要协同，不能混为一个开关。共置服务应先测好 chunked prefill，再判断是否需要跨节点 PD。[vLLM 调优指南](https://docs.vllm.ai/en/latest/configuration/optimization/)

### 第四层：HBM—DRAM—NVMe 分层留存

GPU 保留活动状态，CPU 或外部存储承接较冷的前缀。SGLang **HiCache** 延伸 Radix 缓存到主机和外部层；2026 年的工程重点进一步涉及 hybrid 模型、辅助状态与 draft 状态的完整恢复。[SGLang HiCache，2026-10-19](https://www.sglang.io/blog/hicache)

**UMBP** 将 HBM、DRAM、SSD 组织为按 key 访问的池，可跨节点通过 MoRI-IO 搬运；**Mooncake Store** 提供共享 KV 对象存储。这里的收益来自更长时间保留可复用状态，并减少重复 Prefill。[MoRI UMBP](https://rocm.github.io/mori/umbp-overview.html)、[Mooncake Store 接入](https://github.com/kvcache-ai/Mooncake/blob/main/docs/source/deployment/integrations/vllm/kv-cache-storage.md)

```text
恢复成本 ≈ 查询 + 存储读取 + 网络/总线搬运 + 等待
缓存值得恢复的条件：恢复成本 < 对缺失前缀重新 Prefill 的成本
```

这是规划模型，不是实测结果。恢复用于后续 GPU 计算的冷状态，与每一步 Attention 都从 SSD 取历史，是两种不同的数据路径。后者对带宽和尾延迟更敏感。

### 第五层：布局、精度与完整状态的兼容

KV 可以传到另一张卡，不代表另一端能正确解释。至少应核对模型 revision、KV dtype、attention backend、block/layout、TP/PP 和投机解码配置。vLLM NIXL 有握手兼容检查；异构 TP、不同 block size、hybrid 模型等组合各有限制，异构 layout 转换仍标为实验性。[NIXL 兼容矩阵](https://docs.vllm.ai/en/stable/features/nixl_connector_compatibility/)

**MLA** 的缓存形态与传统 KV heads 不同，不能照搬 dense 模型的拆头和容量估算。量化也不只是把 BF16 换成 FP8：截至本次核查，NIXL 文档支持 checkpoint 中静态 scale，而未随数据传输的动态 scale 不受支持；inline packed scale 另有支持路径。应按具体格式验证，而非笼统声称“FP8 KV 全部可迁移”。[同一兼容矩阵的量化与 MLA 说明](https://docs.vllm.ai/en/stable/features/nixl_connector_compatibility/)

### 第六层：非前缀复用与生命周期

RAG 文档顺序改变时，精确前缀命中容易下降。LMCache **CacheBlend** 尝试复用非前缀片段，并通过选择性重算处理跨片段依赖；这比精确前缀共享更复杂，需要额外验证生成质量，不能把任意文档 KV 直接拼接。[CacheBlend 文档](https://docs.lmcache.ai/kv_cache_optimizations/cacheblend.html)

同时要处理取消、淘汰、租约与读取失败。NIXL 的重算回退能保住部分请求，但在 Decode 池执行 Prefill 可能伤害其他请求尾延迟。应将回退次数作为异常指标，而非把它当成免费容错。[NIXL 使用指南](https://docs.vllm.ai/en/stable/features/nixl_connector_usage/)

## 3. 项目地图：它们位于不同层

下表是能力定位，不是性能排名；功能能否组合取决于固定版本、模型与后端。

| 项目 | 主要职责 | 选型时首先核对 |
| --- | --- | --- |
| [vLLM](https://docs.vllm.ai/en/latest/features/disagg_prefill/) | 推理引擎、分页/前缀缓存、KV connector | 模型及 connector 兼容性；PD 仍标实验性 |
| [SGLang / HiCache](https://www.sglang.io/blog/hicache) | 推理、Radix 复用、层级缓存及恢复 | 模型所需状态是否全部备份，存储后端与布局 |
| [Dynamo](https://docs.nvidia.com/dynamo/latest/knowledge-base/concepts/system-architecture/disaggregated-serving) | 多 worker 编排、缓存感知路由与分离服务 | 所选推理后端的能力，不只看平台总功能表 |
| [LMCache](https://docs.lmcache.ai/mp/index.html) | 缓存中间层、共享留存与多后端 | 当前文档推荐 MP 独立服务；旧 in-process 文档已标弃用 |
| [Mooncake](https://github.com/kvcache-ai/Mooncake) | Transfer Engine、Store 与缓存相关控制组件 | 区分只接传输与接入共享池，两者解决不同问题 |
| [NIXL](https://docs.nvidia.com/nixl/getting-started/overview/) | 多内存/存储类型的数据搬运抽象 | 实际传输后端、拓扑、注册及失败行为 |
| [MoRI UMBP](https://rocm.github.io/mori/umbp-overview.html) | 可跨节点的分层 KV 池 | 对应引擎接入、池模式、SSD 通路和淘汰策略 |

一个有意义的新变化是 **LMCache MP**：将缓存作为独立服务，由多个 vLLM 实例共享并单独分配 CPU/存储资源。它同时带来服务生命周期和资源隔离问题；“换成 MP”不等于免去兼容验证，当前概览还列有开发分支要求。[MP 架构与前提](https://docs.lmcache.ai/mp/index.html)

## 4. 2026 年值得跟进的研究方向

这些研究解释了“接上缓存之后，下一步优化什么”。性能结论仍受各自实验约束，本页不混排论文倍数。

| 研究与时间 | 核心问题与技术 | 边界 |
| --- | --- | --- |
| [Strata · OSDI 2026](https://www.usenix.org/conference/osdi26/presentation/xie-zhiqiang) | 分离计算与 I/O 布局，扩大有效传输；调度隐藏加载延迟并处理同一冷前缀的并发等待 | 是层级缓存与调度的联合设计，不只扩容 |
| [DirectKV · OSDI 2026](https://www.usenix.org/conference/osdi26/presentation/luo) | 在 GH200/GB200 类 CPU–GPU 互联上，让 GPU kernel 直接访问 CPU 驻留 KV，减少 staging | 依赖 NVLink-C2C 类硬件，不能外推到普通 PCIe/NVMe |
| [EcoServe · OSDI 2026](https://www.usenix.org/conference/osdi26/presentation/du) | 面向普通 GPU 集群，通过部分分离与跨实例协作降低通信依赖 | 提醒我们：完全 PD 并非所有网络条件下的最优解 |
| [Callo · 2026-11 预印本](https://arxiv.org/abs/2611.18459) | 在 cache miss 等待 Prefill 时，用失效 KV 生成投机草稿，随后以正确 KV 验证 | 研究方案；不允许直接把失效状态生成的 token 当最终输出 |

## 5. 适用场景与真实取舍

以下是根据数据路径作出的工程判断，部署前仍需回放真实流量。

| 负载 | 优先试什么 | 主要代价 |
| --- | --- | --- |
| 长输入、高并发、严格流式延迟 | PD + 高效传输 + 双阶段独立容量规划 | 网络、控制面和状态生命周期复杂度 |
| 多轮 Agent、长文档重复访问 | 前缀复用 + 路由 + 分层留存 | 缓存写放大、恢复等待与容量成本 |
| 短请求、低并发或普通网络 | 共置 + chunked prefill，作为 PD 对照 | 长输入仍可能影响生成间隔 |
| RAG 文档重排 | 先优化 prompt 稳定前缀，再评估 CacheBlend | 非前缀复用需额外质量验证 |
| MLA / hybrid / 投机解码 | 先核实完整状态和兼容矩阵 | “token 命中”可能不足以恢复执行 |

## 6. 怎样做一次可信的评估

建议按 **共置基线 → 前缀缓存 → 缓存路由 → PD → 外部缓存** 逐项增加能力。保持模型、GPU 总量、输入/输出分布与 SLO 一致；同时回放冷缓存、热缓存、突发流量和多轮间隔，才能识别收益来自哪里。

| 必测项 | 要回答的问题 |
| --- | --- |
| TTFT、TPOT、P95/P99 ITL、SLO 达标率 | 首字更快是否换来了生成卡顿？ |
| Goodput / GPU、总服务成本 | 同样延迟目标下，多服务了多少请求？ |
| 按 token 统计的各层命中、复用长度 | 命中的是几百还是几万 token，来自 HBM 还是 SSD？ |
| 实际计算输入 token、有效输入 token、输出 token 分开报 | “吞吐提高”有多少来自计入了跳过计算的缓存 token？ |
| KV 字节数、读取/传输尾延迟、NIC/PCIe 占用 | 限制来自容量、带宽还是排队？ |
| 重算回退、淘汰、取消后残留、质量回归 | 性能改善是否保持正确性与资源可回收？ |

所有图表都应注明模型 revision、精度、KV 格式、并行拓扑、引擎/connector 版本、缓存容量、网络与测量窗口。已有吞吐榜无法替代这些条件；**PD 和缓存栈目前更适合用同机、同流量、同 SLO 的对照实验来选型。**

继续阅读：[UMBP 与 NVMe](/learn/umbp/)、[模型并行与通信](/learn/parallelism/)、[闲时 GPU 工作流](/learn/idle-gpu-workflows/)。
