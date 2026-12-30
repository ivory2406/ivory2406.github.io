// The home page, directory and reading paths share one list of published articles.
// Keep planned lessons in the reading paths until they have a page.
interface Article {
  href: string;
  chapter: string;
  title: string;
  description: string;
  tags: string[];
  readingTime: string;
  accent?: "warm";
}

interface Topic {
  title: string;
  description: string;
  articles: Article[];
}

export const topics = {
  models: {
    title: "生成模型基础",
    description: "从图像去噪到视频生成，理解扩散和自回归的关键区别。",
    articles: [
      {
        href: "/learn/diffusion/",
        chapter: "01 · MODEL INFERENCE",
        title: "Diffusion：一张图看懂文生图推理",
        description: "从 prompt 到图片，拆解 Tokenizer、CLIP、UNet、Scheduler 与 VAE 的完整数据流。",
        tags: ["Stable Diffusion", "CLIP", "UNet", "VAE", "Scheduler", "CFG", "APG"],
        readingTime: "约 15 分钟",
      },
      {
        href: "/learn/ar-vs-diffusion/",
        chapter: "01·B · VIDEO GENERATION",
        title: "自回归 vs Diffusion：视频为什么有两条生成路线",
        description: "从注意力的平方复杂度出发，理解为什么长视频难、流式模型为什么转向自回归，并梳理近两年关键论文。",
        tags: ["Video Generation", "DiT", "Autoregressive", "KV Cache", "Self Forcing", "Streaming", "视频生成"],
        readingTime: "约 20 分钟",
        accent: "warm",
      },
    ],
  },
  inference: {
    title: "推理服务与缓存",
    description: "拆解大模型请求，比较 KV Cache 的复用、传输与部署方案。",
    articles: [
      {
        href: "/learn/pd-disaggregation/",
        chapter: "02 · LLM SERVING",
        title: "PD 分离：LLM 为什么要拆成两个阶段",
        description: "理解 Prefill、Decode、KV Cache、TTFT 与 TPOT，并走到生产调度、网络和成本取舍。",
        tags: ["LLM Serving", "Prefill / Decode", "KV Cache", "SLO", "RDMA"],
        readingTime: "约 35 分钟",
        accent: "warm",
      },
      {
        href: "/learn/umbp/",
        chapter: "02·B · KV CACHE",
        title: "UMBP：把 KV Cache 留在 NVMe，为什么能加速推理",
        description: "从长会话的重复 Prefill 出发，理解分层缓存、透明卸载、异步恢复与 NVMe 性能边界。",
        tags: ["KV Cache", "NVMe", "AMD MoRI", "vLLM", "LLM Serving"],
        readingTime: "约 15 分钟",
      },
      {
        href: "/learn/pd-cache-frontier/",
        chapter: "02·C · CACHE SYSTEMS",
        title: "PD 分离的新核心：让 KV Cache 可复用、可搬运、可调度",
        description: "从前缀复用、缓存路由到跨节点传输与分层存储，梳理最新实现、兼容边界及 SLO 下的性能评价。",
        tags: ["PD 分离", "KV Cache", "Cache-aware Routing", "NIXL", "分层存储", "Mooncake", "LMCache", "Dynamo"],
        readingTime: "约 18 分钟",
        accent: "warm",
      },
      {
        href: "/learn/vllm-pd-mtp/",
        chapter: "02·D · SERVING LAB",
        title: "vLLM 的 PD 分离怎么配？从 MTP 到 DSpark",
        description: "拖动草稿深度，观察一次验证能输出几个 token。估算 P/D 副本数，再用双卡 NIXL 示例跑通请求。",
        tags: ["vLLM", "MTP", "DSpark", "NIXL", "容量规划"],
        readingTime: "约 12 分钟",
      },
    ],
  },
  hardware: {
    title: "GPU 硬件与通信",
    description: "先算用卡成本，再看卡间带宽、互联拓扑和集合通信。",
    articles: [
      {
        href: "/learn/gpu-cost/",
        chapter: "03·0 · HARDWARE COST",
        title: "GPU 成本速查：英伟达与国产卡的租金、电费和使用者",
        description: "对比 H100 到 Rubin 的单卡性能与整柜容量，查阅英伟达和国产卡的租金、电费及应用案例。",
        tags: ["GPU", "NPU", "算力租赁", "TCO", "昇腾", "英伟达", "电费"],
        readingTime: "约 11 分钟",
        accent: "warm",
      },
      {
        href: "/learn/nvlink-pcie/",
        chapter: "03 · GPU INTERCONNECT",
        title: "NVLink 与 PCIe：GPU 之间的路有多重要",
        description: "结合 P2P、NVSwitch 与真实拓扑，比较不同互联方式对多卡性能的影响。",
        tags: ["NVLink", "NVSwitch", "PCIe", "GPU P2P", "Topology"],
        readingTime: "约 15 分钟",
      },
      {
        href: "/learn/nccl/",
        chapter: "04 · COMMUNICATION",
        title: "NCCL：多张 GPU 如何一起说话",
        description: "从 AllReduce、AllGather 到 All-to-All，理解 NCCL 的算法、协议与传输路径。",
        tags: ["NCCL", "Collective", "AllReduce", "All-to-All", "RDMA"],
        readingTime: "约 18 分钟",
        accent: "warm",
      },
    ],
  },
  parallelism: {
    title: "并行计算与训练",
    description: "把模型和训练状态分到多张 GPU 上，观察显存与通信开销。",
    articles: [
      {
        href: "/learn/parallelism/",
        chapter: "05 · DISTRIBUTED",
        title: "TP / DP / EP：模型到底拆什么",
        description: "统一理解 Tensor、Data 与 Expert Parallelism，并分析 vLLM 在 PCIe 下的 EP 瓶颈。",
        tags: ["Tensor Parallel", "Data Parallel", "Expert Parallel", "MoE", "vLLM", "TP", "DP", "EP", "张量并行"],
        readingTime: "约 22 分钟",
      },
      {
        href: "/learn/fsdp/",
        chapter: "05·B · TRAINING",
        title: "动画看懂 FSDP：四张 GPU 怎么分工？",
        description: "同一个四层模型，按层切、按矩阵切和按参数分片有什么区别？跟着一行权重，走完从收集到更新的九步动画。",
        tags: ["FSDP", "流水线并行", "张量并行", "PyTorch", "TP", "PP", "交互动画"],
        readingTime: "约 4 分钟",
        accent: "warm",
      },
    ],
  },
  scheduling: {
    title: "GPU 调度与工作流",
    description: "从作业排队、资源分配到批量处理视频，找出 GPU 空等的原因。",
    articles: [
      {
        href: "/learn/idle-gpu-workflows/",
        chapter: "08 · DATA WORKFLOWS",
        title: "闲时 GPU 工作流：让 CPU 管数据，让 GPU 专心跑 batch",
        description: "比较 Ray、字节多模态实践与相关开源框架，理解 batch、抢占及 CPU/GPU 资源生命周期。",
        tags: ["Ray Data", "GPU 利用率", "多模态数据", "Kueue", "Workflow", "Ray", "Batch", "GPU 调度"],
        readingTime: "约 18 分钟",
      },
      {
        href: "/learn/gpu-scheduling/",
        chapter: "08·B · GPU SCHEDULING",
        title: "Volcano 和 Kueue 怎么调度 GPU？",
        description: "明明空着 8 张卡，为什么训练还在等？用两组交互动图对比成组调度、拓扑感知准入和跨队列抢占，再读两份 YAML。",
        tags: ["GPU 调度", "Kubernetes", "Volcano", "Kueue", "Ray"],
        readingTime: "约 14 分钟",
        accent: "warm",
      },
    ],
  },
  storage: {
    title: "分布式存储",
    description: "追踪训练数据、模型权重和检查点在存储与计算节点间的流动。",
    articles: [
      {
        href: "/learn/seaweedfs/",
        chapter: "09 · STORAGE",
        title: "SeaweedFS：把多模态数据留在存储层，让 GPU 专心计算",
        description: "用一张图分清 Master、Volume、Filer、S3 与元数据数据库，理解共享存储如何服务数据流水线。",
        tags: ["SeaweedFS", "Object Storage", "S3", "Multimodal Data", "CPU / GPU", "对象存储", "数据流水线"],
        readingTime: "约 13 分钟",
        accent: "warm",
      },
      {
        href: "/learn/alluxio-vs-juicefs/",
        chapter: "09·B · DISTRIBUTED STORAGE",
        title: "Alluxio 和 JuiceFS 怎么选？",
        description: "切换四种读取方式，看权重分发、训练取数与检查点读写各自需要什么。对照百度 BOS、SeaweedFS 和业界实践。",
        tags: ["分布式存储", "Alluxio", "JuiceFS", "权重分发", "训练数据", "BOS", "SeaweedFS"],
        readingTime: "约 12 分钟",
      },
    ],
  },
  audio: {
    title: "语音与实时交互",
    description: "从语音判停、流式输入到全双工对话，比较实时模型的能力。",
    articles: [
      {
        href: "/learn/voice-interaction/",
        chapter: "10 · VOICE SYSTEMS",
        title: "语音交互：从 VAD 判停到流式输入与全双工",
        description: "比较轮次式级联、流式输入和全双工，梳理 Qwen Audio 3.1 Live 的前台对话与后台任务。",
        tags: ["Voice AI", "VAD", "Streaming", "Full Duplex", "Qwen Audio", "全双工", "Qwen Live"],
        readingTime: "约 14 分钟",
        accent: "warm",
      },
      {
        href: "/learn/nuance-full-duplex/",
        chapter: "10·B · CASE STUDY",
        title: "Nuance Nuplex：全双工如何让 AI 边听、边看、边回应",
        description: "从官方研究预览理解同时听说、自然接话与打断，并区分可体验能力、API 与开源范围。",
        tags: ["Nuance Labs", "Nuplex", "Full Duplex", "Avatar", "Voice AI", "Nuance", "Emma"],
        readingTime: "约 12 分钟",
      },
      {
        href: "/learn/streaming-models-landscape/",
        chapter: "11 · STREAMING MODELS",
        title: "流式模型选型：开放权重、全双工与最新语音榜单",
        description: "比较实时语音与流式多模态模型的输入输出、全双工能力、开放权重和公开评测。",
        tags: ["Streaming", "Full Duplex", "Open Weights", "Speech Benchmark", "流式语音", "多模态", "全双工", "模型选型"],
        readingTime: "约 16 分钟",
      },
    ],
  },
  video: {
    title: "视频理解、生成与世界模型",
    description: "查模型与榜单，从可控视频生成读到机器人如何预测动作后果。",
    articles: [
      {
        href: "/learn/video-models-landscape/",
        chapter: "12 · VIDEO MODELS",
        title: "视频生成模型地图：开放权重、流式生成与最新榜单",
        description: "梳理文生视频、图生视频、音视频联合与流式生成，按版本和许可核对开放模型，正确阅读质量榜单。",
        tags: ["Video Generation", "Open Weights", "Audio-Video", "Streaming", "Leaderboard", "视频生成", "开放权重", "Elo", "VBench"],
        readingTime: "约 18 分钟",
        accent: "warm",
      },
      {
        href: "/learn/avatar-acceleration/",
        chapter: "13 · AVATAR ACCELERATION",
        title: "LocAvatar 与 Vidu S3 NVFP4 的加速优化",
        description: "对比真实分辨率、权重精度、VAE 与多卡流水线，读懂首块延迟和稳态 FPS，按硬件与质量目标选择优化路径。",
        tags: ["Vidu S3 Avatar", "MXFP8", "NVFP4", "Pipeline", "RTX 5090", "数字人"],
        readingTime: "约 20 分钟",
      },
      {
        href: "/learn/video-models-top10/",
        chapter: "14 · VIDEO RANKINGS",
        title: "视频生成基模 Top 10",
        description: "用四份榜单分清模型家族、文生图生质量和调用热度，读懂 Elo，并核对 Seedance 新版和厂商计划。",
        tags: ["Elo", "HappyWan", "Seedance", "MiniMax H3", "模型选型"],
        readingTime: "约 9 分钟",
        accent: "warm",
      },
      {
        href: "/learn/coding-for-video/",
        chapter: "15 · CODING FOR VIDEO",
        title: "Coding for Video，用代码理解和生成视频",
        description: "用六秒的货车过闸动画实测四帧之差。结合 VideoPkg、Video-Coder 和 PROFIT，读懂视频取证、可控生成、预训练和后训练。",
        tags: ["视频理解", "视频生成", "预训练", "后训练", "Coding Agent", "可控生成"],
        readingTime: "约 20 分钟",
        accent: "warm",
      },
      {
        href: "/learn/open-world-models/",
        chapter: "16 · WORLD MODELS",
        title: "开源世界模型调研与 Motubrain 2.0 五榜追踪",
        description: "拉开一个抽屉，看懂视频、空间、潜在状态和动作预测。对照十个开源项目，再核实 Motubrain 2.0 的五项榜单与真机表现。",
        tags: ["世界模型", "World Model", "具身智能", "WAM", "Motubrain", "Benchmark"],
        readingTime: "约 14 分钟",
      },
    ],
  },
  skills: {
    title: "工程实践手册",
    description: "跟着实际案例澄清 Agent 需求，或动手微调多模态模型。",
    articles: [
      {
        href: "/skills/grilling/",
        chapter: "S05 · REQUIREMENTS",
        title: "Grilling：让 Agent 把模糊想法问成可执行决策",
        description: "理解设计树、分轮追问和事实查证，用闲时 GPU 项目演示如何推进需求澄清与验收。",
        tags: ["Agent Skills", "Grilling", "需求澄清", "设计决策"],
        readingTime: "约 10 分钟",
        accent: "warm",
      },
      {
        href: "/skills/qwen3-vl-lora/",
        chapter: "S01 · PEFT",
        title: "给 Qwen3-VL 的视觉投影层做 LoRA",
        description: "用 Transformers、PEFT 和 DeepSpeed 定位视觉投影层，设置训练目标并保存 adapter。",
        tags: ["LoRA", "PEFT", "Qwen3-VL", "DeepSpeed", "VLM", "多模态"],
        readingTime: "约 22 分钟",
      },
    ],
  },
} satisfies Record<string, Topic>;

export const directory = Object.entries(topics).map(([id, topic], index) => ({
  ...topic,
  id,
  number: String(index + 1).padStart(2, "0"),
  href: `/articles/#${id}`,
}));

export const articleCount = directory.reduce((sum, topic) => sum + topic.articles.length, 0);

export function topicFor(path: string) {
  return directory.find(({ articles }) => articles.some(({ href }) => href === path));
}
