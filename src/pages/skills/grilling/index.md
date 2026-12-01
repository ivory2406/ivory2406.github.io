---
layout: ../../../layouts/ArticleLayout.astro
title: "Grilling：让 Agent 把模糊想法问成可执行决策"
description: "从设计树和分轮追问理解 Grilling Skill：它如何区分事实与决策，适合哪些需求澄清场景，以及如何避免无止境访谈。"
chapter: "S05"
eyebrow: "Agent 方法 · 需求澄清"
backHref: "/skills/"
backLabel: "返回 Skills"
readingTime: "约 10 分钟"
difficulty: "入门与实践"
updated: "2026-12-02"
tags:
  - Agent Skills
  - Grilling
  - 需求澄清
  - 设计决策
---

> **Grilling 是把需求逐层问清楚的交互方法。** Agent 找出决策之间的依赖，先研究可查的事实，再请人做真正的取舍，让下一轮问题建立在已经确定的答案上。

本文的 Grilling 指 Matt Pocock 的 `mattpocock/skills` 项目。它是一套给 Agent 使用的工作指令，作用在分析与沟通过程，不是模型训练算法。这里介绍其机制与应用，不会把它安装到读者环境中。资料核对日期：2026-12-02。[项目源码](https://github.com/mattpocock/skills/blob/7739eaed7f8f3915437a8def198a6d0d7206dbc7/skills/productivity/grilling/SKILL.md)

## 1. 背景：方案很完整，前提却没人决定

“把闲时 GPU 利用起来”看起来是一个明确需求，但它可能同时指向几种完全不同的工程：夜间跑评测、在线推理低谷时处理视频、共享集群中的低优先级训练，或者把未使用的整张卡临时租给另一类任务。

如果这些前提没有说明，Agent 很容易直接给出一套系统：队列、数据库、调度器、监控都有了，却没有回答“在线请求来了，后台任务能否立刻退让”。实现越快，错误假设传播得越远。

Grilling 的价值在于先暴露这种决策依赖。**谁来决定、依据是什么、哪些答案还没确定**，都应当在进入实现前变得可见。

## 2. 简单架构：一棵设计树，一个反馈循环

[![Grilling 循环：模糊目标进入设计树，事实由 Agent 查证，取舍由用户决定，每轮更新问题边界，最后形成共享理解。](/images/grilling-decision-loop.svg)](/images/grilling-decision-loop.svg)

图是对交互过程的概念化表达，没有独立运行的“设计树服务”。原始指令使用三个概念：

| 概念 | 直观理解 | 例子 |
| --- | --- | --- |
| Design tree，设计树 | 把大问题拆成具有依赖的决策 | 先确定在线任务优先级，再讨论抢占策略 |
| Frontier，当前可问的问题 | 前置条件已确定的一组问题 | 已选离线视频任务，可以问可接受重试与完成时限 |
| Round，一轮 | 问当前这组问题，收到答案后重排下一组 | 不在同一轮要求用户回答尚未成立的下游选择 |

当前版本按轮提问，并给出推荐答案；可查的环境事实交给 Agent 研究，偏好与取舍交给用户。结束时还需确认双方理解一致，才进入后续行动。它依赖模型对依赖关系的判断，并非形式化求解器。[Grilling 机制文档](https://github.com/mattpocock/skills/blob/main/docs/productivity/grilling.md)

### 事实与决策，为什么要分开

下面是本文自拟的工程例子：

| 类型 | 问题 | 合理处理方式 |
| --- | --- | --- |
| 可查事实 | 目前哪些任务申请了 GPU？ | 查配置和运行指标 |
| 可查事实 | 上传步骤是否留在 GPU actor 中？ | 看代码中的生命周期 |
| 业务取舍 | 在线流量突增时，允许后台任务丢失多少进度？ | 解释代价，由负责人选择 |
| 待验证假设 | batch 翻倍会使吞吐翻倍吗？ | 设计实验，而不是靠访谈确认 |

能从仓库查到的事实反复问人，会浪费时间；把用户的风险偏好当成事实自行决定，会制造错误共识；实验问题则需要数据。三者应落到不同的动作上。

## 3. grilling、grill-me、grill-with-docs 怎么选

这几个名字描述的是同一套访谈机制的不同入口：

| 入口 | 功能 | 适用场景 |
| --- | --- | --- |
| `grilling` | 核心追问循环 | 直接讨论方案，也供其他 skill 复用 |
| `grill-me` | 用户主动触发的轻量入口 | 尚无仓库的想法、产品方向或个人决策 |
| `grill-with-docs` | 结合代码与文档沉淀的入口 | 已有工程，需要整理术语和架构决策记录 |

`grill-me` 自身只是调用核心 skill 的薄封装，单装入口而漏装依赖可能不能按预期工作。`grill-with-docs` 还结合 `domain-modeling`，用于形成术语表和 ADR（Architecture Decision Record，架构决策记录）。具体安装与调用方式取决于宿主工具和所选版本。[入口源码](https://github.com/mattpocock/skills/blob/main/skills/productivity/grill-me/SKILL.md)、[文档化入口](https://github.com/mattpocock/skills/blob/main/skills/engineering/grill-with-docs/SKILL.md)

“一问一答”与“按轮提问”不要混淆：网上较早的说明可能描述逐题提问，当前文档采用依赖就绪的一组问题。作者也允许通过个人偏好改成每次一题。[作者使用说明](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md)

## 4. 优势与代价

以下是根据交互机制给出的工程分析，不是性能基准结论。

| 优势 | 对应代价与限制 |
| --- | --- |
| 提前发现目标、约束和实现之间的冲突 | 需要用户持续参与，无法靠无人回答的访谈形成共识 |
| 按依赖推进，避免过早讨论细节 | 模型可能误判依赖，仍需人纠正 |
| 推荐答案帮助比较取舍 | 推荐也会形成锚定，用户容易连续同意 |
| 事实查证减少无效提问 | 若没有仓库、指标或工具访问，事实仍可能缺失 |
| 复杂需求可逐步拆解 | 范围过大时容易演变成漫长访谈 |

衡量它是否有效，应看高风险假设是否减少、关键取舍是否留下依据。问题数量、对话长度或精美的总结都不能替代这些结果。

## 5. 哪些场景值得用

- **架构选型**：先澄清吞吐、延迟、成本与故障要求，再选 Ray、队列或存储。
- **陌生工程接手**：让 Agent 先找可查事实，再围绕真实缺口提问。
- **跨团队接口**：明确谁持有状态，谁负责重试，何时算任务完成。
- **产品范围收敛**：识别必须完成的流程和可以推迟的功能。

对于已知的一行修复、机械数据转换或要求明确的内容发布，额外访谈的收益通常不高。对视觉布局、交互手感和模型效果，先做小原型或试验往往更容易形成判断。作者的使用指南也建议在语言无法回答的问题上转向原型。[使用边界](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md)

## 6. 实践：把“闲时任务”拆成三个回合

下面是原创示例，说明如何运用这种思路，并非原 skill 的固定问题模板。

### 第一轮：目标与硬约束

可同时问：需要处理哪类离线数据？谁是必须保护的在线业务？结果最迟何时需要？这三个答案帮助界定系统要优化什么。

与此同时，Agent 可以查现有任务定义、GPU 分配、数据位置与历史低谷曲线。没有利用率证据时，应把“存在闲时容量”记录为待验证假设。

### 第二轮：根据约束讨论执行方式

如果第一轮确定在线推理优先，下一轮再比较“等一个小 batch 完成后退让”和“立即终止并稍后重试”。如果数据已能按对象分片，可以讨论每片的输出身份和失败重跑。

此时才适合引入 [Ray 工作流与 GPU 生命周期](/learn/idle-gpu-workflows/)，并检查 CPU 预处理与上传是否能独立执行。

### 第三轮：变成可以验收的决定

用一张小表承接共识：

| 项目 | 应写下什么 |
| --- | --- |
| 决定 | 哪个工作负载、优先级与资源边界 |
| 依据 | 哪份配置、指标、实验或业务要求 |
| 未知项 | 哪些吞吐或回收时间仍需测量 |
| 验收 | 在线 SLO、离线完成量、重复结果与资源回收 |

数值没有证据时，保留为“待测”或“待决定”。先把错误确定性去掉，再决定最小实验，比让模型填满所有空格更有用。

## 7. 不依赖安装，也能尝试的方法

以下是本文编写的练习提示，不是项目源码，也不保证复现其全部行为：

```text
请帮助我澄清这个方案。
先区分可查的事实、需要我决定的取舍、需要实验验证的假设。
把问题按依赖排列，每轮只问前提已经明确的问题，给出建议及其代价。
收到答案后更新下一轮；不要把未知值补成事实。
如果一个问题只能通过原型或测量回答，请提出最小验证步骤。
最后整理已决定项、未决定项和验收依据，交给我核对。

我的目标：在保护在线业务的前提下运行离线视频处理任务。
```

使用实际 skill 时，应以所安装版本的指令和依赖为准。本文不附带自动安装脚本，目的是让读者先理解它改变了哪一段工作过程。

## 8. 参考资料与下一步

- [Grilling SKILL.md，固定版本](https://github.com/mattpocock/skills/blob/7739eaed7f8f3915437a8def198a6d0d7206dbc7/skills/productivity/grilling/SKILL.md)：本篇机制解释的基础。
- [Grilling 文档](https://github.com/mattpocock/skills/blob/main/docs/productivity/grilling.md)：设计树、分轮与常见问题。
- [grill-me 指南](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md)：用户入口与使用边界。
- [grill-with-docs 源码](https://github.com/mattpocock/skills/blob/main/skills/engineering/grill-with-docs/SKILL.md)：结合文档沉淀的入口。

接着阅读 [闲时 GPU 工作流](/learn/idle-gpu-workflows/)，将这里的决策方法用于一个具体系统；或回到 [Skills](/skills/) 选择工程手册。
