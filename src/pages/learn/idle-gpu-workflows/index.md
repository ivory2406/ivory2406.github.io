---
layout: ../../../layouts/ArticleLayout.astro
title: "闲时 GPU 工作流：让 CPU 管数据，让 GPU 专心跑 batch"
description: "从视频清洗、ASR 和批量打标出发，理解 Ray Data、KubeRay 与队列调度的分工，梳理字节跳动实践、HAI Platform 与 DeepSeek 开源项目的边界。"
chapter: "08"
readingTime: "约 18 分钟"
difficulty: "从架构到落地"
updated: "2026-12-02"
tags:
  - Ray Data
  - GPU 利用率
  - 多模态数据
  - Kueue
  - Workflow
---

> **闲时任务适合拆成 CPU 准备 → GPU 批量计算 → CPU 落盘三段。** 再用队列控制它何时获得资源、在线业务忙时何时退出。组 batch、工作流编排与集群抢占分别解决不同层的问题。

本文的 WF 指 workflow，即工作流。资料核对日期为 2026-12-02；文中架构和验收方案为工程建议，不代表本地已部署或已经测得利用率提升。

## 1. “闲时”为什么不只是晚上跑脚本

适合闲时执行的工作通常允许延迟、可拆分、可重试，并且能保存进度。例如清洗历史视频、抽取 embedding、批量 ASR、离线字幕对齐、模型评测、数据质量打分。它们可以消化在线服务暂时用不到的算力。

但“GPU 利用率低”不等于“GPU 可以借走”。在线模型可能仍占据显存，下一批请求随时会到；显存、显存带宽、PCIe、CPU 解码和网络也可能已接近瓶颈。闲时策略应依据可回收资源和在线延迟余量，而不是只看一个 GPU utilization 数字。

| 工作 | CPU 常见职责 | GPU 常见职责 | 闲时执行条件 |
| --- | --- | --- | --- |
| 视频清洗与打标 | 下载、解码、切片、封装 | 检测、caption、质量评分 | 片段有稳定 ID，可跳过已完成项 |
| 音频数据处理 | 重采样、切段、结果合并 | ASR、分离、声学 embedding | 允许延迟，可独立重试音频段 |
| RAG 数据入库 | 解析文档、切块、上传 | 批量 embedding、重排评测 | 索引版本可追踪 |
| 模型评测 | 准备样本、统计指标 | 推理与生成 | 无实时响应要求，可恢复进度 |

这是一种可参考的分工，不要求所有解码都用 CPU：如果 GPU 解码带来的收益更大，也可以单独建模该阶段的资源需求。

## 2. 先分清三层调度

| 层次 | 回答的问题 | 可参考的组件 |
| --- | --- | --- |
| 工作流层 | 先做什么、失败重试什么、进度存在哪里 | Argo Workflows，或已有的持久任务平台 |
| 数据执行层 | 如何分片、并发处理、组成 batch、传递中间结果 | Ray Core / Ray Data；服务请求可用 Ray Serve |
| 集群资源层 | 何时允许作业启动、占多少卡、谁优先、何时抢占 | Kubernetes、KubeRay、Kueue |

Argo Workflows 面向 Kubernetes 容器任务的步骤与 DAG 编排；Ray Data 面向数据流和 CPU/GPU 算子；Kueue 处理作业准入、配额与抢占。这些能力可以组合，不需要把每个数据样本都变成一个 Kubernetes Pod。[Argo Workflows](https://argo-workflows.readthedocs.io/en/latest/)、[Ray Data](https://docs.ray.io/en/latest/data/index.html)、[Kueue 概览](https://kueue.sigs.k8s.io/docs/overview/)

注意历史名称：旧的实验性 **Ray Workflows** 库已被弃用；“用 Ray 做工作流”不应自动理解为采用旧的 `ray.workflow`。新方案可让持久工作流引擎负责业务状态，Ray 负责可恢复的数据计算。[Anyscale 弃用公告](https://docs.anyscale.com/release-notes/platform/2025)

## 3. 一张图看懂推荐架构

![闲时 GPU 工作流分三层：编排与持久进度、CPU 预处理到 GPU batch 再到 CPU 上传的数据通路、在线优先的集群准入和回收。](/images/idle-gpu-workflows.svg)

[放大查看架构图（SVG）](/images/idle-gpu-workflows.svg)

以视频打标为例，建议把下面这条链路作为最小试点：

1. **CPU 预处理**：从对象存储读取视频，校验、解码、切片，生成带样本 ID 的输入；限制预取量。
2. **有界等待区**：按模型版本、输入形状、分辨率或时长分桶，避免无限堆积解码后的大张量。
3. **GPU 批量推理**：只做搬入显存、模型计算和必要的结果搬出；把输出交给 CPU 阶段。
4. **CPU 后处理与上传**：编码结果、上传文件、更新 manifest；失败时只重试尚未确认的项。
5. **资源回收**：没有可运行批次或收到回收信号时，停止派发、保存进度，释放相应执行器及集群资源。

这里的对象存储是持久数据层，Ray Object Store 是运行期数据交换层。不能把可被节点故障影响的中间对象，当成整个工作流的永久检查点。

### 只在 GPU 阶段申请 GPU，具体意味着什么

Ray 的 `num_gpus` 等参数是**逻辑资源请求**，主要用于准入和调度；设置小数 GPU 不等于自动获得显存或算力的硬隔离。`num_gpus=0` 表示不申请 GPU，也不保证任务一定落到 CPU 专用机器。若要求上传只在 CPU 节点运行，需要用节点标签、资源约束或独立 worker group 明确放置。[Ray 资源模型](https://docs.ray.io/en/latest/ray-core/scheduling/resources.html)

| GPU 执行方式 | 优点 | 资源释放边界 |
| --- | --- | --- |
| 短生命周期 GPU task | 任务完成后归还逻辑资源，易于回收 | 频繁加载模型和初始化可能抵消收益 |
| 常驻 GPU actor / actor pool | 模型加载一次，多批复用 | actor 存活期间保留申请的 GPU；两次调用之间空闲也不自动释放 |

因此，把上传写在 GPU actor 的 `__call__` 末尾，即使使用异步 I/O，也仍可能让 GPU 资源被占着。应把上传拆出去；若需要把卡归还给其他作业，还要缩减或终止 GPU actor，并按部署方式回收 GPU worker Pod。Ray 的逻辑 GPU 释放与 Kubernetes 的设备分配释放是两个层次。[Ray actor 资源定义](https://docs.ray.io/en/master/_modules/ray/actor.html)、[KubeRay 自动扩缩容](https://docs.ray.io/en/latest/cluster/kubernetes/user-guides/configuring-autoscaling.html)

## 4. batch 提升利用率，也有边界

集群调度器把多个任务放到一台机器，不会自动把它们合并成一次模型前向。**真正的 batch 需要模型执行层把兼容样本拼起来计算。**

离线数据集可使用 Ray Data 的 `map_batches`：函数对应无状态 task，可调用类对应有状态 actor，后者适合复用模型。在线或按请求提交的模型服务可考虑 Ray Serve 的动态 batching，用 batch 大小和最长等待时间平衡吞吐与延迟。[Ray Data API](https://docs.ray.io/en/latest/data/api/doc/ray.data.Dataset.map_batches.html)、[Ray Serve batching](https://docs.ray.io/en/latest/serve/advanced-guides/dyn-req-batch.html)

实际配置建议从三个预算出发：

- **显存预算**：权重、激活、KV 或其他中间状态共同决定上限；按帧数、像素或 token 数估算比只按样本条数更稳妥。
- **等待预算**：低流量下，等满大 batch 会让样本空等；设置最长等待，尾批允许不足额提交。
- **回收预算**：单批时间过长会拖慢在线资源回收；优先让任务在可接受的时间内到达安全边界。

这一组预算是设计方法，不保证 batch 越大越好。变长视频需要分桶，过度 padding、CPU 组批、跨节点传输和 GPU OOM 都可能吞掉收益。Ray Data 也提醒，大 GPU batch 会同时增大主机 heap 的压力。[Ray Data 内存指南](https://docs.ray.io/en/latest/data/how-to-avoid-ooms.html)

## 5. 字节跳动与 DeepSeek：哪些确实可参考

### 字节跳动的 Ray 多模态实践

用户提到的材料可以对应到字节技术团队的《字节跳动基于 Ray 的大规模多模态数据处理框架》，源自 Ray Summit 2024。文中介绍 Audio/Video pipeline：用 node 表示算子、flow 表示连接，以 YAML 组装 DAG；从 Ray Core 迁移部分能力到 Ray Data，并讨论可抢占 Kubernetes 资源上的可靠运行。它是有明确来源的架构实践；这份材料本身不能证明整套内部平台已作为独立产品开源。[字节技术团队原文](https://developer.volcengine.com/articles/7599494159347761198)

可以借鉴的方向是：把业务算子与底层资源分开，数据分片和流动交给执行层，恢复与持久进度作为独立工程问题处理。不要把讲座中的内部平台、Ray Data 和其他多模态训练框架混为一套产品。

### 与 DeepSeek 相关的名字要分开看

截至上述日期，查阅 DeepSeek 官方 GitHub 组织及其 3FS、DeepInfer 等项目，**未找到可以直接认定为“DeepSeek 官方通用闲时 GPU 工作流框架”的项目**。这只是公开检索的边界，不说明其内部没有相关系统。[DeepSeek 官方组织](https://github.com/deepseek-ai)

| 项目 | 已确认定位 | 对本问题的作用 |
| --- | --- | --- |
| DeepSeek 3FS | 面向 AI 训练与推理的分布式文件系统 | 数据与结果存储，不负责通用 DAG 或 GPU 抢占 |
| DeepInfer | DeepSeek 模型的高性能推理框架 | 推理执行参考，不等同通用闲时任务平台 |
| HAI Platform | **幻方 AI / HFAiLab** 开源的训练平台 | 更贴近任务级分时调度、打断与恢复的研究目标 |

来源：[3FS](https://github.com/deepseek-ai/3FS)、[DeepInfer](https://github.com/deepseek-ai/DeepInfer)、[HAI Platform 官方文档](https://hfailab.github.io/hai-platform/)。

HAI Platform 值得研究，但应准确注明发布主体。其恢复流程要求任务配合处理打断信号、保存 checkpoint、通知平台并从 checkpoint 继续；不能假设任意脚本都可无损抢占。采用前还需评估依赖、维护情况和团队现有基础设施。[HAI 分时调度说明](https://hfailab.github.io/hai-platform/start/hai_intro.html)

## 6. 在线业务优先，闲时任务如何让路

Kueue 与 KubeRay 的官方示例支持按优先级准入和抢占 RayJob；被抢占作业的 Pod 可能被删除。它决定资源何时交还，不替应用自动保存所有未落盘结果。[RayJob + Kueue 示例](https://docs.ray.io/en/latest/cluster/kubernetes/examples/rayjob-kueue-priority-scheduling.html)

建议采用如下状态流，属于可参考实现方案：

```text
QUEUED → ADMITTED → RUNNING → COMMITTED
                      ↓ 收到回收要求
                 DRAIN / CHECKPOINT
                      ↓
                    QUEUED
```

在线流量升高时，先停止新增低优批次，让短批自然结束；到了回收期限再终止剩余执行器。若环境可能直接抢占，应依靠重放与检查点恢复，而不能仅依赖优雅退出通知。

结果提交建议使用稳定键，例如 `样本 ID + 模型 revision + 算子版本`。先写结果再确认完成，重复执行应识别已有结果；多个 worker 重试时需要防止相互覆盖。网络失败可能发生在“上传成功、确认失败”之间，因此 exactly-once 不能靠一句“自动重试”获得。

这类架构最适合有长期积压、分片独立且可重跑的批处理。它的代价是额外的数据搬运、队列与状态管理、模型冷启动，以及抢占后的重复工作。要求极低延迟或无法保存进度的任务，应保留稳定资源。

## 7. 先用一条流水线验收

建议从“视频切段 → GPU 打标 → CPU 上传 manifest”开始，先做单节点功能验证，再扩到 CPU/GPU 分离，最后加入低优先级和抢占。

| 目标 | 观察指标 | 通过条件 |
| --- | --- | --- |
| GPU 少等数据 | GPU 批次间空隙、预处理队列、H2D 时间 | 输入准备与 GPU 计算能稳定衔接 |
| 上传不拖住 GPU | GPU actor 调用时间、CPU 上传队列 | GPU 结果交出后可接下一批 |
| 真正释放资源 | actor 数、Pod 数、可分配 GPU 数 | 业务回收要求后，在约定时间内归还 |
| 不伤在线服务 | P95/P99 延迟、拒绝率、SLO 达标率 | 高峰回放不突破约定阈值 |
| 重试后数据正确 | 重复结果、漏项、版本混用、重算比例 | 抢占后可完成，manifest 可追溯 |
| 成本确有改善 | 每千样本成本、总工时、存储与网络量 | 把冷启动和重算计入后仍有收益 |

上线前至少执行一次 worker 删除、一次上传失败和一次在线突发流量回放。先验证“可以安全让路”，再扩大闲时容量。

继续阅读：[SeaweedFS](/learn/seaweedfs/)理解这条链路的持久存储；[UMBP](/learn/umbp/)理解另一类“用存储减少 GPU 重算”的设计；[TP / DP / EP](/learn/parallelism/)理解批处理与模型并行的区别。
