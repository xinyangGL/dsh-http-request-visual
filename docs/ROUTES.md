# Web 路由

前缀：`/api/dsh-http-visual`，以 `kind: 'prefix'` 注册到 DSH webServer，处理原始 Node `req/res`。

## 通用约定

- 同源校验：`origin` 缺失放行；`origin` 的 host 必须等于 `Host`；`sec-fetch-site: cross-site` 一律 403。
- Host 白名单：默认只接受 `127.0.0.1`、`localhost`、`::1`；`DSH_HTTP_VISUAL_ALLOWED_HOSTS` 可追加局域网主机名。
- 写保护：POST/PATCH/DELETE 必须带 `x-dsh-http-visual: 1`，否则 403 `write_header_required`；Host 不在白名单返回 403 `host_not_allowed`。
- 请求体上限 8MB，JSON。
- 成功：`{ ok: true, ... }`；失败：`{ ok: false, error, code, details? }`。
- 无 CORS 头；无整包 PUT。
- 掩码断言回写：断言带稳定随机 `id`（`a_` + 16 位 hex），请求/用例/套件/流程更新时按 `id` 还原，并同时校验 `type`/`op`/`path`/`header` 未变化。0.14.15 起旧库缺失的 `id` 在首次加载时补随机 `id` 并写回存储，后续保存、重启与 CLI 导出使用同一组 `id`，不再按位置猜测。删除后追加同目标或重排重复目标不会串值；新增仍为 `***` 的同目标断言保留 `***` 并返回 409 `masked_value_unresolved`（`details.field` 指向断言或步骤）。0.14.16 起这段首次写回在跨进程锁内完成：先取锁并在锁内重新读取，仍缺 id 才写回；失败返回 503 `assertion_id_persist_failed`。0.14.17 起 v1 legacy store 迁移同样先取锁并在锁内重新检查正式 store；迁移或写盘失败返回 503 `legacy_migration_failed`，stale lock 文件无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁按占用处理，异步与同步路径都在 deadline 后 fail closed，不再永久自旋。0.14.19 起 `lstatSync` 失败视为锁年龄未知，不再按 stale 删除；未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核，release 同样只删除自己的 token。0.14.21 起 release 清理被 takeover 移走的自身隔离副本，保存前重新确认锁归属，锁被接管时返回 409。0.14.22 起 release 的清理扫描最多 4 轮，主路径与隔离副本都按本进程 token 删除，restore 回主路径的锁也会被清掉；writeAtomic 的 rename 与锁归属检查在同一同步 turn，rename 后再次确认；restore 只 link、不覆盖新锁。0.14.23 起 release 在锁被移走/误移他人锁时写 `.released.<token>` 标记，restore 在 link 前后都拒绝已释放 token 或空 token 副本；`saveStore`/`withStoreLockSync` 在 activeLock 已丢失时返回 409；rename 后不再二次检查归属，已提交写入不误报失败。0.14.24 起锁归属检查与最终 rename 在 `.lock.commit` 提交保护锁内串行完成，旧 writer 被接管后返回 409 而不是覆盖新 revision；guard 自身 stale 可回收，等待 2 秒仍占用返回 409 `store_busy`；restore 在 link 后复核 inode/dev，不删除新活锁。0.14.27 起工具输出 schema 由真实 DSH 宿主夹具复验，本文件列出的 HTTP 路由与写保护规则不变。0.14.28 起本地 schema 镜像与宿主逐字一致，注册期真正执行 assertSupportedOutputSchema，并新增无需 DSH 的 npm run test:fixture；HTTP 路由与写保护规则不变。0.14.29 起公开投影省略 null 断言，本地镜像补齐跨 realm/稀疏数组/getter 边界，并改进可提交的 E2E runner；0.14.30 起 assertionFailures 也从公开投影与 history error/details 中清理，E2E runner 默认使用隔离 profile；0.14.31 起数组输出契约补齐额外键与 getter 边界，E2E 工作目录只清理带标记目录；HTTP 路由与写保护规则不变。0.14.32 起数组严格模式接受跨 realm 原生数组、仍拒绝 null/外来原型；数组 items 用 `value.flatMap` 展开，length/getPrototypeOf/flatMap getter 与对象 ownKeys trap 都与宿主同文案，畸形自定义 flatMap 帧 node 按宿主规则上抛到数组帧，夹具扩到 30 个代表值（含自定义 flatMap 函数与原始值/非法 type 帧 node）；HTTP 路由与写保护规则不变。

## 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | /health | `{ ok, name, version, clientBuilt, stats, sse }`；`stats.store` 只含 `bytes/projects/history`，不暴露路径；`sse` 是当前 SSE 连接数 |
| GET | /bootstrap?cwd=&ensure=1 | 启动数据：项目列表、按 cwd 提议/创建的项目、store、历史、健康状态。`ensure=1` 时若 cwd 尚无项目则创建，已存在只返回现有项目（不写 store）；响应带 `ensured: { project, created }`。面板打开时先取当前会话 cwd 再调用它 |
| GET | /state?since= | `since` 等于当前 revision 时 304，否则返回 store + revision |
| GET | /events | SSE；每帧带 `id:`，宿主保留最近 500 条事件日志。连接时先发 `event: state`、`event: runs`（当前活动运行摘要）与 `event: live`（实时活动快照），随后推送 `state` / `run`（`run.start` / `run.step.start` / `run.step` / `run.cancel` / `run.end`）/ `live`，15s 心跳；最多 20 连接。带 `Last-Event-ID` 重连时先发 `event: resync`（`reason` 为 `reconnect` 或 `gap`，含 `lastEventId`/`oldestEventId`/`seq`），再发三份快照；客户端收到 `resync` 会刷新快照。全页与右侧栏共用一条连接；每连接有 64KB 有界队列，消费者落后时断开而不是无限占用内存；store 在写 SSE 头前加载，读失败返回 503 而不是先写 200 |
| GET/DELETE | /live?projectId=&sessionId= | 右侧栏实时活动快照（最近 80 条，总量上限 120，可按项目/会话过滤；含 agent 直连请求与流程运行）；DELETE 清空匹配事件并返回剩余数，可在下一次清空前撤销；只含展示元数据，URL 与历史重定向已脱敏，重启也会清空 |
| POST | /live/undo?projectId=&sessionId= | 恢复最近一次 `DELETE /live` 移除的内存事件（不重复回放），返回 `{ restored, remaining }`；范围与上次清空不一致返回 `scopeMismatch:true` 且不恢复 |
| GET/POST | /projects | 列表 / 创建（`cwd`、`name`；同路径幂等）；其他方法返回 405，`Allow: GET, POST` |
| PATCH/DELETE | /projects/:id | 改名 / 更新 `settings`（`captureBodyBytes`、`sensitiveHeaders`、`retention`；也可顶层传这三个字段）/ 删除（DELETE 需 `?confirm=1`）。`settings.sensitiveHeaders` 会真正用于请求/响应头与历史打码 |
| GET/POST | /collections | 集合列表 / 创建 |
| PATCH/DELETE | /collections/:id | 更新 / 删除 |
| GET/POST | /requests?projectId= | 列表 / 创建 |
| GET/PATCH/DELETE | /requests/:id | 读取（含 `stats` 近况）/ 更新（带 `baseRev` 乐观锁；掩码 URL/参数无法还原返回 409 `masked_url_unresolved`/`masked_value_unresolved`）/ 删除 |
| POST | /requests/:id/duplicate | 复制，可传 `name` |
| GET/POST | /environments | 列表 / 创建（`projectId` 为 null 即全局） |
| PATCH/DELETE | /environments/:id | 更新 / 删除 |
| POST | /environments/:id/activate | 激活到某项目（`projectId`） |
| GET/POST | /cases?projectId=&query=&limit= | 用例列表（含 `lastRun`、`lastVerifiedAt`）/ 创建 |
| GET/PATCH/DELETE | /cases/:id | 读取 / 更新（`baseRev`）/ 删除（套件引用该用例的步骤会被置空，响应含 `affectedSuites`） |
| POST | /cases/:id/run | 运行单个用例；202 `{ runId, run, eventsUrl }` |
| GET/POST | /suites?projectId=&query=&limit= | 套件列表（含 `lastRun`）/ 创建 |
| GET/PATCH/DELETE | /suites/:id | 读取 / 更新（`baseRev`）/ 删除（连带其运行记录） |
| POST | /suites/:id/run | 运行套件；body `{ select: "all"\|"failed"\|"tag"\|"case", tag, caseId, variables, environment, stopOnFailure }`；`select=case` 必须给 `caseId`，202 |
| GET | /context?projectId=&query=&tags= | 项目记忆摘要：计数、tag、环境、最近变更/失败、待验证与建议（`text` ≤2KB） |
| GET | /suggestions?projectId= | 记忆建议：为缺少稳定 `key` 或 `tags` 的请求/用例/套件生成候选（不写库）；缺 projectId 400 `project_required` |
| POST | /suggestions/apply | 逐条应用建议；body `{ projectId, target: "request"\|"case"\|"suite", targetId, field: "key"\|"tags", value }`；重复 key 409 `duplicate_key` |
| GET/POST | /flows?projectId= | 流程列表（含 `lastRun` 摘要）/ 创建 |
| PATCH/DELETE | /flows/:id | 更新（`steps` 整体替换，`***` 还原 secret）/ 删除（连带运行记录） |
| POST | /flows/:id/run | 同步兼容运行（等最终结果）；body `{ variables, environment, stopOnFailure, source, sessionId }`，响应含 `runId` |
| POST | /flows/:id/runs | 异步启动；202 `{ runId, run, eventsUrl }`，同一流程已在运行时 409 `run_in_progress` |
| GET/DELETE | /flows/:id/runs?limit= | 运行摘要列表（默认 20，上限 100）/ 清空该流程运行记录 |
| GET | /runs/active?projectId= | 当前活动运行（含 queued 计划与实时步骤） |
| GET | /runs/:id/events?after= | 活动或最近运行的增量事件 `{ runId, lastSeq, events }`；无记录 404 `run_not_found` |
| POST | /runs/:id/cancel | 取消运行；202 `{ status: "cancelling" }`；未运行 409 `run_not_running` |
| GET | /runs/:id | 单次运行：先返回活动快照，否则返回持久化记录（`live` 标记） |
| GET | /runs?projectId=&flowId=&suiteId=&targetKind=&status=&limit= | 运行摘要列表（默认 20）；可用 `flowId` 拉取当前流程最近 20 次运行，在运行面板的历史中载入快照 |
| GET | /runs/:id/report?format=json | JSON 报告（schemaVersion 1）：运行、项目、步骤（含 `rowId`/`rowName`）、断言、提取、变量，以及 `baseline` / `comparison` / `flake` |
| POST | /send | 发送；body 同 `http_visual_send`（支持 `dryRun`、`idempotencyKey`）；带 `requestId` 时校验项目归属（跨项目 404 `request_project_mismatch`），响应含 `dryRun`、`idempotent`、`reused` 与 `callId`、`historyId`、`verdict`、`httpOk`、`expectedHttpFailure`、`details`、`failure`（失败时的 code/message/status/bodyPreview/assertionFailures） |
| GET/DELETE | /history?projectId= 或 project= | 历史列表 / 清空；`project` 接受工作区路径，服务端解析为项目。GET 支持 `limit`（1–1000）、`sessionId`、`callId`、`requestId`、`source`、`ok`（true/false）、`since`（ISO）与 `q`（≤200 字符，匹配 URL、名称、方法、状态、证据 id、来源、会话）；返回 `{ total, hasMore, history }` |
| GET | /evidence?projectId=&sessionId=&limit= | 证据包：`{ version, exportedAt, project, sessionId, counts, history, runs }`，`limit` 1–500，`cache-control: no-store`；URL/头/认证打码 |
| GET | /evidence/report?projectId=&sessionId=&limit=&format=md\|html | 会话级证据报告（Markdown 默认，或自包含 HTML），含失败详情、断言、运行结果与基线对比；`Content-Disposition: attachment`，文件名 `api-console-evidence-<project>-<session>.<md\|html>`；projectId 与 sessionId 都缺时 400 `project_required` |
| GET | /workspace/export?projectId= 或 project= | 确定性工作区 JSON：`{ format, formatVersion, schemaVersion, project, collections, environments, requests, flows, cases, suites, counts, digest }`；按 id 排序、去时间戳、敏感值打码并保留 `{{var}}`、secret 变量值为空；重复导出字节一致，下载为 `workspace-<name>.json` |
| POST | /history/:id/promote | 历史转请求，可传 `name`；创建后把该历史的 `requestId` 指向新请求并返回 `{ request, historyId }`，之后复跑走已保存请求；原始模板仍含 `***` 时返回 409 `promote_masked_snapshot`（details 含 `secretKeys`），没有请求模板时返回 409 `promote_snapshot_unavailable`，均不创建请求 |
| POST | /history/:id/replay | 复跑一条历史；按 `requestId` 复用已保存请求，请求已删除时用历史里的模板快照。默认沿用历史记录的环境与变量，body 可覆盖 `variables`、`environment`、`timeoutMs`、`followRedirects`、`verifyTls`、`sessionId`，环境变更且用过 secret 时可用 `confirm: true` 继续；响应含新 `callId`/`historyId` 与 `replay: { from: "request"\|"snapshot", sourceHistoryId, snapshot, environmentChanged, overridden }`；快照含 `***` 返回 409 `replay_needs_saved_request`，完全没有请求模板返回 409 `replay_snapshot_unavailable`，记录环境不存在返回 409 `replay_environment_missing`，环境已变更且用过 secret 返回 409 `replay_environment_changed`，均不发送/不写历史；未知历史 404 `history_not_found` |
| POST | /curl | 解析 cURL 为请求模板 |
| POST | /curl/export | 请求模板导出 cURL 命令 |
| POST | /import/postman | Postman Collection v2 导入，返回 `{ collection, imported, environment, warnings }` |

## 状态码

| 码 | 场景 |
| --- | --- |
| 200 | 成功 |
| 202 | 运行已接受（启动或取消） |
| 304 | `/state` 的 revision 未变 |
| 400 | 参数非法（invalid_request / invalid_url / invalid_curl）；跨项目 requestId（request_project_mismatch）；`select=failed` 无运行记录（no_failed_history）或上次无失败（no_failed_steps）；套件步骤未指向唯一目标（step_target_required / step_target_conflict）；导出、证据报告、assets 或 history get/send historyId 缺项目范围（project_required）；flow run/save 与 test run/report 缺项目（project_required）；旧 `http_visual_test` action（deprecated_action） |
| 403 | 跨源（cross_origin）、Host 不在白名单（host_not_allowed）、写请求缺插件头（write_header_required） |
| 404 | 未知路由或实体不存在（含 `flow_not_found`、`case_not_found`、`suite_not_found`、`run_not_found`、`history_not_found`）；跨项目资产/历史（`asset_project_mismatch` / `history_project_mismatch`）；跨项目 `send requestId`（`request_project_mismatch`）；test report 的 run 不属于当前项目（`run_project_mismatch`） |
| 405 | 方法不允许 |
| 409 | 删除仍被引用的请求（request_in_use，details 含 cases/suites/flows）；同幂等键不同请求、环境轮换或 `v2:` 记录缺 rev（idempotency_conflict）、重名（duplicate_name）、重复 key（duplicate_key）、版本冲突（revision_conflict）、流程版本冲突（flow_rev_conflict）、流程已在运行（run_in_progress）、运行未在跑（run_not_running）、store 锁等待超时或被其他进程接管（store_busy，details 含 `retryAfterMs`）、快照含打码值（含路径/用户名/片段）无法忠实复跑（replay_needs_saved_request）、记录环境已被删除（replay_environment_missing）、环境已变更且历史用过 secret（replay_environment_changed）、模板含打码值无法保存为请求（promote_masked_snapshot）、历史没有请求模板（replay_snapshot_unavailable / promote_snapshot_unavailable）、提交无法还原的掩码 URL（masked_url_unresolved）或掩码参数（masked_value_unresolved）；断言回写按位置与 op 还原；数组长度变化时停止旧位置匹配，删除同目标断言或重复目标无法唯一匹配时同样 409（不会串值）；0.14.13 起断言按稳定 `id` 优先还原，删除后追加同目标、重排或新增仍为 `***` 的断言同样 409；0.14.14 起 `id` 随机生成且还原时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 也 409，导出保留 `id`；0.14.16 起旧库 id 迁移也走同一把锁，等待超时同样 409；0.14.17 起 stale lock 无法删除时也在 deadline 后 409 `store_busy`，v1 迁移写盘失败返回 503 `legacy_migration_failed`；0.14.18 起悬空 symlink/junction 锁按占用处理，异步与同步路径都在 deadline 后 fail closed，不再永久自旋；0.14.19 起锁年龄未知（lstat 失败）不再按 stale 删除，未知年龄等待 deadline 返回 409；0.14.20 起 stale 接管改为 rename+inode/token 复核，release 只删除自己的 token；0.14.21 起 release 清理自身隔离副本，保存前确认锁仍属于本进程；0.14.22 起 release 多轮清理主路径与隔离副本，writeAtomic 在 rename 后再次确认锁归属，锁被接管返回 409；0.14.23 起 release 写 `.released.<token>` 标记，restore 不再复活已释放 token，save 在锁已丢失时直接 409；0.14.24 起 assert 与 rename 由 `.lock.commit` 串行化，提交保护锁 2 秒超时同样 409 `store_busy`，restore 不再误删新锁 |
| 413 | 请求体过大；store 超过 16MB 硬上限且下探证据地板后仍超限（store_too_large，details 含 `bytes`/`limit`/已删条数） |
| 503 | store 读取/解析失败（store_unreadable）、v1 legacy store 迁移失败（legacy_migration_failed）、旧库断言 id 写回失败（assertion_id_persist_failed）或 schemaVersion 高于当前支持（store_schema_unsupported）；原文件保留，修复后可继续 |
| 500 | 未预期错误（internal） |
