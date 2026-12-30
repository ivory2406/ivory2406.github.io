// 每格在放置图里代表一张物理卡，在队列图里代表一份 GPU 配额。
export const symbols = {
  busy: "旧", free: "·", trial: "试", w1: "1", w2: "2",
  train: "训", eval: "评", borrowed: "借", exiting: "退",
};
type Cell = keyof typeof symbols;
interface Lane {
  label: string;
  cells: Cell[];
}
interface Step {
  title: string;
  detail: string;
  lanes: [Lane, Lane];
  status: [string, string];
}
export interface Demo {
  title: string;
  rows: [string, string];
  stages: string[];
  choices: { name: string; steps: Step[] }[];
}

function repeat(value: Cell, count: number): Cell[] {
  return Array.from({ length: count }, () => value);
}

function node(busy: number, worker?: "w1" | "w2" | "trial"): Lane {
  const allocated = worker === "w1" || worker === "w2" ? 4 : 0;
  const cells = repeat("busy", busy);
  if (worker) cells.push(...repeat(worker, 4));
  return {
    label: "空闲 " + (8 - busy - allocated) + " 卡",
    cells: [...cells, ...repeat("free", 8 - cells.length)],
  };
}

const initial: Step = {
  title: "空闲 8 卡，只能放下一个 Pod",
  detail: "每个 Pod 要在同一台机器上拿到 4 张卡。A 放下一个后还剩 2 张，无法和 B 的 2 张拼给另一个 Pod。",
  lanes: [node(2), node(6)], status: ["等待", "等待"],
};
const bound: Step = {
  title: "两个 Pod 都有了节点",
  detail: "这里假设两次绑定都成功。1 号在 A，2 号在 B。此时可能还在拉镜像、加载权重，训练进度仍然是零。",
  lanes: [node(2, "w1"), node(4, "w2")], status: ["绑定 A", "绑定 B"],
};
const running: Step = {
  title: "训练进程会合，第一步才开始",
  detail: "两个 Pod 里的训练进程都已启动，完成通信初始化。图中 1 和 2 各占 4 张卡，A 还剩 2 张可供其他任务使用。",
  lanes: bound.lanes, status: ["训练中", "训练中"],
};

export const placement: Demo = {
  title: "同一个作业，三种放置过程",
  rows: ["节点 A", "节点 B"],
  stages: ["提交", "判断", "等待", "释放", "绑定", "训练"],
  choices: [
    {
      name: "Volcano",
      steps: [initial, {
        title: "先试排，看能否凑齐两个成员",
        detail: "队列允许试排。1 号有位置，2 号放不下。虚线框是候选位置，卡还没分出去。",
        lanes: [node(2, "trial"), node(6)], status: ["试排 A", "无位置"],
      }, {
        title: "只够 1 个，低于成组门槛 2",
        detail: "Volcano 放弃本轮试排，两个 Pod 都不绑定。A 的 6 张空闲卡仍可供其他作业使用。",
        lanes: initial.lanes, status: ["等成组", "等成组"],
      }, {
        title: "B 释放 2 张卡，整组试排成功",
        detail: "B 上的一个旧任务结束。A 能放 1 号，B 能放 2 号，满足最少两个成员的要求，可以提交绑定。",
        lanes: [node(2, "trial"), node(4, "trial")], status: ["试排 A", "试排 B"],
      }, bound, running],
    },
    {
      name: "Kueue",
      steps: [initial, {
        title: "队列有 8 卡配额，允许作业启动",
        detail: "本例不使用拓扑感知。Kueue 为整个作业预留配额，检查通过后解除挂起。Job 控制器可以创建两个 Pod。",
        lanes: initial.lanes, status: ["待放置", "待放置"],
      }, {
        title: "作业已准入，只有一个 Pod 绑定",
        detail: "普通逐 Pod 调度把 1 号放在 A。A 和 B 各剩 2 张，2 号仍在等待。1 号占着 4 张卡，暂时无法开始同步训练。",
        lanes: [node(2, "w1"), node(6)], status: ["绑定 A", "待放置"],
      }, {
        title: "B 释放 2 张卡，2 号终于放得下",
        detail: "假设旧任务在就绪超时前结束。调度器可以重新尝试放置 2 号，1 号仍占用原来的 4 张卡。",
        lanes: [node(2, "w1"), node(4)], status: ["绑定 A", "待放置"],
      }, bound, running],
    },
    {
      name: "Kueue + TAS",
      steps: [initial, {
        title: "准入时先看每台机器能放几个 Pod",
        detail: "两台机器在同一机架，拓扑细到节点。Kueue 计算 A 可容纳 1 个，B 可容纳 0 个，合计不足 2 个。",
        lanes: initial.lanes, status: ["等准入", "等准入"],
      }, {
        title: "拓扑容量不足，作业继续挂起",
        detail: "即使队列的配额够用，整组也没有合适的拓扑分配方案。Job 控制器还没创建这两个 Pod。",
        lanes: initial.lanes, status: ["等准入", "等准入"],
      }, {
        title: "B 释放 2 张卡，准入检查通过",
        detail: "现在同一机架内有两个合适的位置。Kueue 给出拓扑分配并放行作业，后续由 Pod 调度器完成绑定。",
        lanes: [node(2), node(4)], status: ["计划 A", "计划 B"],
      }, bound, running],
    },
  ],
};

// 账本只描述配额占用，不表示某个团队独占某台机器。
const evalQuota: Lane = { label: "自用 8", cells: repeat("eval", 8) };
const idle: Lane = { label: "空闲 8，可借 4", cells: repeat("free", 8) };
const lent: Lane = { label: "借出 4，空闲 4", cells: [...repeat("borrowed", 4), ...repeat("free", 4)] };
const beforeReclaim: Step[] = [
  {
    title: "两支团队各有 8 卡标称配额",
    detail: "训练队列空闲，最多允许借出 4 份。评测队列正在用自己的 8 份配额跑一项常规评测，与训练同优先级。",
    lanes: [idle, evalQuota], status: ["空闲", "使用 8"],
  },
  {
    title: "评测再借 4 份，合计使用 12 份",
    detail: "新来一个可中断的低优先级评测，单独申请 4 张卡。两个队列允许共享，本次借用在双方上限内。",
    lanes: [lent, evalQuota], status: ["空闲", "使用 12"],
  },
  {
    title: "训练要 8 份，还差 4 份",
    detail: "训练提交一个优先级更高、必须一次拿齐 8 份配额的作业。现在只有 4 份可用，能否收回借出的部分？",
    lanes: [lent, evalQuota], status: ["等待 8", "使用 12"],
  },
];

export const quota: Demo = {
  title: "借出的 4 份配额，何时能回来？",
  rows: ["训练份额", "评测份额"],
  stages: ["初始", "借出", "申请", "决策", "结果"],
  choices: [
    {
      name: "可抢占低优先级",
      steps: [...beforeReclaim, {
        title: "选中低优先级评测，通知它退出",
        detail: "只驱逐后来的 4 卡评测作业。此刻它还在退出，训练作业继续等。原先的 8 卡评测不受影响。",
        lanes: [{ label: "归还中 4", cells: [...repeat("exiting", 4), ...repeat("free", 4)] }, evalQuota],
        status: ["等待 8", "8 在用，4 退出"],
      }, {
        title: "配额释放后，训练获准使用 8 份",
        detail: "训练拿到全部 8 份配额。低优先级评测按策略重新排队，能从哪一步恢复取决于它保存了什么进度。",
        lanes: [{ label: "自用 8", cells: repeat("train", 8) }, evalQuota],
        status: ["使用 8", "使用 8"],
      }],
    },
    {
      name: "不主动回收",
      steps: [...beforeReclaim, {
        title: "策略禁止跨队列回收",
        detail: "即使训练优先级更高，这条策略也不允许它提前驱逐借用方。评测仍占 12 份配额。",
        lanes: [lent, evalQuota], status: ["等待 8", "使用 12"],
      }, {
        title: "评测尚未结束，训练继续等",
        detail: "此时空着的 4 份配额仍不够启动训练。等评测释放足够的配额，训练才有机会通过准入。",
        lanes: [lent, evalQuota], status: ["等待 8", "使用 12"],
      }],
    },
  ],
};
