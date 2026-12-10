---
layout: ../../../layouts/ArticleLayout.astro
title: "LocAvatar 与 Vidu S3 NVFP4 的加速优化"
description: "从真实分辨率、低精度计算和双卡流水线出发，对比两套数字人推理实现，读懂性能数字，并给出按硬件与延迟目标推进的优化路线。"
chapter: "13"
eyebrow: "数字人推理 · 架构与性能工程"
readingTime: "约 20 分钟"
difficulty: "工程分析与选型"
updated: "2026-12-10"
tags:
  - Vidu S3 Avatar
  - MXFP8
  - NVFP4
  - Pipeline
  - RTX 5090
---

**LocAvatar 把优化铺到完整交互链路；Vidu S3 NVFP4 把重点放在 Blackwell 低精度计算和单卡、双卡部署。** 两者都在降低数字人生成成本，但默认分辨率、后处理和计时范围不同。选型时应先固定画质与输出任务，再比较首块等待、持续速度和显存。

本文以 **2026-12-10 核查的代码快照**为准：[LocAvatar `97451d2`](https://github.com/locraftapp/locavatar/tree/97451d2de87911ba48c6e2397ea03ca8a73ffba1)、[Vidu S3 NVFP4 `211eeba`](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/tree/211eeba03fed2e74f66367d4eb4d973bdc638c27)。性能数值来自作者报告，本文没有重新执行 GPU 基准；根据代码推导的尺寸和工程建议会分别说明。

## 1. 背景与两条优化路线

Vidu S3 Avatar Mini 是面向人物视频生成的模型，主干约 19.2B 参数，配套 Refiner 约 12.9B 参数。把它部署到消费级 GPU，困难不只在模型权重：视频 token、历史状态、解码激活、精修与超分都会占用显存和时间。分块生成还要求后续片段持续赶上播放速度。[Vidu S3 论文](https://arxiv.org/html/2612.05429v1)、[官方实现](https://github.com/shengshu-ai/Vidu-S3/tree/8bbc0e7fa769264212d85b4ab2eb1d3572b6bf85)

可以把完整系统拆成：**条件准备 → Backbone 生成低分辨率 latent → Refiner 精修 → VAE 解码 → 可选超分 → 编码、传输与播放**。其中 latent 是压缩后的中间表示；Refiner 继续生成和修正细节；VAE 把 latent 还原为图像；普通超分主要在图像域放大。后两种提升分辨率的方式不能直接视作相同画质。

| 维度 | LocAvatar | microbluey / Vidu S3 NVFP4 |
| --- | --- | --- |
| 主要目标 | 本地数字人交互，连通推理引擎、语音与浏览器输出 | 让 Vidu S3 Mini 与 Refiner 在 1–2 张 RTX 5090 上运行 |
| 主要实现 | C++ / CUDA 引擎、Web 服务、模型与媒体预热 | Python / PyTorch、Triton 量化、原生 NVFP4 GEMM |
| 优化重心 | 权重表示、注意力、算子融合、VAE、NanoVSR、常驻 worker | W4A4、转换权重缓存、跨卡流水线、VAE 编译 |
| 部署路径 | 单卡与四卡流水线；具体精度路径依硬件而变 | 单卡阶段式执行，或双卡阶段流水线 |
| 适合研究 | 怎样把多个组件接成可交互产品 | 低精度带来的显存、速度和质量取舍 |

两者继承了 Vidu S3 的少步采样、分块与历史状态设计；不能把底座已有的全部优化都记为 fork 新增收益。[LocAvatar 项目说明](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/README.zh-CN.md)、[NVFP4 项目说明](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md)

## 2. 架构对比先从真实尺寸开始

LocAvatar 的 `--avatar-size 384 640` 是 **Refiner / LightVAE 后的宽和高**。由实现中的除以 2、latent 尺寸及后续解码关系可得：主干实际处理的是像素等效 **192×320**，之后变成 **384×640**，最后经 NanoVSR 2× 得到 **768×1280**。[尺寸准备](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/api/vidu_generate.cpp#L407-L442)、[精修与输出](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/api/vidu_generate.cpp#L525-L554)

<figure class="avatar-figure">
  <div class="avatar-figure-scroll" role="region" aria-label="推理架构与尺寸对比，可横向滚动" tabindex="0"><img src="/images/avatar-acceleration-architecture.svg" alt="具体测试配置的尺寸链：LocAvatar 主干192×320，经Refiner与LightVAE到384×640，NanoVSR输出768×1280。NVFP4 res384主干288×512，经官方Refiner或轻量超分路线输出576×1024。" width="800" loading="lazy" /></div>
  <figcaption>图 1 · 所有尺寸均为宽 × 高；手机上可横向查看，或<a href="/images/avatar-acceleration-architecture.svg">打开完整架构图</a>。</figcaption>
</figure>

| 具体配置 | 主干像素等效尺寸 | 后处理 | 最终输出 |
| --- | --- | --- | --- |
| LocAvatar：avatar-size 384 640 + NanoVSR 2× | 192×320；latent 12×20 | Refiner latent 24×40 → LightVAE 384×640 → NanoVSR | 768×1280 |
| NVFP4：res384 + 官方 Refiner | 288×512 | Refiner + LightVAE | 576×1024 |
| NVFP4：res384 + 轻量超分 | 288×512 | LightVAE → AnimeVideo-v3 → 缩放至 2× | 576×1024 |

后两行来自 NVFP4 作者的部署和超分实验。[配置与尺寸](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md#deployment-recipes)

这里 NVFP4 res384 的主干像素数是 LocAvatar 所列配置的 **2.4 倍**，这是尺寸乘积的计算，不等于总耗时或注意力耗时也按此倍数增长。因此，“最终输出更大且 FPS 更高”不足以证明某套精度实现更快；还要看细节在哪个阶段产生，以及身份、口型和时序质量是否一致。

## 3. LocAvatar 怎样压缩整条链路的开销

### 权重预转换减少反复解量化

LocAvatar 的主干使用打包 INT4 权重，但默认 W4A16 路径会把权重解到 BF16，再执行矩阵乘。**文件中的位宽不等于 Tensor Core 计算的位宽。**

`--cache-backbone-bf16` 将适用投影权重提前展开，避免每次前向重复解量化；代价是权重有效载荷大约增至 INT4 的四倍。`--cache-backbone-mxfp8` 则提前生成 E4M3 FP8 权重与块缩放，运行时再量化激活，执行 FP8×FP8，输出 BF16。它减少相对 BF16 的权重带宽，但相对原始 INT4 打包权重仍更大。[投影分派](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_avatar.cpp#L60-L160)、[量化与 GEMM](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/cuda/vidu_avatar.cu#L577-L819)

Refiner 原始路径是 INT8；它也可以缓存为 MXFP8。这里的“cache”针对部分投影权重，不能理解为整个网络都变成同一种精度。[Refiner 权重检查](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_refiner.cpp#L403-L415)

### 注意力与融合一起减少小算子成本

其 Sage 路径对 Q、K、V 做 INT8 量化，再输出 BF16；是否走该路径还受形状、序列长度与硬件条件约束。`--sage-attention all` 表示扩大使用范围，不能据此断言所有注意力都使用同一 kernel。[注意力实现](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/cuda/flash_attention.cu#L279-L329)、[路径条件](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_backbone.cpp#L150-L176)

其他优化把 RMSNorm、调制与 FP8 量化，或 SwiGLU 与量化合并；部分 bias 也并入 GEMM 收尾。这样能减少 kernel 启动、中间张量读写和同步。它们与权重表示共同作用，公开的组合成绩不能拆成单项收益相加。[投影与融合调用](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_avatar.cpp#L130-L160)、[Refiner 融合路径](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_refiner.cpp#L234-L330)

### VAE 和 NanoVSR 决定后半程成本

VAE 使用 ChannelsLast 等布局优化，减少不必要的布局转换、拼接和 padding 开销；因果历史状态与部分拷贝仍然存在。[VAE 实现](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/vidu_video_vae.cpp#L150-L271)

NanoVSR 在这里位于 Refiner 和 LightVAE **之后**。其 2× 路径把原本 4× 输出再降采样的部分计算折进末层权重，避免生成完整 4× RGB；还可沿高度切条、带重叠边界处理，以降低激活峰值。前者没有把整个超分网络的计算直接减半，后者也会付出边界重复计算的代价。[权重折叠](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/nanovsr.cpp#L69-L142)、[分条执行](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/models/nanovsr.cpp#L193-L304)

### 常驻服务降低重复准备成本

常驻 worker 和预热能复用模型对象、条件准备及常用回应，但**进程常驻不意味着所有大模型权重始终同时留在 GPU**。当前单卡 live 路径先完成整段回复的 Backbone，再迁移权重并逐窗做 Refiner 和后处理；因此 warm FPS 很高，首个真实回答画面仍可能等待较久。[预热](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/api/vidu_generate.cpp#L992-L1027)、[单卡 live 顺序](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/api/vidu_generate.cpp#L1074-L1113)

## 4. NVFP4 怎样节省显存并执行低精度计算

### W4A4 的关键在实际矩阵乘

该 fork 将官方分组 INT8 权重解量化后，一次转换为 NVFP4。运行时，BF16 激活动态量化为 NVFP4，再调用 `torch.nn.functional.scaled_mm`，以低精度权重和激活执行矩阵乘，结果为 BF16。

NVFP4 的数值由 **E2M1 FP4 值、每 16 个数的 E4M3 FP8 缩放，以及全局缩放**共同表示。它是浮点编码，和 INT4 整数量化不同。Triton 路径融合激活量化、打包和缩放布局转换；动态求幅值等工作仍有成本。[量化与前向实现](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/quant_backends.py#L53-L225)、[Triton 打包](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/_quant_triton.py#L25-L57)

<figure class="avatar-figure">
  <div class="avatar-figure-scroll" role="region" aria-label="权重存储与计算精度对比，可横向滚动" tabindex="0"><img src="/images/avatar-acceleration-precision.svg" alt="LocAvatar 将打包权重预转换为BF16或MXFP8；NVFP4将INT8权重一次转换为FP4，运行时动态量化激活后执行W4A4矩阵乘。权重缓存和历史KV缓存作用不同。" width="800" loading="lazy" /></div>
  <figcaption>图 2 · 存储精度、运行时权重和计算精度分开看。<a href="/images/avatar-acceleration-precision.svg">查看完整精度图</a>。</figcaption>
</figure>

替换针对原来的 `Int8Linear`，原有 BF16 线性层等组件仍保留。因此，W4A4 描述的是被替换的计算路径，而非全模型每个算子。[替换范围](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/quant_backends.py#L228-L262)

收益与代价都很明确：权重和激活带宽下降，显存压力减轻；同时承接原 INT8 误差，再增加 FP4 重量化和动态激活量化误差。该转换没有额外的校准数据集或 GPTQ/AWQ 校准步骤。随机张量上的误差测试只能检验局部数值路径，不能替代人物身份、口型和长视频漂移评估。[转换逻辑](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/quant_backends.py#L130-L206)、[量化测试](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/tests/test_quant_backends.py#L160-L204)

### 磁盘权重缓存主要改善再次启动

转换后的权重和相关 buffer 可保存到 safetensors，下次直接恢复，跳过原始权重加载和重复转换。作者报告 Avatar Mini 冷转换约 55.77 秒、缓存写入约 53.69 秒；已有缓存且操作系统页缓存较热时，加载约 2.17–2.47 秒。缓存文件约 9.7 GiB，**文件大小不等于推理峰值显存**。[缓存测量](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md)、[恢复路径](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/quant_backends.py#L518-L589)

| 缓存 | 保存什么 | 主要省在哪里 |
| --- | --- | --- |
| LocAvatar BF16 / MXFP8 projection cache | 已转换的投影权重 | 后续前向中的重复解量化 |
| NVFP4 safetensors cache | 转换并打包的参数和相关 buffer | 下次启动的加载与转换 |
| 视频自回归历史 KV | 已生成片段的注意力状态 | 后续块对历史的重复计算 |
| Diffusion feature cache | 相邻去噪步的近似中间特征 | 跳过部分计算，但要评估近似误差 |

前两项都不是将历史 KV 卸载到 NVMe；NVFP4 fork 的上述成绩也不应解释为 TeaCache 一类近似跳算带来的收益。理解分层 KV 卸载，可以接着读 [UMBP](/learn/umbp/)；视频缓存的语义则见[视频模型地图](/learn/video-models-landscape/)。

## 5. 单卡与双卡分别解决什么问题

NVFP4 的单卡完整路径先生成 Backbone 各块，把 latent 暂存 CPU，再释放主干、加载 Refiner 处理。它优先解决“完整模型能运行”，并不自动得到逐块低首延迟。[单卡执行顺序](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/scripts/run_avatar_mini.py#L730-L764)

双卡路径让 **GPU 0 执行 Backbone，GPU 1 执行 Refiner、LightVAE 与反馈处理**，由有界队列、CUDA 事件和写出线程连接。不同块可重叠执行，同一块仍须遵守依赖；这是按阶段分工的流水线，不是两张卡共同执行同一次 GEMM 的 Tensor Parallel。[双卡 worker](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/scripts/run_avatar_2gpu_pipeline.py#L61-L117)、[队列与输出](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/scripts/run_avatar_2gpu_pipeline.py#L139-L278)

<figure class="avatar-figure">
  <div class="avatar-figure-scroll" role="region" aria-label="双GPU分块流水线示意，可横向滚动" tabindex="0"><img src="/images/avatar-acceleration-pipeline.svg" alt="GPU0生成块，GPU1执行精修和解码，CPU写出；相同块依次通过各阶段，不同块可以重叠。首块延迟累计多个阶段，稳态间隔主要由最慢阶段决定。" width="800" loading="lazy" /></div>
  <figcaption>图 3 · 调度原理示意，条带长度不是实测时间。<a href="/images/avatar-acceleration-pipeline.svg">查看完整流水线图</a>。</figcaption>
</figure>

理想稳态下，输出间隔接近最慢阶段耗时，再加上未被隐藏的传输、同步与调度开销；首块却仍要经过各个阶段。队列过长可以暂时掩盖抖动，也会增加积压和打断后需要清理的工作。

LocAvatar 同样已有四卡流水线实现：GPU 0/1 分担 Backbone，GPU 2/3 分担 Refiner，GPU 2 做 VAE，GPU 3 做 NanoVSR。其主干到精修边界包含 CPU 暂存，不应抽象成“所有阶段都零拷贝”。四卡模式也不能直接套用单 5090 的精度配置与成绩。[LocAvatar 流水线实现](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/api/vidu_generate.cpp#L625-L959)

## 6. 性能数字怎样才可比较

### 先固定四种计时口径

| 口径 | 起止范围 | 用途 |
| --- | --- | --- |
| 冷启动 | 进程启动到模型可接单 | 判断弹性启动与首次使用成本 |
| warm 计算 | 预热后的指定阶段执行 | 定位 kernel 和组件瓶颈 |
| 稳态输出间隔 | 相邻可用块之间的时间 | 判断生成是否持续赶上播放 |
| 端到端首块 | 请求或语音结束到客户端首块可播放 | 衡量用户等待，需包含条件准备、生成、传输等 |

24 FPS、每块 12 帧，对应 **500 ms 媒体时长**。持续输出需要生成速度跟上播放，还要留出抖动余量。首块、p50、p95、总时长各自回答不同问题；各阶段 p95 相加也不能得到整条链路的 p95。

### 两个项目内部的改进

<figure class="avatar-figure">
  <div class="avatar-figure-scroll" role="region" aria-label="两组独立性能图表，可横向滚动" tabindex="0"><img src="/images/avatar-acceleration-benchmarks.svg" alt="LocAvatar单5090相同配置warm耗时由6.99秒降至2.95秒；另一组NVFP4双5090相同res384配置，优化VAE后稳态速度从22.41提升到25.96FPS。两组单位和测量范围不同，不构成跨项目排名。" width="800" loading="lazy" /></div>
  <figcaption>图 4 · 各自在相同项目配置内比较；原始数据见下表来源。<a href="/images/avatar-acceleration-benchmarks.svg">查看完整性能图</a>。</figcaption>
</figure>

| 作者报告配置 | 结果 | 必须一起保留的测量范围 |
| --- | --- | --- |
| LocAvatar，1×5090，最终 768×1280 | BF16 cache 基线 **6.99 s → MXFP8 + Sage + 融合 2.95 s**；**40.66 FPS** | 120 帧 / 5 秒样例；每阶段第二遍 warm 计时求和，排除冷加载、MP4 编码/探测和 WebRTC |
| LocAvatar，1×4090，最终 576×960 | 优化前 **5.69 s → 4.92 s**；**24.39 FPS** | BF16 路线；接近 24 FPS 的边界，端到端余量很小 |
| NVFP4，1×5090，res384 + 轻量超分 | **334.6 + 23.49 ≈ 358.1 ms** | Mini+LightVAE 的 p50，加上单独超分实验的 p50；是分项计算预算，并非集成端到端实测 |
| NVFP4，2×5090，res384 + 官方 Refiner + compile VAE | **25.96 FPS**；输出间隔 p50 **458.9 ms**、p95 **477.1 ms** | 9 秒样例、576×1024；统计窗口 2 至倒数第二个，排除条件处理、加载和最终封装 |

来源：[LocAvatar BENCHMARKS](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/docs/BENCHMARKS.md)、[NVFP4 测量与部署说明](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md)。LocAvatar 5090 的参考环境为 LibTorch 2.8 / CUDA 12.8；NVFP4 为 PyTorch 2.11 / CUDA 13.0。以上是不同软件栈的作者结果。

由 6.99 / 2.95 得到 **2.37× 相对基线加速**；由 5 / 2.95 得到约 **1.69× 实时速度**。这两个倍数的分母和含义不同。LocAvatar 的 40.66 FPS 也不是 40.66 FPS 的浏览器端持续播放保证。

### 三处容易读错的结论

**“NVFP4 加速 2.28×”要附上 p95。** 在作者 res512 的 Backbone 对照中，INT8→NVFP4：p50 为 704.2→564.1 ms，约 **1.25×**；p95 为 1346.9→590.4 ms，约 **2.28×**。主干分配显存为 25.39→19.63 GiB。这里既不是完整 Avatar + Refiner 的加速比，也不是整机峰值显存。[原始对照表](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md#single-rtx-5090-benchmarks)

**“超过实时”不能代替首块。** LocAvatar live 记录中首窗约 3.5 秒；预缓存的短回应或应答动画可以更早播放，但不等于新回答已完成。要分别记录用户听到第一声、看到实际回答首帧以及持续播放的时间。[交互测量](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/docs/BENCHMARKS.md)

**“编译 / CUDA Graph”不保证收益。** NVFP4 双卡测试中，单帧 Conv2d、cuDNN benchmark 与 VAE 编译的组合将 LightVAE 约 145.4 ms 降至 83.8 ms；其中在 Eager 优化基础上加入 `--compile-vae default`，对应 137.1→83.8 ms，整体达到 25.96 FPS。再加 Backbone `--cuda-graph`，该配置反而降至 **18.83 FPS**，输出间隔 p95 升到 **1710.8 ms**，静态 KV 输入与 graph pool 等额外显存约 4.5 GiB。变化的布局及捕获停顿会影响尾延迟，必须对具体路径测量；这不表示 CUDA Graph 对所有场景无效。[双卡结果](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md)、[捕获实现](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/vidu_s3_nvfp4/cuda_graph.py#L119-L160)

## 7. 优劣势与适用场景

| 路线 | 主要优势 | 代价与边界 | 优先验证的场景 |
| --- | --- | --- | --- |
| LocAvatar 单卡 | 完整交互链路；原生引擎与后处理协同优化 | warm 与首块可能相差很大；硬件精度分支需核对 | 本地助手、交互原型、整体链路优化 |
| NVFP4 单卡 + 轻量超分 | 较低显存，组件预算有实时潜力 | 替换官方 Refiner，细节与时序质量需重评；358.1 ms 不是集成实测 | 成本敏感原型、超分替代实验 |
| NVFP4 双卡 + 官方 Refiner | 按阶段保持模型驻留，减少互相等待；保留官方精修 | 两卡成本、阶段不均衡、传输与队列管理 | 追求较完整生成路径的流式服务实验 |
| LocAvatar 四卡流水线 | 用分层与流水线容纳模型并重叠执行 | 老卡通信和容量约束明显，不能保证 24 FPS | 已有多卡资源的工程研究 |

例如 LocAvatar 的 4×2080 Ti 报告中，流水线将 warm 总耗时从 25.56 秒降至 7.42 秒，对应 16.17 FPS；相对串行改进显著，但仍达不到 24 FPS。单卡“放得下”与多卡“跑得实时”应分开验收。[四卡结果](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/docs/BENCHMARKS.md)

### RTX 4090 的一个具体兼容性缺口

在本文固定的 LocAvatar 版本，Web `NativeWorker.start()` 无条件加入 `--cache-backbone-mxfp8` 与 `--cache-refiner-mxfp8`，而 MXFP8 打包实现对计算能力 major＜10 明确报错。**4090 部署 Web 服务时，应按硬件选择 BF16 路径并核对启动参数。** 这不影响作者单独报告的 4090 BF16 CLI 基准，也不能推广成“4090 无法运行 LocAvatar”。[Web 参数](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/apps/web/server/vidu_live.py#L218-L227)、[硬件检查](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/engines/nvidia/vidu-s3/src/cuda/vidu_avatar.cu#L769-L782)

## 8. 优化建议与验证顺序

### 第一步先锁住任务与质量基线

固定 checkpoint、代码版本、人物素材、音频、提示、seed、主干尺寸、Refiner、VAE、超分、输出帧率和时长。跨框架相同 seed 未必产生相同噪声；需要逐像素核对时，还应固定实际输入张量与随机噪声。

把测试分成两组：一组固定架构比较 BF16 / MXFP8 / NVFP4 的数值与速度；另一组固定最终质量目标比较整套系统。这样既能判断精度优化是否有效，也能评估换 Refiner 或降低主干尺寸是否值得。

### 第二步按瓶颈决定下一项工作

| 观察到的问题 | 优先尝试 | 看什么证明改进 |
| --- | --- | --- |
| 首次加载慢，后续正常 | 转换权重持久化、模型与条件预热 | 冷启动与热启动分开计时 |
| 小 kernel 和重复读写多 | 权重预转换、算子融合、布局整理 | GPU 时间线、kernel 数量、内存带宽 |
| 主干快，Refiner / VAE 阻塞 | 单独优化 VAE、平衡双卡阶段 | 后处理 p95 与队列积压 |
| warm FPS 高，首个回答仍慢 | 缩短首块生成范围，减少整段完成屏障 | 真实新回答的首块可播放时间 |
| 显存不足 | 先减少重复驻留与缓冲，再评估量化、分条或分卡 | 峰值 allocated / reserved、迁移耗时 |
| 平均够快，播放仍卡顿 | 排查重捕获、同步、编码、传输与 GC | 输出间隔分布、欠载次数、客户端缓冲 |

这些是基于架构的排查顺序，不是已经在项目中实现的性能承诺。特别是取消“整段 Backbone 完成后才精修”的屏障，会改变权重驻留、调度和状态管理；不能当成只改一个开关。

### 第三步按硬件安排实验

- **1×5090**：以现有可运行路径做基线；MXFP8 与 NVFP4 的对比需要固定投影覆盖、形状和完整后处理，再看端到端改善是否超过动态量化成本。
- **2×5090，保留官方 Refiner**：优先复现 NVFP4 阶段流水线与 `--compile-vae default`，再用长样例检查阶段平衡。Backbone CUDA Graph 单独作为实验项，记录重新捕获与显存代价。
- **1×4090**：先验证 LocAvatar BF16 配置和 Web 启动参数，给编码与网络留余量。24.39 FPS 只略过 24 FPS 计算预算线，降低分辨率或后处理成本往往比继续压榨微小 kernel 收益更直接。
- **已有多张小显存 GPU**：先量测 PCIe / P2P 与 CPU 暂存路径，再决定分层和流水线；不要按卡数线性推算吞吐。

### 第四步用完整会话验收

质量回归至少覆盖多个身份、侧脸、快速转头、手部遮挡、强表情、长静音与中途改条件，并观察数分钟后的身份和背景漂移。口型同步、闪烁与人类观感要独立评估；单段 SSIM / PSNR 或随机矩阵误差不能替代它们。

性能报告至少保存下面这些字段：

```text
版本：模型 revision、代码 commit、驱动、CUDA、框架
任务：主干 / 精修 / 最终尺寸、FPS、块长、总时长、采样步数
配置：精度、权重 cache、历史 KV、超分、compile、CUDA Graph
资源：GPU 数量和拓扑、峰值 allocated / reserved、CPU 内存
冷启动：加载、转换、编译、条件准备，分别记录
交互：首个实际回答音频、首块可播放画面、取消后停止时间
稳态：输出间隔 p50 / p95 / p99、欠载次数、吞吐、样本数
质量：身份、口型、时序稳定、长程漂移、失败率
```

先消除重复转换与不必要同步，再平衡主干、精修和解码；最后在质量约束内尝试更激进的量化或近似计算。最终应选择能够在目标硬件上持续满足延迟与质量要求的完整配置。

## 9. 继续阅读与版本入口

- [LocAvatar 固定代码版本](https://github.com/locraftapp/locavatar/tree/97451d2de87911ba48c6e2397ea03ca8a73ffba1)与[基准报告](https://github.com/locraftapp/locavatar/blob/97451d2de87911ba48c6e2397ea03ca8a73ffba1/docs/BENCHMARKS.md)：引擎、Web、精度路径和各硬件配置。
- [Vidu S3 NVFP4 固定代码版本](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/tree/211eeba03fed2e74f66367d4eb4d973bdc638c27)与[README](https://github.com/microbluey/vidu-s3-single-gpu-nvfp4/blob/211eeba03fed2e74f66367d4eb4d973bdc638c27/README.md)：量化、缓存、部署与统计范围。
- [Vidu S3 官方代码](https://github.com/shengshu-ai/Vidu-S3/tree/8bbc0e7fa769264212d85b4ab2eb1d3572b6bf85)与[论文](https://arxiv.org/html/2612.05429v1)：底座模型及分块生成设计。
- 站内基础：[自回归与 Diffusion](/learn/ar-vs-diffusion/)、[NVLink 与 PCIe](/learn/nvlink-pcie/)、[模型并行](/learn/parallelism/)。
- 站内专题：[视频模型与榜单](/learn/video-models-landscape/)、[流式交互模型](/learn/streaming-models-landscape/)、[PD 与 KV Cache](/learn/pd-cache-frontier/)。

<style>
  .avatar-figure { margin: 2rem 0; }
  .avatar-figure-scroll { overflow-x: auto; border-radius: 18px; }
  .avatar-figure img { display: block; width: 100%; min-width: 680px; max-width: none; height: auto; }
  .avatar-figure figcaption { margin-top: 0.65rem; color: var(--ink-faint); font-size: 0.82rem; line-height: 1.65; }
</style>
