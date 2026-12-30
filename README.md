# ivory2406.github.io

面向零基础读者的 AI Infra 学习网站，使用 Astro 构建并通过 GitHub Pages 发布。

## 文章目录

[文章目录](src/pages/articles/index.astro)按主题汇总已发布文章。首页、学习路径与 Skills 共用 [src/data/catalog.ts](src/data/catalog.ts) 的标题、摘要、标签和阅读时间。

新增文章时，在 `src/pages/learn/<slug>/` 或 `src/pages/skills/<slug>/` 下创建 `index.astro` 或 `index.md`，再把文章登记到对应主题的 `articles` 列表中。列表顺序决定主题内的阅读顺序。新增主题时也要在学习路径或 Skills 页面中安排位置。计划稿保留在相应路径页，发布时再移入清单。

运行 `npm run build` 会检查文章是否漏收、重复或指向不存在的页面。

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
