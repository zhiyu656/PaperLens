# 数据来源与组件

## 出版记录

- [Crossref / Retraction Watch](https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/) 的[公开数据快照](https://gitlab.com/crossref/retraction-watch-data/-/raw/main/retraction_watch.csv?inline=false)用于离线 DOI 查询。web/checks.js 内的索引生成于 2026 年 12 月 19 日，涉及 65,753 个原文 DOI 和 68,856 条出版通知。通知类型包含撤稿、关注声明、更正和恢复。命中通知后应核对通知类型、日期和期刊原文。
- 案例库从 Retraction Watch 按 6 个原因标签各取 10 条。抽样标识为 PaperLens-RW-60-v1。另一组来自 José Luis Ortega（CSIC / UCO）发布的 [RetractBASE 2025 快照](https://osf.io/xtrsb/)，原始元数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。按 6 个讨论类别各选 10 条，抽样标识为 PaperLens-RB-2025-v1。项目对元数据做了筛选、文本清理、中文分类和关联核对，并补充复核建议。
- 两组共 120 个不同的原文 DOI。讨论分类、出版状态与研究者责任应分别判断。定额抽样不能用来估计各刊问题发生率。
- web/assets/references.js 保存合成的数值参考序列。web/sample.js 和根目录 v8-synthetic.zip 供模拟演示使用。

## 浏览器组件

| 组件 | 用途 | 来源和许可 |
| --- | --- | --- |
| PDF.js | PDF 正文与图形解析 | [项目](https://github.com/mozilla/pdf.js) · [Apache 2.0](web/assets/pdfjs-LICENSE.txt) |
| fflate | ZIP 与工作簿解压 | [项目](https://github.com/101arrowz/fflate) · [MIT](web/assets/LICENSE) |
| Lucide | 界面图标 | [项目](https://lucide.dev/) · [ISC 与部分图标的 MIT 许可](web/assets/lucide-LICENSE.txt) |
| FluorescentCells | 荧光细胞示例图 | [公共领域样图及原始说明](https://commons.wikimedia.org/wiki/File:FluorescentCells.jpg) |

可选检索使用 Crossref 与 Europe PMC 等公开来源。Playwright 仅用于自动化测试，未打入网页运行文件。
