// 核对日期 2026-12-30。保留展示精度，按来源榜单的排名顺序记录。
type Ranking = [model: string, value: string][];
type Board = {
  id: string;
  title: string;
  question: string;
  protocol: string;
  launch: Ranking;
  comparison: Ranking;
  metric: string;
  source: string;
  url: string;
  finding: string;
  check: string;
  guide: string;
};

export const repo = "https://github.com/shengshu-ai/Motubrain-2.0";
export const docs = repo + "/blob/main/docs/benchmarks/";
export const release = "https://www.motubrain.com/zh/motubrain-2/";
const model = "Motubrain 2.0";

export const boards: Board[] = [
  {
    id: "robocasa365", title: "RoboCasa365", question: "学过开柜门，能组合出新家务吗？",
    protocol: "多任务赛道选取 50 个厨房任务，18 个已见原子任务、16 个已见组合、16 个未见组合。每个任务权重相同。",
    launch: [[model,"64.7"],["Awomo-0.5I","64.4"],["minionx","62.6"],["Awomo-0.5V","62.5"],["WorldDreamer v5","57.5"]],
    comparison: [["TermiAgent-RSI","93.2"],["HexaShell","77.1"],["Xiaomi-Robotics-2","69.2"],["Cog-WM LHMM","65.2"],[model,"62.1"]],
    metric: "成功率 %", source: "官方总榜 · 12 月 24 日", url: "https://robocasa.ai/leaderboard.html",
    finding: "官方总榜含 Agent，Motubrain 列第 5。仅保留非 Agent 条目时，排在 Xiaomi-Robotics-2 之后。官方提交的已见原子任务为 83.5%，未见组合只剩 35.2%。选家务机器人时，应重点测步骤重新组合后的完成率。",
    check: "发布页领先 0.3 个百分点。仓库三种随机种子的均值仍为 64.7%，但对比表加入了 GR00T 2（67.2%）。主办方记录的是 11 月 10 日在 v1.0.1 下的另一份提交。不能把两次记录相减，当成模型性能退化。",
    guide: "robocasa365.md",
  },
  {
    id: "robodojo", title: "RoboDojo", question: "双臂会配合，换个说法还能听懂吗？",
    protocol: "仿真赛道包含 42 个双臂任务。发布页只平均泛化、记忆、精细操作、长程四项。官方完整评测还计入开放词汇（Open）。",
    launch: [[model,"40.91"],["VPP2","39.31"],["WALL-OSS-1.0-lite","38.82"],["Simate-β","32.82"],["Awomo-0.5","31.33"]],
    comparison: [["PhysBrain-1.5-VLA-3B","50.47"],["EffectWAM-Preview","47.45"],["GigaBrain-0.8-WAM-Preview","45.38"],["WALL-WM-2.0-Preview","44.80"],["Era0","43.80"],["WorldScape Policy 2.5-Preview","42.45"],[model,"41.28"]],
    metric: "Score 分", source: "官方仿真策略榜 · 按得分", url: "https://robodojo-benchmark.com/",
    finding: "官方仿真策略榜按任务得分排，Motubrain 得 41.28 分，列第 7。按完整完成任务的成功率（SR）看，它的记忆项为 52.89%，开放词汇只有 5.92%。同一个物品换名称、属性或描述，是值得单测的失败场景。",
    check: "仓库中有 Isaac Sim 环境与推理配置，指南仍标注需要端到端验证。复现时保存每一维成功次数和进度分，避免用其中一列推算另一列。",
    guide: "robodojo.md",
  },
  {
    id: "libero-plus", title: "LIBERO-Plus", question: "换相机、灯光或摆放位置，还会抓吗？",
    protocol: "40 个操作任务，改变机械臂初始状态、语言、光照、背景、噪声、布局和相机，共 10,030 个测试变体。按全部变体统计成功率。",
    launch: [[model,"95.1"],["PICA-WAM","93.3"],["InternW0-Δ","92.8"],["Qwen-RobotManip-Context","91.4"],["InternVLA-A1.5","84.8"]],
    comparison: [["光照","99.8"],["背景","98.3"],["噪声","97.3"],["相机","94.5"],["机械臂初始状态","94.2"],["语言","93.4"],["布局","90.2"]],
    metric: "成功率 %", source: "仓库表 13 · 本模型分项", url: docs + "evaluation.md#libero-plus",
    finding: "四步模型完成 9,538 个变体，领先表中第二名 1.8 个百分点。光照项 99.8%，布局项 90.2%。如果现场常挪动料箱，优先验证摆放位置变化，平均数会掩盖这类损失。",
    check: "教师微调和学生蒸馏用了同一批 1,712 条示范。复测应锁定外部相机、右腕相机和历史帧采样规则。仓库对比表的前三名与发布页一致。",
    guide: "libero-plus.md",
  },
  {
    id: "ebench", title: "EBench", question: "走到目标旁边，能把操作做完吗？",
    protocol: "19 个移动操作任务和 7 个桌面灵巧操作任务，共 510 个回合。总成功率按 26 个任务平均。Score 会为中间进展给分。",
    launch: [[model,"73.5"],["PICA-WAM","61.4"],["OpenWAM-α","55.3"],["Vela","49.7"],["InternW0-Δ","49.2"]],
    comparison: [["SimplEvo","81.7"],[model,"73.5"],["Motubrain 2.0 Nano","62.5"],["PICA-WAM","61.4"],["OpenWAM-Alpha","55.3"]],
    metric: "成功率 %", source: "官方总榜 · 含 Agent", url: "https://internrobotics.shlab.org.cn/eval/evaluation-list",
    finding: "SimplEvo 以 Agent 系统参赛。Motubrain 2.0 在混合总榜第 2，在这份榜的 WAM 中第 1。它的任务进度得分为 83.5，完整成功率为 73.5%。同一榜中 Nano 为 62.5%，选小模型前要衡量这 11 个百分点。",
    check: "报告中的四视角模型在移动和桌面任务上分别为 72.7% 和 75.7%。三视角实验的整体成功率为 70.1%。少一路相机能节约编码成本，也可能丢掉关键接触信息。",
    guide: "ebench.md",
  },
  {
    id: "vlabench", title: "VLABench", question: "听懂指令后，能把正确的东西拿起来吗？",
    protocol: "10 个任务，2,460 个固定场景。分别考分布内、跨类别、常识、语义指令、未见纹理。先在组内按任务平均，再对五组等权平均。",
    launch: [[model,"67.08"],["Xiaomi-Robotics-1","59.10"],["OpenWAM-α","58.90"],["ERVLA","53.20"],["Bridge-WA","52.80"]],
    comparison: [[model + " DMD","67.08"],[model + " 教师","65.04"],["Xiaomi-Robotics-1","59.10"],["OpenWAM-α","58.90"],["ERVLA","53.20"]],
    metric: "成功率 %", source: "仓库对比表 · 含教师模型", url: docs + "evaluation.md#vlabench",
    finding: "四步蒸馏学生比 30 步教师高 2.04 个百分点。未见纹理由 72.8% 提至 78.0%，跨类别仍只有 45.6%。这提醒我们要分别测试换包装和换物品种类。",
    check: "意图得分 IS 从 68.80 变为 68.76，整体成功率上升不能直接归因于语言理解增强。仓库公开了权重、协议和结果，评测目录尚未提供这一项的完整运行指南。",
    guide: "evaluation.md#vlabench",
  },
];
