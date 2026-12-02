---
layout: ../../../layouts/ArticleLayout.astro
title: "流式模型选型：开放权重、全双工与最新语音榜单"
description: "截至 2026-12-03，核查 Sophon、MiniCPM-o、PersonaPlex、DuplexOmni、Ming 与 Qwen 的开放范围，并用可追溯榜单区分语音推理、交互与任务能力。"
chapter: "11"
readingTime: "约 16 分钟"
difficulty: "模型地图与选型"
updated: "2026-12-03"
tags:
  - Streaming
  - Full Duplex
  - Open Weights
  - Speech Benchmark
---

> **最新 API、最新开放权重、最自然的对话、最高的推理分数，是四个不同问题。** 先确认能否部署、能否持续听说，再比较与你的任务相同的评测。

本文沿用[语音交互基础](/learn/voice-interaction/)的语境，重点覆盖实时语音与流式多模态。**资料核查与榜单读取日期均为 2026-12-03**，这是可核验的代表性模型地图，不是所有模型的完整清单。榜单按当时页面留存为静态快照，后续成绩可能变化。

## 1. 先分清四种“流式”

| 能力 | 数据怎样流动 | 不能由此推断 |
| --- | --- | --- |
| 流式输出 | 回复文字或声音分块返回 | 模型说话时仍在理解新输入 |
| 流式输入 | 持续处理音频或视频帧 | 已具备自然接话与打断能力 |
| 全双工交互 | 输入与输出并行，后续输入可以改变回应 | 推理、工具调用一定正确 |
| 流式视频生成 | 持续合成新的画面 | 具备语音对话或视频理解能力 |

例如，看着摄像头回答问题属于**实时视频理解**；连续生成游戏画面属于**视频生成**。本文讨论前者，后者见[视频生成模型与榜单](/learn/video-models-landscape/)。文本接口启用 `stream=true` 也不等于模型具备全双工。

[![流式交互功能架构：声音与视频持续输入，交互模型与分块语音输出形成实时环路；后台推理和工具异步返回，模型状态与播放状态分别管理。](/images/streaming-models-landscape.svg)](/images/streaming-models-landscape.svg)

图为功能概念图，可点击放大。不同模型会合并或拆分这些模块，不表示它们使用相同网络结构。

## 2. 可以下载的模型：先看开放范围

“代码公开”与“权重可下载”分列核对；许可证名称仅作索引，实际使用还应看对应版本文件与第三方组件说明。下表按路线组织，**不是性能排名**；旧模型保留为架构基线，不冒充新发布。

| 模型 / 版本 | 核实到的能力与定位 | 代码 / 权重与许可证 | 选型边界 |
| --- | --- | --- | --- |
| **Sophon-Realtime v1，4B / 32B** | 全双工语音；Tag、Flash、E2E 不同实现。2026-11 发布，12-01 仍有评测更新 | 代码与权重 Apache-2.0；[官方仓库](https://github.com/adventists-ai/sophon-realtime)、[4B Flash 权重](https://huggingface.co/adventists-ai/Sophon-Realtime-4B-Flash) | 当前值得验证的轻量候选；官方速度、并发与领先结论主要为自测，不能直接并入独立榜 |
| **MiniCPM-o 4.5，9B** | 2026-02 开放；音频、图像/视频输入与语音输出，明确支持全双工视听 | 代码与权重 Apache-2.0；[模型卡](https://huggingface.co/openbmb/MiniCPM-o-4_5) | 适合本地视听交互原型；端侧量化配置与服务器部署需要分别测试 |
| **PersonaPlex-7B-v1** | 2026-01-15 发布；英语全双工，可控制角色和声音 | [代码 MIT](https://github.com/NVIDIA/personaplex)；[权重 NVIDIA Open Model License](https://huggingface.co/nvidia/personaplex-7b-v1) | 适合英文角色对话；模型许可不能直接写成 MIT |
| **DuplexOmni** | [2026-07 已公开权重](https://github.com/MuyeHuang/DuplexOmni/issues/1)；实时视听交互与后台推理分离 | [代码](https://github.com/MuyeHuang/DuplexOmni)与[权重](https://huggingface.co/MuyeHuang/DuplexOmni)标注 Apache-2.0 | 模型卡建议至少 8×H20 获得低延迟，并列出异常沉默、语音表现问题；适合研究复现 |
| **Qwen3-Omni-30B-A3B-Instruct** | 2025-09 开放；文本、图像、音频、视频输入，流式文字与语音输出 | [权重 Apache-2.0](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct)，有公开推理实现 | 是开放多模态基线；不能把云端 Qwen3.8 或 Audio Live 的能力直接归给这份权重 |
| **Step-Audio-R1.1** | 2026-01-14 开放；强调声音信息参与推理，实时版本支持边思考边说 | [代码](https://github.com/stepfun-ai/Step-Audio-R1)与[权重](https://huggingface.co/stepfun-ai/Step-Audio-R1.1) Apache-2.0 | 榜单的 Realtime 服务配置与下载权重的完整语音链路应逐项对照；R1.5 报告发布不等于同版权重已发布 |
| **Ming-3.0-audio-flash，126B / 激活 6.5B** | 当前开放音频理解/推理模型；音频与文本输入，可选 Talker 合成语音 | [代码](https://github.com/inclusionAI/Ming-3.0-audio-flash)与[模型卡](https://huggingface.co/inclusionAI/Ming-3.0-audio-flash)声明 MIT | 适合语音推理候选；未据模型卡确认原生全双工。MoE 显存要看总参数，不能只按激活参数估算 |
| **Moshi / Moshiko / Moshika，7B** | 2024 年架构基线；同时建模用户与助手音频 | [Python 代码 MIT、Rust Apache-2.0，权重 CC-BY-4.0](https://github.com/kyutai-labs/moshi) | 适合学习双流、codec 与持续推理；自然听说和复杂任务能力应分开评价 |

完整开源训练还涉及数据和训练流程。以上“代码与权重开放”并不宣称训练数据全部公开。尤其是 DuplexOmni，作者公开了数据生成流程、元数据与一个训练分片，完整训练数据规模约 9 TB，不能写成已经下载即可获得全部训练集。[作者发布说明](https://github.com/MuyeHuang/DuplexOmni)

## 3. 最新服务也要看，但不要误列成开放权重

| 当前核查对象 | 已确认的供应方式与能力 | 开源核查结论 |
| --- | --- | --- |
| **Qwen-Audio-3.1-Live** | 全双工语音 API，可把慢任务交给应用或后台模型 | 核实到托管服务；未确认同名可下载权重。[官方模型页](https://help.aliyun.com/en/model-studio/qwen-audio-3-1-live) |
| **Qwen3.8-Omni-Flash-Realtime** | 阿里云模型页确认实时音视频输入、文字与语音输出，以及工具调用 | 核实到托管 API，不与 Qwen3-Omni 开放权重混为一谈。[阿里云模型详情](https://help.aliyun.com/en/model-studio/qwen3-8-omni-flash-realtime) |
| **StepAudio 3 Realtime** | 2026-09 技术报告，10 月修订；持续听说、并行思考与异步工具 | 本次核查确认报告及榜单条目，未确认完整同名开放权重。[技术报告](https://arxiv.org/abs/2609.14005) |
| **MOSS-Live** | 官网体验、API、实时视觉与后台任务；GitHub 提供介绍和接入文档 | 本次所查仓库没有可复现的模型权重下载入口；不能因仓库公开就称模型已开源。[官方仓库](https://github.com/OpenMOSS/MOSS-Live) |

前文的 [Nuance Nuplex](/learn/nuance-full-duplex/)同样要按研究预览/API 与权重开放分别判断。供应方式是选型条件，不是能力高低的结论。

## 4. 榜单快照：综合、推理与交互分别看

### 综合榜：适合筛选服务，不是开源模型榜

以下按 **Artificial Analysis Speech to Speech Index** 当日有分数条目排序取前五；是托管服务/模型配置的比较，不是统一 GPU 上的本地部署测试。[原始榜单](https://artificialanalysis.ai/speech-to-speech)

| 当日顺位 | 页面模型名 | Index ↑ |
| --- | --- | ---: |
| 1 | Phonic 1.1 (High) | 89.1 |
| 2 | Phonic 1 (High) | 87.1 |
| 3 | Grok Voice 3.0 | 86.9 |
| 4 | GPT-Live-1 (Astra, medium) | 83.2 |
| 5 | Gemini 3.8 Live Extended Thinking (High) | 82.6 |

当前 Index 对 **BBA 语音推理、τ-Voice 任务表现、Arena 偏好、任务成功率各取 25%**；缺任何一项就没有总分。偏好分使用冻结 Elo 转换，不能拿实时 Arena Elo 直接重算。历史文章中包含 FDB 的旧版合成公式不适用于这份快照。[评测方方法说明](https://artificialanalysis.ai/methodology/speech-to-speech-benchmarking)

### 开放模型相关条目：这里只比较已公布的子项

| AA 页面条目 | BBA 推理 ↑ | FDB 交互 ↑ |
| --- | ---: | ---: |
| Ming-3.0-audio-flash | 99.8% | — |
| Step-Audio R1.1 (Realtime) | 97.6% | — |
| PersonaPlex | 19.1% | 91.0% |
| Moshi | 4.4% | 61.0% |

数据来自同一[AA 原始表](https://artificialanalysis.ai/speech-to-speech)。这是**部分条目摘录**，不是全部开放模型排名；“—”表示未列出结果，不能当作零分。AA 的 FDB 使用 v1/v1.5 子集，不能与项目自报的完整 FDB、其他版本或不同聚合方法直接排序。以上服务/评测适配器结果也不保证本地下载后可复现到相同分数。

最新开放项目还常只有自报成绩。例如 Sophon 官方给出 32B 的 BBA **81.8%**、FDB v1.0 turn-taking **97.3**，并说明裁判、窗口规则及 2026-11-27 评分修正。因此本文将其保留为候选证据，不插入 AA 独立榜。[Sophon 评测及口径](https://github.com/adventists-ai/sophon-realtime)

**如何解读：** 能准确回答录音中的推理题，不代表会等你说完；很会让出话轮，也不代表能正确完成业务。模型没有上榜，可能只是没有完整评测数据，不能据此认定更差。

## 5. 从模型到系统，真正影响实时性的是什么

下面是工程分析与建议的验收口径，不是新的厂商测试结果。

**输入处理要连续，状态管理要有边界。** 音频编码、视觉帧采样、语言状态与 codec 生成各有节奏。长会话需要维护可控的历史窗口；直接丢弃旧 KV 可能损失上下文，先压缩文本也可能丢掉声学线索，应针对具体模型验证。

**交互前台与任务后台分开扩容。** 前台优先维持低延迟和实时播放，后台处理搜索、长推理与业务动作。用户改口后，任务 ID、修订号与取消规则要一起更新，避免模型播报旧结果。DuplexOmni 与 Qwen Live 都提供了这种分工的具体实例，但实现与成熟度不同。

**播放缓冲也是系统状态。** 打断后不仅要停模型，还要清掉未播放的音频，让历史记录匹配用户实际听到的部分。麦克风回声、弱网重传和浏览器缓冲都会让“模型很快”变成“用户仍在等”。

| 必测项 | 统一的测量方式 | 避免的误判 |
| --- | --- | --- |
| 首声延迟 TTFA | 明确从输入提交、句末还是判停开始；同时报 p50/p95 | 把不同起点的毫秒数排成一张榜 |
| 实时率 RTF | 处理/生成耗时 ÷ 对应音频时长；记录是否含编码与传输 | 单次 RTF＜1 就宣称高并发可用 |
| 打断与轮次 | 分开测真插话、附和、句中停顿、旁人讲话 | 把频繁抢话误认为低延迟 |
| 任务完成 | 固定工具、参数校验与用户修订脚本 | 只评语音自然度 |
| 容量与成本 | 固定音频比例、会话长度和并发；记录显存与 GPU 时间 | 用短 Demo 或裸 token/s 估计服务容量 |

可以先准备一套包含“句中长停顿、改口、附和、强打断、背景人声、摄像头变化、慢工具和迟到结果”的回放集。所有候选运行同一脚本，再决定是否值得部署。

## 6. 一条实用的选型路线

- **本地视听交互**：先验证 MiniCPM-o 4.5；它的开放范围与全双工模式比较明确。
- **本地自然语音与角色控制**：把 Sophon、PersonaPlex 列入实验；分别核对中文需求、许可、端侧配置与长会话表现。
- **语音推理与内容理解**：比较 Ming、Step-Audio-R1.1、Qwen3-Omni；将推理能力与前台轮次机制分开验收。
- **研究“边聊边做事”架构**：阅读 DuplexOmni 的训练/服务代码；需要快速验证体验时，再对照 Qwen Live、MOSS-Live 等 API。

这些是基于公开能力提出的验证顺序，不是没有业务条件的推荐排名。继续阅读[PD 分离与 Cache 技术](/learn/pd-cache-frontier/)，可以把持续会话的显存、复用和调度问题接到服务层。

## 7. 资料与更新规则

本文在模型表逐项链接到发布者仓库或模型卡，在榜单处链接到评测方原始数据与方法。更新时应同时记录：**模型精确名称、权重 revision、代码版本、许可证、输入输出模态、榜单版本与读取日期**。

新模型只有论文或 Demo 时，先放入观察名单；权重、代码与许可核实后再进入开放模型表。API 别名指向更新版本时，旧榜单分数继续归属于当时被测配置，不能自动转给新模型。
