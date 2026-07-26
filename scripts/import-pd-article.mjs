import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath =
  process.argv[2] ??
  "/Users/qing/Desktop/相关技术/private/summary/20260723/PD分离_关键论文与实践指南.md";
const outputPath = resolve(
  projectRoot,
  "src/pages/learn/pd-disaggregation/index.md",
);

const source = await readFile(sourcePath, "utf8");
const body = source
  .replace(/^# .+\n+/, "")
  .replaceAll("Time To First Token", "Time to First Token")
  .trim();

const frontmatter = `---
layout: ../../../layouts/ArticleLayout.astro
title: "PD 分离：LLM 为什么要拆成两个阶段"
description: "从 Prefill、Decode 和 KV Cache 开始，理解 TTFT、TPOT、数据传输、全局调度与生产落地。"
chapter: "02"
readingTime: "约 35 分钟"
difficulty: "从入门到工程"
updated: "2026-07-24"
tags:
  - LLM Serving
  - Prefill / Decode
  - KV Cache
  - SLO
  - RDMA
---

`;

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, frontmatter + body + "\n", "utf8");

console.log(`Imported PD article to ${outputPath}`);
