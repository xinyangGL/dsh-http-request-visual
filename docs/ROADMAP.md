# 路线图

## 0.1.0（已发布）

- [x] M0 脚手架、构建、link 安装路径
- [x] M1 store v2（原子写、rev、v1 迁移）、变量分层、发送引擎
- [x] M2 三个 agent 工具、web 路由、SSE
- [x] M3 面板 MVP：请求列表、编辑器、响应、环境、历史
- [x] M4 断言、cURL 互转、Postman 导入
- [x] M5 测试、文档、npm pack 白名单

## 0.2.0（已发布）

- [x] 流程编排：项目内有序步骤复用已保存请求，步骤级变量/断言/间隔/启用/失败后停止
- [x] 跨步骤变量提取（JSON 路径、响应头、状态码、正文正则）并注入后续步骤
- [x] 顺序执行器与持久化运行记录，面板时间线展示每步入参/出参/断言/提取/错误
- [x] 第 4 个 agent 工具 `http_visual_flow`（list / save / run）
- [x] 第 5 个只读 agent 工具 `http_visual_graph`（步骤顺序 / 变量依赖 / 未编排 / 标注与静音）
- [x] 空间元数据：`kind` / `status`、旧导入不自动绑定、删除空间级联清理
- [x] 业务图：React Flow + dagre 只读派生视图，顺序边/变量边/未编排泳道，运行 overlay
- [x] 图的人工编辑边界：拖动布局、拖入请求追加步骤、人工标注边、静音边（均不改变执行语义）
- [x] schema v4（`graphs`）与 v3→v4 备份迁移；业务图路由与布局乐观锁

## 0.2.1（已发布）

- [x] 业务图一步骤一节点：重复请求保留两个节点、两份运行状态与提取值；布局/人工边兼容旧 request id
- [x] `extractEntries` 统一适配对象/旧数组/空值，图、检查器、运行抽屉与流程运行面板共用
- [x] 失败/取消运行补齐全部计划步骤：`notRun` + `reason`，摘要输出 `notRunSteps` / `cancelledSteps`
- [x] 断言 14 个操作符 + enabled；请求编辑器不再只支持 7 个
- [x] 运行前保存当前 draft 并携带 `baseRev`，冲突返回 `flow_rev_conflict`
- [x] `publicRun` 对 URL query、`variables` 与敏感 `extract` 值打码，`x-auth`/`x-token` 在三个面统一覆盖
- [x] 在途请求取消记为 `cancelled`；`stopOnFailure` 两种取值都停止后续步骤
- [x] 掩码模板回写恢复原值；重复 stepId 写入时去重
- [x] 54 用例、构建与文档同步

## 0.2.2（当前）

- [x] 运行作业化：先落 running 记录与完整 queued 计划，`POST /flows/:id/runs` 返回 202 + runId；`POST /flows/:id/run` 保留同步兼容
- [x] run 级 SSE 事件 `run.start` / `run.step.start` / `run.step` / `run.cancel` / `run.end`；`GET /runs/active` 与 `GET /runs/:id/events?after=` 提供活动快照和增量补帧
- [x] 取消运行：AbortController 中止在途请求，当前步 `cancelled`，后续步骤 `notRun`；面板可取消
- [x] 业务图与运行抽屉实时 overlay：发送中/排队中状态、实时耗时与取消入口
- [x] 面板关闭/重挂载后自动恢复正在运行的 run，并自动选中其流程
- [x] 同一流程并发运行返回 409 `run_in_progress`；重启遗留 running 记录标 `interrupted`
- [x] primitive extract 值打码；59 用例、构建与文档同步

## 0.3.0

- [ ] 统一 runs 实体，Flow 演进为 Suite，不建第二套 runner
- [ ] Case / Suite CRUD、单用例运行、历史生成草稿、JSON 报告
- [ ] 记忆原语：`key` / `tags` / `notes` / `lastVerifiedAt` / `status` + 项目 `/context`
- [ ] 第 6 个 agent 工具 `http_visual_test`（list / run / report，summary 预算）
- [ ] 测试 UI：用例/套件列表、用例编辑器、套件编辑器、运行视图

## 0.3.1

- [ ] 数据行迭代（0.3.0 先定 schema，0.3.1 做 UI/执行）
- [ ] headless CLI `bin/run-suite`：读 store、输出 JSON/JUnit、退出码
- [ ] 报告页、基线对比、失败 flake 标记

## 0.4.0

- [ ] 画布 v2：一 step 一节点视图切换、变量实际值溯源、回放 scrubber
- [ ] 实时运行与回放共用同一事件流；响应式 Sheet / 窄容器
- [ ] 记忆建议与命名/标签自动整理（人工确认后落地）

## 不做

- 云同步、团队权限、计费
- 浏览器代理抓包
- 任意脚本执行（0.2 的脚本必须是受限沙箱，单独评审）
