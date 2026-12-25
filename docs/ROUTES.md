# Web 路由

前缀 `/api/dsh-http-visual`，以 `kind: 'prefix'` 注册到 DSH webServer，直接处理原始 Node `req/res`。以下为当前端点与保护规则，参数细节以 `src/host/routes.js` 为准。

## 通用约定

- 同源校验：缺少 `Origin` 时放行；带了 `Origin` 则其 host 必须等于 `Host`；`Sec-Fetch-Site: cross-site` 一律 403。没有 CORS 响应头。
- Host 白名单：默认 `127.0.0.1`、`localhost`、`::1`；可用 `DSH_HTTP_VISUAL_ALLOWED_HOSTS` 追加，其他 Host 返回 403 `host_not_allowed`。
- 写保护：`POST` / `PATCH` / `DELETE` 必须带 `x-dsh-http-visual: 1`，否则 403 `write_header_required`。
- JSON 请求体上限 8MB；成功返回 `{ ok: true, ... }`，失败返回 `{ ok: false, error, code, details? }`。不提供整包 `PUT`。
- 项目参数可为 `projectId`、`project`（名称或工作区路径）或等价的路径参数；缺失或不属于当前上下文的项目按各端点返回 400/404。

## 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 名称、版本、客户端是否已构建、store 摘要与 SSE 连接数，不暴露本机路径 |
| GET | `/bootstrap?cwd=&ensure=1` | 启动数据：项目列表、按 cwd 提议/登记的项目、store、历史与健康状态 |
| GET | `/state?since=` | revision 未变返回 304；否则返回 store 与 revision |
| GET | `/events` | SSE：`state`、`run`、`live` 事件与 15 秒心跳；支持 `Last-Event-ID`，发现缺口发 `resync` 让客户端刷新快照 |
| GET / DELETE | `/live?projectId=&sessionId=` | 右侧栏实时元数据快照（内存最近 120 条）；DELETE 按范围清空，8 秒内可撤销 |
| POST | `/live/undo` | 恢复最近一次清空的事件；范围不一致不恢复 |
| GET / POST | `/projects` | 项目列表 / 创建（按 `cwd` 幂等） |
| PATCH / DELETE | `/projects/:id` | 改名、更新 `settings`（`captureBodyBytes`、`sensitiveHeaders`、`retention`）/ 删除（需 `confirm=1`） |
| GET / POST | `/collections` | 集合列表 / 创建 |
| PATCH / DELETE | `/collections/:id` | 更新 / 删除 |
| GET / POST | `/requests?projectId=` | 请求列表 / 创建 |
| GET / PATCH / DELETE | `/requests/:id` | 读取（含 `stats`）/ 更新（`baseRev` 乐观锁）/ 删除（仍被引用返回 409 `request_in_use`） |
| POST | `/requests/:id/duplicate` | 复制请求，可传 `name` |
| GET / POST | `/environments` | 环境列表 / 创建（`projectId` 为 null 表示全局） |
| PATCH / DELETE | `/environments/:id` | 更新 / 删除 |
| POST | `/environments/:id/activate` | 在指定项目激活环境 |
| GET / POST | `/cases?projectId=&query=&limit=` | 用例列表 / 创建 |
| GET / PATCH / DELETE | `/cases/:id` | 读取 / 更新（`baseRev`）/ 删除（引用它的套件步骤被禁用并返回 `affectedSuites`） |
| POST | `/cases/:id/run` | 运行用例；返回 `runId`、`run`、`eventsUrl`（202） |
| GET / POST | `/suites?projectId=&query=&limit=` | 套件列表 / 创建 |
| GET / PATCH / DELETE | `/suites/:id` | 读取 / 更新 / 删除（连带运行记录） |
| POST | `/suites/:id/run` | 运行套件；body 支持 `select=all\|failed\|tag\|case`、`tag`、`caseId`、`variables`、`environment`、`stopOnFailure`，返回 202 |
| GET | `/context?projectId=&query=&tags=` | 项目记忆摘要（text ≤2KB） |
| GET | `/suggestions?projectId=` | 为缺少稳定 key/tags 的资产生成建议（不写库） |
| POST | `/suggestions/apply` | 应用一条建议：`projectId`、`target`、`targetId`、`field`、`value` |
| GET / POST | `/flows?projectId=` | 流程列表 / 创建 |
| GET / PATCH / DELETE | `/flows/:id` | 读取 / 更新（步骤整体替换）/ 删除（连带运行记录） |
| POST | `/flows/:id/run` | 同步运行直到完成，返回最终结果与 `runId` |
| POST | `/flows/:id/runs` | 异步启动运行；202，返回 `runId`、`run`、`eventsUrl`；同一流程已在运行返回 409 `run_in_progress` |
| GET / DELETE | `/flows/:id/runs?limit=` | 最近运行摘要（默认 20，上限 100）/ 清空该流程运行记录 |
| GET | `/runs/active?projectId=` | 当前活动运行 |
| GET | `/runs/:id/events?after=` | 活动或最近运行的增量事件 |
| POST | `/runs/:id/cancel` | 取消活动运行，返回 202 `{ status: "cancelling" }` |
| GET | `/runs/:id` | 运行详情：优先活动快照，否则持久化记录 |
| GET | `/runs?projectId=&flowId=&suiteId=&targetKind=&status=&limit=` | 运行摘要列表（默认 20） |
| GET | `/runs/:id/report?format=json` | JSON 报告（schemaVersion 1）：步骤、断言、基线、对比与 flake |
| POST | `/send` | 与 `http_visual_send` 相同发送链路；支持 `dryRun`、`idempotencyKey`、`requestId`/`requestRef`/`historyId`；返回 `callId`、`historyId`、`verdict`、`httpOk`、`expectedHttpFailure`、`details`、`failure` 等 |
| GET / DELETE | `/history?projectId=` 或 `project=` | 历史列表 / 清空；GET 支持 `limit`、`sessionId`、`callId`、`requestId`、`source`、`ok`、`since`、`q`；返回 `total`、`hasMore`、`history` |
| GET | `/evidence?projectId=&sessionId=&limit=` | 证据包（`version`、`exportedAt`、`project`、`sessionId`、`counts`、`history`、`runs`）；`limit` 1–500 |
| GET | `/evidence/report?projectId=&sessionId=&limit=&format=md\|html` | 会话级证据报告（Markdown 或自包含 HTML），含失败详情与基线对比；附件下载 |
| GET | `/workspace/export?projectId=` 或 `project=` | 确定性工作区 JSON（格式版本 2），按 id 排序、去时间戳、打码并省略二进制正文；附件下载 |
| GET | `/contract/export?projectId=` 或 `project=` | 确定性接口契约 Markdown（只含 active/draft，稳定排序，打码）；附件下载 `api-contract.md` |
| POST | `/history/:id/promote` | 历史转请求；可传 `name`；快照含 `***` 时返回 409 `promote_masked_snapshot` |
| POST | `/history/:id/replay` | 复跑历史；可覆盖 `variables`、`environment`、`timeoutMs`、`followRedirects`、`verifyTls`、`sessionId`；环境变更且用过密钥时需 `confirm: true`；返回 `replay` 来源与是否用快照 |
| POST | `/curl` | 解析 cURL 为请求模板 |
| POST | `/curl/export` | 请求模板导出 cURL（含 `{{var}}`） |
| POST | `/import/postman` | 导入 Postman Collection v2，返回 `collection`、`imported`、`environment`、`warnings` |

## 状态码

- `200` 成功；`202` 运行已接受；`304` `/state` revision 未变。
- `400` 参数非法、缺项目范围（`project_required`）、资产阶段校验失败（如 `invalid_request`、`invalid_url`、`step_target_required`）。
- `403` 跨源（`cross_origin`）、Host 不在白名单（`host_not_allowed`）、写请求缺插件头（`write_header_required`）。
- `404` 路由或实体不存在；跨项目读取资产/历史/运行返回 `*_project_mismatch`。
- `405` 方法不允许。
- `409` 乐观锁冲突（`revision_conflict`/`flow_rev_conflict`）、`duplicate_name`/`duplicate_key`、`request_in_use`、`run_in_progress`、`run_not_running`、幂等冲突 `idempotency_conflict`、无法还原的掩码值（`masked_url_unresolved`/`masked_value_unresolved`）、复跑/转存证据需要保存请求或环境已变化、`store_busy`。
- `413` 请求体过大或 store 超过硬上限（`payload_too_large`/`store_too_large`）。
- `503` store 不可读或 schema 版本高于当前支持、迁移失败（`store_unreadable`/`store_schema_unsupported`/`legacy_migration_failed`/`assertion_id_persist_failed`）；原文件保留。
- `500` 未预期错误。
