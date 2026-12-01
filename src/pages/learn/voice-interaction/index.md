---
layout: ../../../layouts/ArticleLayout.astro
title: "语音交互：从 VAD 判停到流式输入与全双工"
description: "分清语音检测、轮次结束、流式识别和全双工，比较级联与原生语音模型，并理解 Qwen-Audio-3.1-Live 的前台对话与后台任务。"
chapter: "10"
readingTime: "约 14 分钟"
difficulty: "从概念到架构"
updated: "2026-12-02"
tags:
  - Voice AI
  - VAD
  - Streaming
  - Full Duplex
  - Qwen Audio
---

> **流式输入解决“什么时候开始处理声音”，轮次检测解决“什么时候该接话”，全双工解决“说话时能否继续听并调整”。** 它们是可以组合的能力，不是一组互斥选项。

本文以 2026-12-02 可查的一手文档为依据。架构图是工程概念图，比较表与测试方案是设计分析；没有将不同厂商的延迟数字拼成排行榜。

## 1. 为什么“等到没声音”还不够

用户说：“帮我订周五的票……不，周六。”中间可能停顿，也可能在助手已经开口时改口。一个固定静音阈值无法稳定区分思考、换气、说完和被背景声音打断。

**VAD（Voice Activity Detection）检测一段声音中是否存在语音；End-of-turn 判断用户是否完成这一轮表达。** 后者可以综合静音时长、语义、语调和历史上下文。LiveKit 的文档将 VAD、语义/声学轮次检测、实时模型自带检测及手动控制列为可组合的机制。[轮次检测说明](https://docs.livekit.io/agents/logic/turns/)

| 名称 | 真正回答的问题 | 不自动保证什么 |
| --- | --- | --- |
| 流式 ASR | 声音到来时，能否持续生成转写？ | 不保证模型已理解语音语调 |
| 流式模型输入 | 能否增量接收并处理音频片段？ | 不保证会在用户说完前回应 |
| 流式输出 | 能否先播放已生成的音频？ | 不保证播放期间仍在听 |
| 全双工 | 输入、输出能否持续并行并互相影响？ | 不保证接话时机或任务结果正确 |

因此，流式 ASR 后面接“判停→LLM→TTS”仍然可以是轮流对话；支持流式输入的模型也可能配置成手动提交一轮。

## 2. 三条容易看懂的数据路径

[![语音交互架构：轮次式级联在判停后生成，流式模型增量理解，全双工维持听说并行并将慢任务交给后台。](/images/voice-interaction.svg)](/images/voice-interaction.svg)

点击图片可查看原始 SVG。图中的三条路径用于对比功能边界，实际系统可以混合使用。

**轮次式级联**把 ASR、轮次检测、LLM、TTS 拆开。ASR 可以提前流式工作，LLM 和 TTS 也能流式生成；应用控制何时提交完整用户轮次。这种方案便于替换模型、审查文本和定位错误。

**原生流式语音模型**直接处理增量声音，可以利用文字转写之外的声学信息，但具体能否表达情绪、支持哪些语言和工具，需要查看该模型能力。少了中间模块并不意味着推理、网络和播放缓冲没有延迟。

**全双工系统**在助手发声时继续接收用户音频，决定继续、停下、附和或改变后续输出。公开研究 Moshi 给出了一个可阅读的实现：同时建模用户与助手两路音频，并结合自身文本流；这只是一个实现实例，不能据此断言所有全双工模型使用同样网络。[Moshi 官方仓库](https://github.com/kyutai-labs/moshi)

## 3. 延迟、控制力与复杂度怎么取舍

以下比较是工程推导，具体优劣依赖模型、网络、轮次策略与业务。

| 维度 | VAD / 轮次式级联 | 原生流式与全双工 |
| --- | --- | --- |
| 接话体验 | 阈值易解释；过短抢话、过长等待 | 可持续调整；仍可能误判附和与插话 |
| 声音信息 | 文本接口易丢失语气和非语言声音 | 能保留音频信息，效果取决于训练 |
| 模块替换 | ASR、LLM、TTS 可独立选型 | 通常更依赖一个模型或服务接口 |
| 可观测性 | 文本与模块耗时容易定位 | 需同时分析音频、状态事件和播放进度 |
| 业务控制 | 明确的轮次适合校验和确认 | 插话可改变进行中任务，版本管理更重要 |
| 资源成本 | 可按阶段释放或复用资源 | 持续感知需要会话资源，按实际计费验证 |

一个分析轮次式首声延迟的近似式是：

```text
用户说完 → 首个可听声音
≈ 判停等待 + 尚未完成的识别 + 首段回复生成
  + 首段语音生成 + 网络 / 播放缓冲
```

这些阶段可能重叠，不能把各模块完整耗时机械相加。全双工也不能消除媒体链路与业务工具耗时；它可以在任务进行时继续交流，并尽早处理修正。

## 4. Qwen-Audio-3.1-Live 放在哪一层

阿里云于 2026-11-23 更新的模型页确认：**Qwen-Audio-3.1-Live 是实时全双工语音服务，输入与输出包含音频和文本，支持函数调用。** 它强调对话与任务协作同时进行。这里核实的是托管 API 能力，不能把 API 发布理解为开放权重。[官方模型页](https://help.aliyun.com/en/model-studio/qwen-audio-3-1-live)

它把前台与后台分工：前台负责听、回应和沟通进度；需要多步推理或业务系统的工作交给后台。**Client 模式**由应用调用自己的工作流/Agent 并验证结果；**Responses 模式**由平台调用所配置的后台模型，再将结果返回前台。[官方接入与任务委派](https://www.alibabacloud.com/help/en/model-studio/qwen-audio-live)

接入有一个容易混淆的名字：URL 中的 `qwen-audio-3.1-live` 是服务 ID；`session.model` 另行指定前台模型。查阅时的 QuickStart 使用 `qwen-audio-4.0-realtime-preview`，并通过 `turn_detection.type: duplex` 启用全双工。运行时仍要同时处理上传音频、下行播放和事件，而不是等待一段音频全部播完再采集。[WebSocket 接入](https://help.aliyun.com/en/model-studio/qwen-audio-live-websocket-access)

可通过 WebSocket、WebRTC 或 AOQ 接入；选择媒体协议解决的是传输问题，不会自动决定模型轮次行为。[官方协议支持表](https://www.alibabacloud.com/help/en/model-studio/realtime-api-overview)

## 5. 全双工真正难在打断后的状态

以下是落地时建议显式设计的状态规则。

**先区分“嗯”和“等等”。** 前者可能只是附和，后者可能要求立即停止。LiveKit 的自适应打断机制也将真实插话与 backchannel 区分；误打断后的恢复是独立配置项。[打断处理](https://docs.livekit.io/agents/logic/turns/)

**停止生成与停止播放要同时考虑。** 即使服务端停止输出，客户端队列仍可能积压音频。应用应记录实际播放位置，清除待播片段，并让会话历史反映用户真正听到的内容。

**改口要传到后台。** 用户把“周五”改成“周六”，前台停下并不等于旧查询已取消。建议用任务 ID 与修订号关联任务；旧结果晚到时检查版本，避免播报过期结果。查询可以撤销或忽略，已经执行的业务动作则需要明确的业务补偿机制。

**麦克风不能反复听见扬声器里的自己。** 回声消除 AEC、噪声抑制、设备音量和耳机条件都应进入测试。浏览器媒体采集标准提供 `echoCancellation` 约束，但设备和实现效果仍需实测。[W3C 媒体采集标准](https://www.w3.org/TR/mediacapture-streams/#dom-mediatrackconstraintset-echocancellation)

## 6. 应用场景与验收方法

| 任务 | 建议优先验证的路线 | 关注点 |
| --- | --- | --- |
| 语音填表、明确指令、固定业务流程 | 级联 + 语义轮次检测 | 文本可追踪、确认点和错误恢复 |
| 自然闲聊、陪练、动态追问 | 原生流式 / 全双工 | 长停顿、附和与插话 |
| 查询订单、安排日程、多步 Agent | 前台语音 + 后台工作流 | 参数修订、结果版本与任务成功率 |
| 同传或连续讲解 | 专门支持连续输入输出的模型 | 语义完整度、积压与端到端时延 |

上述是评估方向，不代表任一模型天然适配所有场景。建议以同一套音频回放比较：完整句、句中长停顿、自我纠正、轻声附和、强打断、噪声、慢工具与迟到结果。

至少测 **句末到首声延迟、真实打断响应、错误抢话率、错误打断率、任务完成率、音频卡顿与单位会话成本**。不要只用“首声最快”选择模型；抢在用户说完前答错，往往比多等一小会儿更差。

下一篇：[Nuance Nuplex：把全双工从声音扩展到面对面交互](/learn/nuance-full-duplex/)。返回[学习路径](/learn/)。

## 7. 一手资料

- [LiveKit：Turn detection and interruptions](https://docs.livekit.io/agents/logic/turns/)
- [LiveKit：Turn detector](https://docs.livekit.io/agents/logic/turns/turn-detector/)
- [Kyutai：Moshi 代码与模型说明](https://github.com/kyutai-labs/moshi)
- [阿里云：Qwen-Audio-3.1-Live 模型详情](https://help.aliyun.com/en/model-studio/qwen-audio-3-1-live)
- [阿里云：Qwen-Audio-Live 接入指南](https://www.alibabacloud.com/help/en/model-studio/qwen-audio-live)
- [阿里云：WebSocket 接入](https://help.aliyun.com/en/model-studio/qwen-audio-live-websocket-access)
- [W3C：Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/)
