---
layout: ../../../layouts/ArticleLayout.astro
title: "视频生成模型地图：开放权重、流式生成与最新榜单"
description: "核查 Wan、LTX、MiniMax H3、MAGI、LongCat 与 TaoMate 的开放范围，区分视频生成赛道，并保留 AA 榜单的版本、置信区间和评测边界。"
chapter: "12"
readingTime: "约 18 分钟"
difficulty: "模型选型与工程"
updated: "2026-12-03"
tags:
  - Video Generation
  - Open Weights
  - Audio-Video
  - Streaming
  - Leaderboard
---

> **视频模型要同时看生成能力、开放范围和部署成本。** 榜单上的最新商业型号、可下载的权重，以及本机能够复现的完整流水线，可能是三个不同的对象。

资料核查日期：**2026-12-03**。本文是有来源的选型快照，不是本地模型实测，也不是覆盖所有模型的目录。先读[自回归与 Diffusion](/learn/ar-vs-diffusion/)可以建立生成原理的直觉；[实时流式模型地图](/learn/streaming-models-landscape/)讨论语音与多模态交互。

**12 月 12 日更新**　[视频生成基模 Top 10](/learn/video-models-top10/) 收录新一期文生、图生与调用热度榜，并解释 Elo 排名和 Seedance 新版本。本文保留 12 月 3 日的原始快照。

## 1. 先分清五类任务

| 任务 | 输入与目标 | 首先检查什么 |
| --- | --- | --- |
| T2V：文生视频 | 文本描述变成一段画面 | 指令遵循、运动、时序一致性 |
| I2V：图生视频 | 给定首帧，生成后续运动 | 主体保真、镜头控制、首帧衔接 |
| 音视频联合生成 | 同时产生画面、对白、音效 | 音画同步、语音质量、声音可控性 |
| 参考、控制与编辑 | 参考图/视频、首尾帧、动作或原片约束 | 可控范围、身份一致性、未编辑区域保留 |
| 流式视频生成 | 分块产生可播放片段；中途更新条件需另行核实 | 首块延迟、持续速度、跨块漂移 |

这些维度会重叠。例如，一个模型可以同时支持 T2V 与 I2V，却没有音频输出；支持长视频续写，也不自动意味着可以低延迟直播。下面的概念图以因果分块 Diffusion 展示流式路径，各模型的编码器、去噪器与音频分支不同。

![视频生成架构：条件经过编码进入生成主干；整段生成等待片段完成，流式生成按块提交并保留历史 KV；输出再经过视频与音频解码。](/images/video-models-landscape.svg)

[放大查看架构图（SVG）](/images/video-models-landscape.svg)

## 2. 当前值得跟踪的开放模型

表中“开放”指已能找到官方代码或权重。**社区许可与 Apache/MIT 不是同一种许可；公开推理代码也不代表训练数据、训练流程和所有产品组件均开放。** 许可名称用于定位原文，部署时应按选定 checkpoint 与其依赖分别核对。

| 模型 / 可获取版本 | 主要用途 | 开放范围与边界 |
| --- | --- | --- |
| **Wan 2.2**：T2V-A14B、I2V-A14B、TI2V-5B | 通用文生/图生视频；5B 与 MoE 路线提供不同部署选择 | 官方代码和权重，Apache-2.0；不要将后续商业 Wan 版本的能力直接套给 2.2。[仓库](https://github.com/Wan-Video/Wan2.2) |
| **Wan-Animate-2** | 角色动作与表情驱动、角色替换 | 2026-08-07 发布 Base、Distillation 权重与推理脚本；Apache-2.0。它是角色动画专用路线。[仓库](https://github.com/Wan-Video/Wan-Animate-2) |
| **HunyuanVideo-1.5** | 8.3B 的 T2V/I2V、LoRA 与推理优化研究 | 代码、权重和训练脚本可获取；权重为 Tencent Hunyuan Community License。官方仍维护这一基础版本，不能因发布日期较早而漏掉。[代码](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5)、[模型卡](https://huggingface.co/tencent/HunyuanVideo-1.5) |
| **LTX-2.5** | 文本/图像条件音视频、多镜头与可控生成 | 2026-08-11 更新；提供 22B dev 和 distilled 权重，采用 LTX-2.x Community License。官方桌面版区分本地 Fast 与仅 API 的 Pro。[发布入口](https://github.com/Lightricks/LTX-Video)、[模型卡](https://huggingface.co/Lightricks/LTX-2.5)、[产品对应](https://github.com/Lightricks/LTX-Desktop) |
| **MiniMax H3 Base**：FL2VA / Ref2VA | 文本、首尾帧或多模态参考生成音视频 | 代码与基础权重可获取，MiniMax H3 Community License；本地基础输出为 768p，完整 2K 工作流仍包含官方 API 组件。[模型卡与开放边界](https://huggingface.co/MiniMaxAI/MiniMax-H3) |
| **MAGI-2 Preview** | MoE 音视频生成，T2V/I2V | 已发布推理代码与 Apache-2.0 权重；114B 总参数、每 token 激活 6B。**Preview 与榜单上的正式 MAGI-2 必须分开记录。** [代码](https://github.com/SandAI-org/MAGI-2-preview)、[权重](https://huggingface.co/sand-ai/MAGI-2-preview) |
| **LongCat-Video / Avatar-1.6** | 通用长视频续写；音频驱动的人物视频 | 通用模型与 Avatar 是不同 checkpoint。Avatar-1.6 于 2026-11-15 发布，权重明确为 MIT；重点改善口型、表现力与长视频误差积累。[仓库](https://github.com/meituan-longcat/LongCat-Video)、[1.6 模型卡](https://huggingface.co/meituan-longcat/LongCat-Video-Avatar-1.6) |
| **TaoMate-H3 / R1 / Taomate-F1** | 基于 H3 的三步分块音视频生成、参考与首尾帧控制 | 代码和适配器可获取；F1 最新权重为 **2026-12-01**，需另外下载 H3 底座，权重使用 MiniMax H3 Community License。[仓库](https://github.com/TaoLiveAIGC/TaoMate-H3)、[F1 权重](https://huggingface.co/TaoLiveAIGC/TaoMate-H3-FL2VA) |

**Wan 3.0 出现在榜单，不等于 Wan 3.0 权重已经开放。** 本次在 [Wan 官方 GitHub 组织](https://github.com/Wan-Video)核实到的是 2.1、2.2、Animate-2 等开放项目；在取得对应新版本官方权重地址前，应把榜单中的商业服务与上述本地模型分列。

开放模型的优势是可部署、可研究和可做领域适配；代价是自己承担依赖、硬件、质量回归与升级。对无需定制的低频任务，API 往往更易试用；是否更省钱仍取决于利用率与实际成功率，不能仅凭每秒 GPU 租价判断。

## 3. 流式生成的新重点：分块、蒸馏与缓存

传统整段生成通常多次更新整段视频的 latent，用户等待完整片段。因果分块路线把时间轴分成块：先产出前一块，再以历史状态生成下一块，通常联合优化去噪成本、历史复用、解码与播放。

| 流式路线 | 已公开的实现 | 重点与边界 |
| --- | --- | --- |
| **MAGI-1 / 1.1** | 分块自回归 Diffusion；官方于 2026-06-17 发布 1.1 的 24B 原始、蒸馏与量化权重 | 块内去噪、块间因果注意力与流水执行；可以逐块调整提示。它与 MAGI-2 Preview 是不同代际与实现。[官方仓库](https://github.com/SandAI-org/MAGI-1) |
| **Self Forcing** | 训练和推理代码、公开 checkpoint，基于 Wan2.1-1.3B | 在训练中模拟带 KV cache 的自回归 rollout，缓解训练与推理分布差异；是理解后续流式研究的基础，不把 2025 的结果当作当前总榜。[官方仓库](https://github.com/guandeh17/Self-Forcing) |
| **LongLive 2.0 / Agentic LongLive** | 2.0 提供训练、蒸馏、推理及权重入口；2026-11-24 又发布 Agentic 系统 | 2.0 关注量化 KV、并行与异步解码；Agentic 让独立的 LLM 记忆模块辅助长故事一致性。后者增加系统组件与资源需求。[2.0 实现](https://github.com/NVlabs/LongLive/tree/main/LongLive2.0)、[最新项目](https://github.com/NVlabs/LongLive) |
| **TaoMate-H3 / R1 / F1** | H3 底座上的三步适配器；F1 于 2026-12-01 更新 | 音视频历史 KV、参考条件与首尾帧约束；各路径对音频的依赖不同。[官方仓库](https://github.com/TaoLiveAIGC/TaoMate-H3) |

TaoMate 是近期可核查的例子：每个 chunk 使用三步去噪，保留 clean audiovisual KV，并用相应的 opening / continuation 适配器处理起始与续写。F1 的首尾帧模式还要在指定时长内达到终点约束。[TaoMate 实现说明](https://github.com/TaoLiveAIGC/TaoMate-H3)

但其不同路径不能混为一谈：官方 README 说明 **Ref2AV 联合生成音视频；T2AV 与 FL2AV 会准备基础模型音频作为引导**。F1 公开示例使用八张 GPU，输出最终视频文件。三步与低 chunk 延迟说明了加速机制，并不足以证明任意单卡、浏览器或网络环境都能端到端实时运行。[F1 运行示例](https://huggingface.co/TaoLiveAIGC/TaoMate-H3-FL2VA)

视频中的两种 cache 也应区分：

| 缓存 | 复用什么 | 主要代价 |
| --- | --- | --- |
| 因果分块的历史 KV | 已完成片段在约定注意力结构中的状态 | 历史增长、窗口截断、跨块一致性；有效性依赖模型设计 |
| Diffusion feature cache | 相邻去噪步中近似相似的中间特征 | 节省主干计算，同时可能引入质量偏差 |

例如 HunyuanVideo-1.5 明确提供 DeepCache、TeaCache、TaylorCache 开关。这类 feature cache 与 LLM 的相同前缀 KV 复用不是同一机制，应对动作突变、快速镜头、细小文字分别做质量回归。[官方推理配置](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5)

## 4. 最新榜单快照：先固定赛道

以下摘录 **2026-12-03 获取的 Artificial Analysis 页面**。版本均为 **AA-Video v2.1、Overall、With Audio、All**；表里的排名是各自总榜位置，**不是开放模型子榜名次**。这里只展示头部和几个可部署候选，省略的名次并不表示不存在。

AA 当前由经过验证的评测人员做盲评，使用成对偏好估计 Elo。T2V、I2V、有声、无声和视频编辑各有独立分数池，因此不同池的 1100 分不可直接比较。榜单测的是具体服务端点的结果，本地同名权重的推理配置未必相同。[官方方法](https://artificialanalysis.ai/methodology/video)

### 文生视频＋音频：AA-Video-T2V v2.1

| 总榜位置 | 模型 / 端点 | Elo 与 95% 区间 | Samples |
| --- | --- | --- | --- |
| 1 | Utopai X | 1175 ± 12 | 8,758 |
| 2 | Wan 3.0 | 1175 ± 12 | 9,376 |
| 3 | MiniMax H3（768p） | 1164 ± 12 | 9,561 |
| 5 | Dreamina Seedance 2.5 | 1154 ± 12 | 9,440 |
| 23 | MAGI-2 Preview | 1042 ± 12 | 8,929 |
| 33 | LTX-2.5 Fast | 939 ± 13 | 6,475 |

来源：[AA T2V 实时榜](https://artificialanalysis.ai/video/leaderboard/text-to-video)。页面同时标注 MiniMax H3（768p）领先其 **Open weights** 分类；这是该榜该赛道的判断，不代表所有公开视频任务的冠军。

### 图生视频＋音频：AA-Video-I2V v2.1

| 总榜位置 | 模型 / 端点 | Elo 与 95% 区间 | Samples |
| --- | --- | --- | --- |
| 1 | MAGI-2 | 1163 ± 14 | 6,124 |
| 2 | Dreamina Seedance 2.5 | 1161 ± 13 | 7,581 |
| 3 | Utopai X | 1149 ± 13 | 7,967 |
| 7 | MiniMax H3（768p） | 1135 ± 13 | 7,551 |
| 31 | MAGI-2 Preview | 968 ± 14 | 4,976 |
| 37 | LTX-2.5 Fast | 916 ± 14 | 5,780 |

来源：[AA I2V 实时榜](https://artificialanalysis.ai/video/leaderboard/image-to-video)。正式 MAGI-2 与 Preview 的位置差异尤其说明：不能把商业端点的成绩贴到开放 checkpoint 上。相邻模型的区间大量重叠，也不应将一两分差距宣传为稳定优势。

**Samples 保留网站字段名，不把它改写成独立用户数。** 页面会持续更新，精确复核时以页面当时显示的版本、过滤条件和区间为准。开放权重筛选仍需结合模型卡：榜单分类本身不能替代许可与下载地址核验。

## 5. VBench 能回答另一类问题

人类偏好榜适合判断整体观感；VBench 的分维度评估帮助定位质量与语义问题，VBench-2.0 进一步关注物理、常识等内在一致性。它和 AA Elo 没有可互换的量纲。[VBench 官方说明](https://github.com/Vchitect/VBench)

VBench 官方支持团队代生成与评测、提交者生成后团队评测、以及提交者自行评测三种提交方式。对比时要看**谁生成、谁评测、用哪个版本与采样配置**。[提交口径](https://github.com/Vchitect/VBench/blob/master/VBench-2.0/README-FAQ.md)

本次未从动态 [VBench 实时榜](https://huggingface.co/spaces/Vchitect/VBench_Leaderboard)取得可可靠核对的完整数值表，因此不复制旧论文分数冒充当前排名。选型时可把它作为第二入口，同时保留维度分数；不要将 VBench 与 Elo 平均成一个自制“综合冠军”。

## 6. 部署成本：先锁住可复现配置

显存数字必须附带分辨率、帧数、精度、卸载策略与 GPU 数量。参数更少或激活参数更少，不保证完整服务占用更小：文本编码器、VAE、refiner、中间激活和传输缓冲都要算。

两个官方例子说明了配置的影响：

- **HunyuanVideo-1.5** 的 480p I2V 蒸馏模型推荐 8 或 12 步；原始模型与蒸馏模型的采样配置不同。应固定输出帧数后测量端到端延迟，不能只按采样步数的比例推算整条流水线的加速。[推理说明](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5)
- **MAGI-2 Preview** 官方参考实现要求八张 NVIDIA Hopper GPU，采用 Preview 与 refiner 两阶段，当前仅支持 10 秒片段；公开配置的完整权重约 307 GB。它适合有集群资源的复现，不应因“每 token 激活 6B”就按 6B 模型估算部署成本。[参考实现](https://github.com/SandAI-org/MAGI-2-preview)

建议为自己的工作负载统一记录：

```text
模型 checkpoint + 代码 commit + 依赖版本
任务：T2V / I2V / 参考 / 编辑；是否音频；是否 prompt 改写
分辨率、时长、FPS、seed、采样步数、CFG、精度、cache 开关
GPU 型号/数量、峰值显存、CPU 内存、预热方式、并发
首块可播放时间、总耗时、播放卡顿、成功率、成本
```

对流式输出额外报告 `RTF = 生成耗时 ÷ 输出媒体时长`。长期连续播放要求稳态生成速度至少跟上播放；工程上宜让 RTF 小于 1，留出抖动余量，同时检查首块等待、网络和缓存增长。离线批量生成则更关注单位时间的可用成片数；总 FPS 高但失败重试很多，实际成本仍可能很高。

**首块延迟、持续 FPS、长程漂移是三项独立指标**：第一项决定多久看到画面，第二项决定能否跟上播放，第三项决定人物和场景在几分钟后是否还一致。流式系统应在中途改变提示、重新访问旧场景、缓存窗口满后继续生成这三种条件下验收，而不只播放一段预热后的短 demo。

## 7. 怎样选第一轮候选

以下是基于上述能力与开放范围的工程建议，仍需用自己的素材验证：

| 目标 | 可优先验证的候选 | 验收重点 |
| --- | --- | --- |
| 通用本地 T2V/I2V、LoRA 工作流 | Wan 2.2、HunyuanVideo-1.5 | 主体稳定、训练工具、吞吐与显存 |
| 本地音视频联合创作 | LTX-2.5、MiniMax H3 Base | 语音与音画同步、完整本地路径、许可 |
| 集群上的大模型研究 | MAGI-2 Preview | 版本对应、两阶段成本、复现质量 |
| 角色动作与人物口播 | Wan-Animate-2、LongCat Avatar-1.6 | 身份、口型、长视频漂移 |
| 分块流式与互动研究 | TaoMate-H3 / R1 / F1 | 首块、条件更新、音频前置依赖、KV 生命周期 |

离线生成可以结合[闲时 GPU 工作流](/learn/idle-gpu-workflows/)拆分 CPU 准备、GPU 执行与结果上传；缓存技术的基础则可接着看 [PD 与 KV Cache 技术进展](/learn/pd-cache-frontier/)。视频系统同样需要缓存管理，但复用语义和质量边界要按自己的模型重新验证。

## 8. 持续更新的原始入口

**部署案例补充 · 2026-12-10：** [LocAvatar 与 Vidu S3 NVFP4 的加速优化](/learn/avatar-acceleration/)进一步拆解数字人主干、Refiner、VAE 和超分，比较低精度计算与多卡流水线；该案例有独立的版本和性能口径，不改变本文 2026-12-03 的榜单快照。

- [AA 视频评测方法](https://artificialanalysis.ai/methodology/video)、[T2V 榜](https://artificialanalysis.ai/video/leaderboard/text-to-video)、[I2V 榜](https://artificialanalysis.ai/video/leaderboard/image-to-video)：版本、过滤器与置信区间。
- [VBench](https://github.com/Vchitect/VBench)：维度定义、评测与提交方式。
- [Wan 官方组织](https://github.com/Wan-Video)、[HunyuanVideo-1.5](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5)：基础模型与专用分支。
- [LTX-2.5 权重](https://huggingface.co/Lightricks/LTX-2.5)、[MiniMax H3 权重](https://huggingface.co/MiniMaxAI/MiniMax-H3)、[MAGI-2 Preview 权重](https://huggingface.co/sand-ai/MAGI-2-preview)：具体 checkpoint 与开放范围。
- [LongCat-Video](https://github.com/meituan-longcat/LongCat-Video)、[TaoMate-H3](https://github.com/TaoLiveAIGC/TaoMate-H3)：长视频、人物与流式进展。
