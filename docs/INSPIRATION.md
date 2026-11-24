# 开源方案调研与借鉴

日期：2026-11-24。范围：与本插件重叠的 API 客户端、工作流执行历史、测试报告和 OpenAPI 质量工具。只采用官方文档可核实的信息；未找到可靠来源的方案不写入结论。

## 结论

0.5.0 落地了两项低风险、不改变执行引擎的改进：

1. **运行历史回放**：借鉴 n8n 的 execution history。工具列出当前流程最近 20 次运行，选中后直接载入快照，在同一运行面板中查看，不重新发请求。
2. **CLI 自包含 HTML 报告**：借鉴 Bruno、Allure 和 Playwright 的 reporter 思路。`--format html` 输出单个文件，内联 CSS、无脚本和外链，含摘要、基线/对比、flake 历史、逐步结果、失败断言与错误，可直接归档到 CI。

暂不引入 OpenAPI 规则检查（Spectral）和自动重试判定；它们需要新的规则引擎或执行语义，留作后续评估。

## 方案对照

### Bruno

- 来源：https://docs.usebruno.com/llms.txt
- 提供 collection、import/export、CLI 运行，以及 JSON/JUnit/HTML 报告。
- 借鉴：报告是运行结果的独立呈现层，CLI 与 GUI 共用同一份数据；HTML 报告应可直接归档，不依赖服务端。
- 落地：`src/host/report-html.js` 的 `renderHtmlReport(report)`，CLI 的 `--format html --out <file>`。没有引入 Bruno 的 collection 格式，保持现有 store schema。

### n8n

- 来源：https://docs.n8n.io/workflows/executions/
- 提供全部执行、单工作流执行历史、按状态过滤，以及从历史执行复制数据重跑。
- 借鉴：历史执行首先是可浏览、可回放的数据，不应为了“再看一次”重新产生副作用；实时与回放应共用同一套展示模型。
- 落地：`GET /runs?flowId=` 拉取最近 20 次运行，`GET /runs/:id` 取快照；`FlowRunPanel` 的「运行历史」把快照载入同一运行面板，不重发请求。重跑仍由用户显式点击“运行”触发。0.7.0 移除画布后，历史入口保留在运行面板。

### Allure

- 来源：https://allurereport.org/docs/v2/
- 强调 test stability、history and retries、categories、attachments 和 timeline。
- 借鉴：报告不仅列本次结果，还要能回答“这一步以前是否失败”“是否反复波动”。0.3.1 已实现 baseline/comparison/flake，0.5.0 把这些字段带入 HTML 报告。
- 未落地：附件归档和 categories 规则；当前失败信息以文本和断言详情呈现。

### Playwright

- 来源：https://playwright.dev/docs/test-reporters
- 支持多 reporter、retries 和 trace viewer；报告可以在 CI 中作为产物保存。
- 借鉴：面向 CI 的报告应是单文件、无需额外服务；trace/回放是独立于报告的能力。
- 落地：HTML 单文件、无脚本依赖；运行时间线承担“看执行过程”的角色。0.7.0 移除画布回放游标后，仍保留逐步时间线与历史快照；暂不引入 trace 文件格式。

### Spectral

- 来源：https://docs.stoplight.io/docs/spectral/674b27b261c3c-overview
- 基于规则集 lint OpenAPI，可自定义规则和严重级别。
- 评估：与现有 OpenAPI 导入互补，但需要规则编辑器、规则集版本和诊断定位；不属于 0.5.0 的最小闭环。
- 后续候选：先做只读 lint（operationId 唯一、错误响应、示例与 schema 一致），再考虑规则配置。

### Hoppscotch

- 计划核对 collections/features 文档，但对应 URL 返回 404，未能取得可引用的官方页面，因此不作为借鉴依据。

## 后续候选

| 候选项 | 价值 | 成本/风险 | 建议 |
| --- | --- | --- | --- |
| OpenAPI 只读 lint | 提前发现规范和示例问题 | 需要规则引擎与诊断 UI | 0.6 评估 |
| 历史运行对比选择器 | 任意两次运行对比，而非仅与基线 | 需要报告 diff 语义 | 0.5.x 小步 |
| 失败自动重试与 flake 判定 | 减少偶发失败噪音 | 改变执行语义，需明确重试策略 | 暂缓 |
| 报告附件/响应体归档 | 复现失败更完整 | 存储增长与脱敏 | 暂缓 |
| trace 文件导入 | 与外部工具互操作 | 格式与体积成本高 | 暂缓 |

## 实现位置

- 运行历史：`src/client/components/FlowRunPanel.jsx`、`src/client/state.js`（`flowRuns` / `loadRun`）、`src/client/api.js`。
- HTML 报告：`src/host/report-html.js`、`bin/run-suite.mjs`、`test/report.test.mjs`、`test/cli.test.mjs`。
- 基线/对比/flake：`src/host/flows.js` 的 `getRunReport()`，字段说明见 `docs/DATA-MODEL.md`。
