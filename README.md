# 研鉴 PaperLens V11 · 论文审查与证据复核工作台

一次选择论文正文和附件，浏览器会生成线索清单。复核者可查看对应的页码、表格位置或代码片段，记录处理结果，再下载独立的 HTML 报告。

[在讯飞 AStudio 体验 V10](https://astudio-site-prod.xfyun.cn/artifact/proj_01a28d9b72024ee07ac2/index.html) · [下载 V11 源码与模拟样例](https://github.com/zhiyu656/PaperLens/archive/refs/heads/main.zip)

在线版可体验论文导入和疑点定位。要验证 V11 的复核进度统计和保存修复，请下载此仓库并在本地运行。

## 快速演示

完整解压后，用 Microsoft Edge 打开 [web/index.html](web/index.html)。保留 web 内部目录结构。首屏点「试用示例论文」即可运行，无需账号、服务器或模型密钥。请勿直接在压缩包里双击网页。

| 演示材料 | 复现方式 | 本版实测 |
| --- | --- | --- |
| 内置模拟论文 | 首页点「试用示例论文」 | 解析 2 页 PDF，生成 8 条线索 |
| [模拟补充材料](v8-synthetic.zip) | 直接选择该 ZIP，不必再次解压 | 提取 3 份材料，生成 2 条线索 |
| 复核与导出 | 将上面两条分别设为「需补材料」和「误报」，下载完整报告 | 网页与下载报告均为待处理 1 条、已复核 1 条 |

可对照 [模拟报告](V11-模拟数据复核报告.html)、[手机宽度预览](V11-手机报告预览.png) 和 [复核进度说明](复核进度模块说明.md)。模拟数据中的结果仅演示操作。线索需要人工核对，未检出也不能证明材料没有问题。

## 源码导读

网页使用原生 JavaScript、HTML 和 CSS。web 内的业务源码可直接阅读和编辑。源文件按 index.html 中的顺序加载。

| 入口 | 主要职责 |
| --- | --- |
| [web/review.js](web/review.js) | 文件导入、报告概览、状态归一化和复核统计 |
| [web/app.js](web/app.js) | 线索筛选、证据展示、记录保存、HTML 报告导出 |
| [web/audit.js](web/audit.js) | PDF 图形提取、表格检查、统计量与数据集划分核对 |
| [web/sources.js](web/sources.js) | ZIP 展开、公式与代码比对、引文及公开材料对照 |
| [web/sequence.js](web/sequence.js) 和 [web/analysis.js](web/analysis.js) | 后台线程中的序列比对与结果整理 |
| [rules/](rules/) | 6 个独立规则模块。core-checks 处理文件、统计与图像初筛，notices 处理出版状态，texture、forensics、overlap 和 blot-comparison 处理图像候选 |
| [web/rw-library.js](web/rw-library.js) 和 [web/rw-data.js](web/rw-data.js) | 两组各 60 篇的案例数据、匹配与检索 |
| [web/assets/](web/assets/) | PDF 解析器、解压库、图标、样图、参考序列及许可证 |

启动网页无需构建。web/checks.js 包含 6 个规则模块及离线出版通知索引。修改规则时编辑 rules 内的源码，保留 web/checks.js 中的数据快照，再运行下面的命令。其余网页文件可以直接修改。

```sh
node build-rules.cjs --write
node build-rules.cjs
```

第一条将规则写回 web/checks.js，第二条只检查文件引用、脚本语法、索引条数与模块一致性。独立部署只需上传 web 文件夹中的全部内容，以 index.html 为入口。

## 可选自动化测试

本地测试环境使用 Node.js 24、Playwright 1.62.1 和 Microsoft Edge。若已安装 Node.js、npm 和 Edge，可在源码包根目录运行以下命令。安装测试依赖需要网络。

```sh
npm install
npm test
```

[verify-browser.cjs](verify-browser.cjs) 在独立浏览器环境中禁用网络，检查案例 DOI 去重、附件解析、筛选、保存恢复、手机宽度、导出一致性、异常状态和内置 PDF。成功结束时显示 PASS。测试不评估真实论文的检出率。

## 范围与来源

文件和复核记录使用当前浏览器的 IndexedDB 和本地存储。切换浏览器、站点或文件路径后可能无法读取之前的历史。导出报告可能含有原文、图像和复核备注，分享前请检查。联网查询会向外部来源发送相应的 DOI、检索词或公开材料请求，访问受网络与跨域策略影响。

本项目沿用既有 V10 网页。AStudio 参与 V11 复核进度功能开发、样式调整及兼容性修复。Codex 参与前期开发、问题定位、测试与交付整理。网页的本地检测依靠代码规则，辅助复核包可供 AStudio 或 Spark 使用。运行网页无需调用大模型接口。

数据快照与第三方组件详见 [SOURCES.md](SOURCES.md)。
