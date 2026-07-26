# ivory2406.github.io

面向零基础读者的 AI Infra 学习网站，使用 Astro 构建并通过 GitHub Pages 发布。

首批内容：

- Diffusion：一张图看懂文生图推理
- PD 分离：LLM 为什么要拆成两个阶段

## 本地开发

```bash
npm install
npm run dev
```

构建生产版本：

```bash
npm run build
npm run preview
```

## 内容同步

PD 分离文章来源于本地技术总结，可通过脚本重新导入：

```bash
node scripts/import-pd-article.mjs /path/to/PD分离_关键论文与实践指南.md
```

## 发布

推送到 `main` 分支后，`.github/workflows/deploy.yml` 会构建并发布 GitHub Pages。
仓库 Pages 设置中的 Source 需要选择 **GitHub Actions**。
