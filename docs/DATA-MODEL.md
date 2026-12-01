# 数据模型

## 存储位置

| 场景 | 路径 |
| --- | --- |
| 默认 | `$DSH_HOME/http-request-visual/store.json`（DSH_HOME 默认 `~/.dsh`） |
| 测试/隔离 | `DSH_HTTP_VISUAL_DIR` 指向目录 |
| v1 旧数据 | `$DSH_HOME/postman-desktop/store.json`，只在目标文件不存在时迁移 |

写入流程：`tmp → fsync → rename`，权限 0600。0.12.0 起读盘失败不再把原文件改名或拿空库覆盖：文件存在但读/解析失败会返回 503 `store_unreadable`，schemaVersion 高于 6 返回 503 `store_schema_unsupported`，两者都保留原文件，修复后即可继续；只有文件不存在才以空库启动。写操作先在 `store.json.lock` 上取跨进程锁（`open(...,"wx")`，50ms 重试、5s 超时、30s stale），锁内重新读盘再写，CLI 与宿主不会互相覆盖；0.12.0 起锁文件带随机 `token` 与 10s 心跳，释放时只删除自己持有的锁，写前再校验所有权，锁被占用或接管返回 409 `store_busy` 并带 `retryAfterMs`。0.12.1 起配额按实际写盘的 pretty JSON 字节计算（不再用 compact JSON 低估约 4.5%）；锁文件为零字节时按 mtime 判断是否 stale，避免创建后写入前的窗口被其他进程误删。0.11.0 起写入改为异步原子落盘；每次写前执行 8MB 软上限裁剪：先删最旧历史直到至少保留 50 条，再删最旧运行直到至少保留 20 条；若裁剪后仍超过 16MB，会允许下探这两条证据地板继续裁，只有仍超限才返回 413 `store_too_large`（附带已删条数）。

## 顶层结构（schemaVersion 6）

```json
{
  "schemaVersion": 6,
  "revision": 12,
  "updatedAt": "2026-11-20T05:00:00.000Z",
  "projects": [],
  "collections": [],
  "requests": [],
  "environments": [],
  "history": [],
  "flows": [],
  "cases": [],
  "suites": [],
  "flowRuns": [],
  "settings": {
    "historyLimit": 200,
    "responseSampleBytes": 4096,
    "activeEnvironmentByProject": {},
    "legacyActiveEnvironmentId": null,
    "migrate": null
  }
}
```

`revision` 每次落盘 +1，用于 `GET /state?since=` 的 304 与 SSE 推送。

## 实时活动（live feed，不持久化）

右侧栏的实时节点来自一层独立的内存 feed，**不写入 store.json**，因此没有 schema 变更：

| 事件 | 字段 |
| --- | --- |
| request start / end | `kind:request`、`id`、`callId`、`projectId` / `projectName`、`sessionId`、`method`、`url`（已脱敏）、`name`、`phase`；end 另有 `status` / `ms` / `ok` / `verdict` / `expectedHttpFailure` / `code` / `error` / `historyId` / `persisted` |
| run start / step / end | 通过 SSE 的 `run` 帧转发，agent 发起的运行同时进入 `/live` 快照；`kind:run`、`runId`、`projectId` / `flowId`、`sessionId`、`flowName` 或 `suiteName`、`total`、`steps`；步骤只保留方法、URL、阶段、状态、耗时、尝试次数与错误码；`run.end` 带 `persisted`，表示运行历史是否已写入 |

- 只保留展示元数据：不保存请求/响应正文、请求头、认证信息或变量明文；URL query 与路径凭据在发布前经过 `redactUrl`，普通资源路径保持可读。
- `GET /live` 返回 agent 直连请求与 agent 流程运行的内存快照；`DELETE /live` 可按项目/会话清空这份内存 feed，被清空的事件保留在宿主侧，`POST /live/undo` 可在下一次清空前恢复（按 `seq` 去重）；undo 必须带与清空相同的 `projectId`/`sessionId`，范围不一致返回 `scopeMismatch:true` 且不恢复。流程/套件运行同时由 `/events` 的 `run` 帧实时推送，事件流本身不落库；`run` 帧里的断言只保留通过数/总数，不携带响应正文。
- live request 总量上限 120 条，快照返回最近 80 条；客户端默认按 session 过滤，可切到全部会话，旧事件没有 sessionId 时保持可见；`projectId` 同时过滤快照与 SSE，避免跨项目串数据。
- 这是有意的临时数据：宿主重启或插件重载即清空。需要回看已落库的调用时，右侧栏「历史」页签读取 `GET /history`（可按 sessionId/callId/requestId/source/ok/since 过滤），或用 `GET /evidence` 导出当前项目/会话的证据包。

## Project

| 字段 | 说明 |
| --- | --- |
| id | `p_` 前缀 |
| name | 项目内显示名；按 cwd 派生时取目录名，重名自动加 ` (2)` |
| path | 归一化工作区路径（realpath → 小写盘符 → `/`），可为 `null`（未归档/旧数据） |
| key | `path` 的查找键；`null` 项目只有一个「未归档」 |
| kind | `workspace`（工作区自动派生）/ `imported`（旧数据导入）/ `manual`（手工创建） |
| status | `active` / `unbound`（导入但未绑定路径）/ `missing`（路径不存在）/ `conflict`（同 key 多份） |
| order/createdAt/updatedAt | 排序与时间 |
| settings | 0.13.0 起可配 `captureBodyBytes`（历史响应样本上限，默认 4096，0–65536）、`sensitiveHeaders`（额外敏感头，小写、最多 32 个）与 `retention`（`historyDays` 0–3650 默认 0 表示不按天淘汰，`maxHistory` 50–1000 默认 200；0.14.1 起写入与 PATCH 后都会立即按项目设置裁剪，且项目值高于全局默认时不再被 200 截断）。0.14.0 起可通过 `PATCH /projects/:id` 修改，且 `sensitiveHeaders` 与 `captureBodyBytes` 会真正参与脱敏和历史采样 |

项目在界面上称为「空间」：工作区空间按 DSH 工作区 1:1 派生（agent 工具用 `workingDirectory.ensure()` 解析会话目录，面板用 bootstrap 的 cwd）。0.12.0 起面板打开时先向 DSH 当前会话取 cwd，再请求 `GET /bootstrap?cwd=&ensure=1`：工作区项目不存在就自动创建，已存在则只返回（不重复写 store），前端直接选中它，首次使用无需手填路径。导入空间保留原资产但默认 `unbound`，不自动绑定到任意目录。删除空间会级联删除其集合、请求、环境、流程、运行记录与历史，不留孤儿。0.7.0 起移除业务图，`graphs` 字段不再读写；旧 store 中的该字段原样保留、无需迁移。0.13.0 起项目 `settings.captureBodyBytes` 决定历史响应正文的保存上限（CLI 与宿主共用）；`settings.retention` 在每次写入与 PATCH 后立即执行裁剪；`historyDays` 为 0 时不按天淘汰。

## Request

```json
{
  "id": "r_...", "projectId": "p_...", "collectionId": null,
  "name": "创建用户", "method": "POST", "url": "{{baseUrl}}/users",
  "params": [{ "key": "page", "value": "1", "enabled": true }],
  "headers": [{ "key": "Content-Type", "value": "application/json", "enabled": true }],
  "body": { "type": "json", "raw": "{}", "rawLanguage": "json", "urlencoded": [], "formdata": [], "binaryBase64": "" },
  "auth": { "type": "bearer", "token": "{{token}}", "username": "", "password": "", "key": "", "value": "", "in": "header" },
  "variables": [{ "key": "baseUrl", "value": "https://api.example.com", "secret": false, "enabled": true }],
  "assertions": [{ "type": "status", "op": "eq", "expected": "201" }],
  "description": "", "purpose": "", "expectation": "",
  "visibility": "private", "ownerSessionId": null,
  "key": "create-user", "tags": ["users", "smoke"], "status": "active",
  "notes": [{ "kind": "gotcha", "text": "id 是字符串", "createdBy": "agent", "sessionId": "", "at": "..." }],
  "lastVerifiedAt": "...",
  "order": 0, "rev": 3, "createdAt": "...", "updatedAt": "..."
}
```

- `body.type`：`none | json | text | xml | urlencoded | formdata | binary`。
- `auth.type`：`none | bearer | basic | apiKey`；`apiKey.in` 为 `header | query`。
- `assertions[].type`：`status | json | body | header | time`；通用 `op`：`eq | neq | contains | not_contains | matches | not_matches | gt | gte | lt | lte | exists | type | length | in`。0.12.1 起 `status` 只接受 `eq | neq | in`；0.12.2 起 `time` 只接受 `neq | gt | gte | lt | lte`（不再接受 `eq`，旧库里的 `time eq` 读取时归一为 `lte`）；省略 `op` 仍默认 `eq`，显式未知组合在写入时返回 400 `invalid_arguments`。非 2xx 响应只有全部断言通过且至少一条 `status` 断言通过时，`verdict` 才是 `passed` / `expectedHttpFailure=true`。
- `name` 从 0.3.0 起可重复；稳定标识是 `key`（≤64 字符，项目内唯一），`http_visual_save` 的 upsert / update 优先按 key 匹配。
- 记忆字段：`tags`（≤8，小写、空格转 `-`）、`status`（`active | draft | deprecated`）、`notes`（≤10 条，`kind` 为 `gotcha | convention | fixture | deprecation`，正文 ≤280 字符）、`lastVerifiedAt`（只有成功运行才自动写）。`GET /requests/:id` 的 `stats` 由历史与运行步骤汇总：`runs / passed / failed / lastStatus / lastMs / p95Ms / lastError / lastRunAt`。

## Environment

| 字段 | 说明 |
| --- | --- |
| id | `e_` 前缀 |
| projectId | `null` 表示全局，否则只属于该项目 |
| variables[] | `{ key, value, secret, enabled }`；`secret` 只影响回显，不影响替换 |

变量优先级（低 → 高）：全局环境 → 项目环境 → 当前选中环境 → 请求变量 → 工具调用覆盖。

## History

每次发送写一条，按项目裁剪到 200 条：

```json
{ "id": "h_...", "projectId": "p_...", "requestId": "r_...", "callId": "c_...", "method": "GET", "url": "...", "status": 200, "ms": 42,
  "ok": true, "source": "agent", "tool": "http_visual_send", "runId": null, "parentHistoryId": null,
  "idempotencyKey": null, "requestFingerprint": "sha256…",
  "request": { "...模板..." },
  "response": { "status": 200, "bodyText": "…", "bodySha256": "sha256…", "bodyBytes": 12, "bodyTruncated": false, "contentType": "application/json" },
  "assertions": { "passed": 1, "total": 1, "results": [] }, "timings": { "ms": 42, "timeout": 30000 },
  "captureBytes": 4096, "createdAt": "..." }
```

- `source`：`agent | panel | curl | postman`。
- `callId` 与 live 事件、`http_visual_send` 返回一致，可用于把一次调用在历史与右侧栏之间对齐；`ok` 跟随测试结论（有断言时看断言），不是单纯的 HTTP 状态。
- 响应样本正文默认最多 4KB（`project.settings.captureBodyBytes`，0–65536），二进制以 base64 存同样字节数；0.13.0 起同时记录原始正文的 `bodySha256`、`bodyBytes`、`bodyTruncated`、`contentType` 与 `timings`，因此即使样本被裁剪也能证明服务端实际返回了什么。历史条目还记录 `tool`、`runId`、`parentHistoryId`、`idempotencyKey` 与 `requestFingerprint`：`tool` 是发起调用的工具名，`parentHistoryId` 指向复跑来源，`requestFingerprint` 用于幂等键冲突检测。
- 历史里的请求是**模板**（变量未替换）。0.12.4 起快照在写入前就会打码字面 Authorization/Cookie/x-api-key、敏感 query 与 auth 值（`{{var}}` 占位符保留），已保存请求模板仍保留原值以支持复跑，读取投影继续打码。0.12.2 起每条历史还记录 `environment: { id, name, rev } | null`、`variables`（只含非 secret 值）、`secretKeys`（本次用到的 secret 变量名）与 `masked`；0.14.5 起路径、用户名或片段被打码也会置 `masked=true`，这类历史不会被静默复跑；`promote` 会把该历史链到新请求（回写 `requestId` 并返回 `historyId`），之后复跑走已保存请求。0.12.3 起若原始模板仍含 `***`，promote 返回 409 `promote_masked_snapshot` 并带 `secretKeys`，避免保存一个会复跑占位凭据的请求；变量型模板（如 `Bearer {{token}}`）仍可保存。0.14.6 起已保存请求的 `rev` 在 load 时保留，URL 模板读取继续保留 `{{var}}`；历史 `response.redirects` 的 from/to 也打码。
- `GET /history` 支持 `projectId`/`project`、`limit`（1–1000）、`sessionId`、`callId`、`requestId`、`source`、`ok`（true/false）、`since`（ISO 时间）与 `q`（≤200 字符，匹配证据 id、URL、方法、名称、状态、来源与会话）；返回 `{ total, hasMore, history }`，`hasMore` 表示过滤后还有超出 `limit` 的条目。
- `POST /history/:id/replay` 重新发送一条历史：`requestId` 仍能在 store 中找到对应请求时复用请求（变量、环境、超时、重定向、TLS 可覆盖），请求已删除时改用历史里的模板快照。0.12.2 起复跑默认沿用记录里的环境与变量；记录环境已被删除返回 409 `replay_environment_missing`，环境 rev 已变且该历史用过 secret 变量返回 409 `replay_environment_changed`，两者都不发送、不写历史；0.12.3 起 `replay` 可带 `confirm: true` 在环境变更后按当前值继续。响应带 `replay.from`（`request` 或 `snapshot`）、`replay.snapshot`、`replay.environmentChanged`、`replay.overridden` 与新的 `callId`/`historyId`，复跑本身也写一条历史；快照仍含 `***` 时返回 409 `replay_needs_saved_request`；历史完全没有请求模板时返回 409 `replay_snapshot_unavailable`，promote 对应返回 `promote_snapshot_unavailable`。
- `publicHistory` 对顶层 `url`、`request.url`、请求头、认证与响应头打码，正文样本保留。0.14.4 起 URL 路径中的 webhook/bot 凭据也打码；`request.assertions`、运行结果里的 `assertions.results` 与 `error.failedAssertions` 按项目 `sensitiveHeaders` 判定，敏感断言的 `expected`/`actual` 输出 `***`。

## Evidence

`GET /evidence?projectId=&sessionId=&limit=` 把当前项目/会话的证据打成一个 JSON 包，供右侧栏「导出」与外部归档使用：

```json
{ "ok": true, "version": 1, "exportedAt": "...", "project": { "id": "p_...", "name": "..." }, "sessionId": "s-...", "counts": { "history": 12, "runs": 3 }, "history": [], "runs": [] }
```

- `history` 是 `publicHistory` 投影，`runs` 是 `publicRunSummary` 投影；两者都按时间倒序并受 `limit`（1–500）限制。
- 响应带 `cache-control: no-store`；导出内容同样经过 URL/头/认证打码，不包含 secret 变量明文。
- `projectId` 可传工作区路径（`project` 别名同义），未知项目返回空集合而不是 404。

### 会话证据报告

`GET /evidence/report?projectId=&sessionId=&limit=&format=md|html` 在同一份证据上生成会话级报告：Markdown 或自包含 HTML，含项目/会话/生成时间、证据计数、最近请求表格、失败详情（状态、判定、耗时、错误、失败断言与 2000 字响应预览）、运行与基线表、`comparison`（新增失败/已修复/仍失败/新增步骤/移除步骤/耗时变化）以及复现命令。报告只读，不发送网络，也不写 store；0.14.1 起响应正文与断言 actual/expected 会先脱敏，未知 `projectId` 返回 404 `project_not_found`。0.14.4 起 URL 路径凭据与 XML 属性/自闭合敏感标签同样打码，敏感断言的 expected/actual 一律 `***`。0.14.5 起普通资源路径（如 `/services/healthcheck`、`/v1/projects/<id>`）不再被误打码；URL 用户名/密码与 `#access_token=` 片段打码，`{{var}}` 保留。0.14.6 起最终请求 URL（成功/失败/dryRun）与重定向 from/to 在引擎层打码。

### 工作区导出

`GET /workspace/export?projectId=`（或 CLI `dsh-http-visual-export-workspace`）输出确定性、git 友好的 JSON：

```json
{
  "format": "dsh-http-visual-workspace",
  "formatVersion": 2,
  "schemaVersion": 6,
  "project": { "id": "p_...", "name": "...", "description": "", "settings": { "captureBodyBytes": 4096, "sensitiveHeaders": [], "retention": { "historyDays": 0, "maxHistory": 200 } } },
  "collections": [], "environments": [], "requests": [], "flows": [], "cases": [], "suites": [],
  "counts": { "collections": 0, "environments": 0, "requests": 0, "flows": 0, "cases": 0, "suites": 0 },
  "digest": "sha256…"
}
```

- 资产按 id 排序，丢弃 `createdAt`/`updatedAt`/`rev`/`lastRun`/`stats`/`lastVerifiedAt`/`ownerSessionId` 等易变字段；用例的 `sourceHistoryId` 与套件的 `baselineRunId` 也不导出（历史与运行不在包内）。
- URL 的敏感 query、路径凭据、敏感头、param 与 `auth.token/password/value` 在导出时打码并保留 `{{var}}`；环境与请求变量中的 `secret` 值置空、保留 `secret: true`。
- 0.14.2 起 `formatVersion` 为 2：流程/套件步骤统一输出 `enabled`；正文 JSON 中的敏感键（`password`/`token`/`secret`/`*_key`/camelCase `privateKey` 等）打码并标记 `bodyRedacted`，urlencoded/formdata 敏感行打码，binary 正文置空并标记 `binaryOmitted`；`project.path` 不导出，流程/套件步骤统一输出 `enabled`。0.14.3 起断言 path/header 命中敏感名（含项目 `sensitiveHeaders`）时，`assertions[].expected` 输出 `***`；导出报告同样按项目敏感头判定。0.14.4 起正文中的 XML 属性值与自闭合敏感标签输出 `***`，Slack webhook 与 `/bot<id>:<token>` 路径保留主机但打码凭据；`GET /state` 的历史投影也按项目敏感头打码断言与失败详情。0.14.5 起路径脱敏只命中真实凭据段，普通 `/services/healthcheck`、`/v1/projects/<id>` 与 commit id 原样导出；URL 用户名/密码与敏感 fragment 打码，路径打码的历史标记 `masked=true`。0.14.6 起普通路径中的 `task-management`/`sk-learn` 不再被误判为 token；最终请求 URL 与重定向同样打码。0.14.7 起 `send requestId`/`dryRun` 必须解析到明确项目；最终/失败/未跟随重定向/`Location`/`dryRun` URL 与响应头统一打码，历史 params/variables 与 redirects 同步投影；请求、用例、套件 `rev` 跨 reload 持久化，`deleteCase` 禁用步骤并 bump 套件 `rev`；掩码参数无法还原返回 409 `masked_value_unresolved`。0.14.8 起请求体预览（`dryRun`/成功/失败）与幂等复用的 request/`failure.url` 使用同一套投影；历史落盘顶层 URL 改用已脱敏的 `historyRequest.url`；`publicRequest`/`publicRun`/`publicCase`/`publicSuite` 与流程断言 expected/actual 按项目敏感名打码；敏感 query 名按后缀匹配，`bot<id>:{{token}}` 保留。0.14.9 起 `send`/资产/运行/流程投影的断言 expected/actual 统一按项目敏感名打码，`failedAssertions` 与 `historyRequest` 不再出现在返回与导出中；urlencoded 预览覆盖百分号编码变体；`pageToken` 等分页游标保持原样；掩码断言回写精确还原，无法匹配时 `masked_value_unresolved` 阻止写回。0.14.10 起重复断言按数组位置与 `op` 还原，短 secret 编码变体也打码，`paginationToken` 等分页游标保持原样。0.14.11 起掩码断言在数组长度变化时停止按旧位置还原，删除同目标条目返回 409 `masked_value_unresolved`；`/events` 在写 SSE 头前加载 store，发布包与 HEAD 一致。0.14.12 起掩码断言回写要求整段 `type`/`op`/`path`/`header` 目标序列逐项一致才按位置还原，等长删除+新增不再串值；重复目标无法唯一匹配时返回 409 `masked_value_unresolved`。0.14.13 起每条断言带稳定 `id`（基于存储原值的 16 位指纹，不含 secret），导出与 `/state` 保留该字段；掩码回写按 `id` 优先还原，删除后追加同目标或重排不再串值，无法唯一还原的 `***` 返回 409 `masked_value_unresolved`。0.14.14 起断言 `id` 改为随机生成（不再由 `expected` 派生），按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 返回 409；任何带 `id` 的未还原 `***` 与 create 路径都 fail closed，工作区导出保留 `id`。0.14.15 起旧库缺失的断言 `id` 在首次加载时补随机 `id` 并写回，导出与 `/state` 的 `id` 跨进程稳定。0.14.16 起旧库断言 `id` 的首次写回在跨进程 store 锁内完成，锁内重新读取后再写，失败返回 503 `assertion_id_persist_failed`。0.14.17 起 v1 legacy store 的迁移也在同一把锁内完成，锁内重新检查正式 store；迁移或写盘失败返回 503 `legacy_migration_failed`，不再返回空库，stale lock 无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁按占用处理，异步与同步路径都在 deadline 后 fail closed，不再永久自旋。0.14.19 起 `lstatSync` 失败视为锁年龄未知，不再按 stale 删除；只有有限年龄超过阈值才 unlink，未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核；release 也只删除 token 仍属于自己的锁。0.14.21 起 release 会清理被 takeover 移走的自身隔离副本，save 前再次确认锁归属，锁被接管时返回 409 而不是写回旧 revision。0.14.22 起 release 的清理扫描覆盖主路径与隔离副本最多 4 轮，restore 回主路径的锁不会残留；writeAtomic 的 rename 与锁归属检查在同一同步 turn，rename 后再次确认；restore 只 link、不覆盖新锁，takeover rename 前复核 snapshot，heartbeat 从偏移 0 写回。0.14.23 起 release 在锁被移走/误移他人锁时写 `.released.<token>` 标记，restore 在 link 前后都拒绝 token 为空或已 released 的副本；`saveStore`/`withStoreLockSync` 在 activeLock 已丢失时返回 409 而不是重取锁覆盖新 revision；rename 后不再二次检查锁归属，已提交的写入不会误报失败。0.14.24 起锁归属检查与最终 rename 改在 `store.json.lock.commit` 提交保护锁内完成，旧 writer 被接管后不能再用旧 draft 覆盖新 revision；guard 自身 stale 可回收，2 秒超时返回 409 `store_busy`；`restoreQuarantine` link 后复核 inode/dev，不删除另一进程新建的活锁。0.14.27 起工具输出契约使用真实 DSH 宿主夹具复验，store schema、导出格式与锁文件布局均不变。0.14.28 起本地 schema 镜像与宿主逐字一致（required/enum/const/注解/循环引用/错位约束），夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表值；store schema、导出格式与锁文件布局仍不变。0.14.29 起公开投影在断言缺失时删除 `assertions`（不再落成 `null`），本地镜像补齐跨 realm 对象、稀疏数组与抛错 getter；store schema、导出格式与锁文件布局仍不变。0.14.31 起数组输出契约补齐额外/非枚举/symbol 键、索引 getter、null 原型与字节计数检查；store schema、导出格式与锁文件布局仍不变。0.14.32 起数组原生原型判断改为 realm 无关，严格模式接受跨 realm 普通数组、仍拒绝 null/外来原型；数组 items 改用 `value.flatMap` 展开以对齐宿主，length/getPrototypeOf/flatMap getter 与对象 ownKeys trap 都按宿主文案处理，畸形自定义 flatMap 帧 node 按宿主规则上抛到数组帧，夹具扩到 30 个代表值（含自定义 flatMap 函数与原始值/非法 type 帧 node）；store schema、导出格式与锁文件布局仍不变。
- `digest` 是去掉 `digest` 后 canonical JSON 的 sha256；同一 store 重复导出字节一致，可用于 diff 与回归比对。

## Flow

流程属于项目，只引用已保存请求，不复制请求内容：

```json
{
  "id": "f_...", "projectId": "p_...", "name": "登录后下单",
  "description": "", "stopOnFailure": true,
  "steps": [
    {
      "id": "s_...", "requestId": "r_login", "name": "登录取 token",
      "enabled": true, "delayMs": 0, "timeoutMs": null, "followRedirects": null, "verifyTls": null, "retries": 0, "retryDelayMs": 0, "allowPrivateNetwork": null,
      "variables": [{ "key": "username", "value": "demo", "secret": false, "enabled": true }],
      "assertions": [{ "type": "status", "op": "eq", "expected": "200" }],
      "extract": [{ "variable": "token", "from": "json", "path": "token", "required": true, "defaultValue": "" }]
    },
    { "id": "s_...", "requestId": "r_order", "name": "", "enabled": true, "delayMs": 200,
      "variables": [], "assertions": [], "extract": [] }
  ],
  "rev": 1, "createdAt": "...", "updatedAt": "..."
}
```

- 最多 100 步；步骤名留空时显示所引用请求名。
- `extract[].from`：`json | header | status | body`。`json` 支持点路径、`*` 与递归 `..`（最多 1000 个匹配、深度 32），`header` 用响应头名（大小写不敏感，读取发送时的原始头），`status` 取状态码，`body` 用正则（有捕获组取第 1 组）。
- 提取失败时，只要配置了非空 `defaultValue` 就用默认值兜底（`required: true` 也一样）；没有默认值且 `required` 为 true 才判该步失败。
- 步骤变量只覆盖本次步骤；提取值写入运行变量，后续步骤可用 `{{var}}` 引用。
- 步骤上的 `allowPrivateNetwork` 只供界面保存；`http_visual_flow` 工具不透传该字段，agent 不能借流程放宽宿主网络策略。
- secret 步骤变量在读取路径（`publicFlow`）中变为 `***` 且带 `masked: true`，更新时服务端按同键还原原值。

## Case

用例 = 一个请求 + 自己的断言、提取、变量与记忆，是套件的可复用单元。删除用例时，引用它的套件步骤会清空 `caseId` 并全部禁用（包括仍带 `requestId` 的步骤），避免套件在失去用例断言后静默通过；响应 `affectedSuites` 列出受影响的套件与步骤。0.12.3 起 `requestId` 必填；缺失时返回 400 `request_id_required`，避免创建无法运行的用例。0.12.4 起 `requestId` 还必须属于当前项目，跨项目返回 400 `request_project_mismatch`。

```json
{
  "id": "c_...", "projectId": "p_...", "key": "login-smoke", "name": "登录冒烟",
  "requestId": "r_login", "sourceHistoryId": "h_...", "tags": ["smoke", "auth"], "status": "active",
  "assertions": [{ "type": "status", "op": "eq", "expected": "200" }],
  "extract": [{ "variable": "token", "from": "json", "path": "token" }],
  "variables": [], "notes": [], "purpose": "", "expectation": "", "description": "",
  "rows": [
    { "id": "row_...", "name": "alice", "variables": [{ "key": "username", "value": "alice", "secret": false, "enabled": true }] }
  ],
  "lastVerifiedAt": "...", "lastRun": { "id": "run_...", "status": "passed" },
  "rev": 1, "createdAt": "...", "updatedAt": "..."
}
```

- `key` 项目内唯一（409 `duplicate_key`）；`name` 可重复。0.13.0 起 `sourceHistoryId` 记录用例由哪条历史创建（界面「创建用例」会写入），便于从证据回溯。
- 运行用例走与流程相同的运行引擎，run 的 `targetKind` 为 `case`，`flowId` 指向用例 id。
- `rows` 可选：每行一组变量，用例运行与套件引用都按行展开为独立步骤，`stepId` 为 `<base>__<rowId>`，运行与报告带 `rowId` / `rowName`。最多 50 行、每行 30 个变量；无变量的行忽略；secret 值读取时打码，PATCH 回写掩码时保留原值。无 `rows` 时保持单步行为。

## Suite

套件 = 有序步骤，每步可引用用例或请求；默认复用流程步骤的全部字段：

```json
{
  "id": "su_...", "projectId": "p_...", "key": "regression", "name": "回归套件",
  "description": "", "tags": ["regression"], "status": "active", "baselineRunId": "",
  "variables": [], "notes": [], "stopOnFailure": true,
  "steps": [
    { "id": "s_...", "caseId": "c_login", "requestId": "r_login", "name": "", "enabled": true,
      "delayMs": 0, "variables": [], "assertions": [], "extract": [] }
  ],
  "lastVerifiedAt": "...", "lastRun": null,
  "rev": 1, "createdAt": "...", "updatedAt": "..."
}
```

- 每步二选一：`caseId` 引用用例，或 `requestId` 直接引用请求；用例步骤的断言/提取与步骤级覆盖合并。0.13.0 起 `baselineRunId` 可固定对比基线（为空时沿用最近一次完整运行），供报告与后续基线比较使用。
- `POST /suites/:id/run` 的 `select` 支持 `all | failed | tag | case`；`failed` 只重跑上次失败的步骤（按稳定 `step.id` 匹配），`tag` 按用例 tag 过滤，`case` 必须给 `caseId`。`failed` 的基线取最近一次 `all` / `failed` 运行；`case` 或 `tag` 部分运行不会覆盖失败基线。
- 套件运行同样是单一 `flowRuns` 实体，`targetKind` 为 `suite`，`suiteId` / `suiteName` 记录来源，`suiteSelection` 记录 `all | failed | tag | case`，步骤带 `caseId`。只有 `select=all` 且全部启用步骤成功时才写套件级 `lastVerifiedAt`；部分运行只更新 `lastRun`。

## FlowRun

每次运行持久化一条，按目标保留最近 20 条、全局最多 120 条：

```json
{
  "id": "run_...", "targetKind": "flow", "flowId": "f_...", "flowName": "登录后下单",
  "suiteId": "", "suiteName": "", "suiteSelection": "", "projectId": "p_...",
  "status": "passed", "source": "panel", "sessionId": "",
  "environmentId": "e_...", "environmentName": "Dev", "stopOnFailure": true,
  "variables": { "token": "..." }, "startedAt": "...", "finishedAt": "...", "ms": 312,
  "steps": [{
    "index": 0, "stepId": "s_...", "requestId": "r_login", "caseId": null,
    "rowId": null, "rowName": "", "name": "登录取 token",
    "method": "POST", "url": "https://.../login", "skipped": false, "notRun": false, "queued": false, "phase": "passed", "ok": true,
    "status": 200, "ms": 120, "size": 88, "attempts": 1,
    "assertions": { "passed": 1, "total": 1, "results": [] },
    "extract": { "token": { "ok": true, "value": "***", "from": "json", "masked": true } },
    "error": null, "warnings": [],
    "request": { "method": "POST", "url": "...", "headers": [], "bodyPreview": "..." },
    "response": { "status": 200, "headers": [], "bodyText": "…≤4KB" },
    "startedAt": "...", "finishedAt": "..."
  }],
  "error": null
}
```

- `targetKind`：`flow | suite | case`；套件运行写 `suiteId` / `suiteName` 与 `suiteSelection`（`all | failed | tag | case`），用例运行把 `flowId` 指向用例 id，步骤写 `caseId`。三种目标共用同一个运行引擎与同一张运行表。
- `status`：`running | passed | failed | cancelled | interrupted`；任一步失败即 failed，用户取消为 cancelled，宿主重启时遗留的 running 记录标为 interrupted；失败或取消后未执行的步骤带 `notRun: true` 与 `reason`。
- 运行开始先写入一条 `running` 记录，steps 为完整的 queued 计划；每个步骤结束更新内存中的 run 并通过 SSE 推送，结束时用同 id 的最终记录替换。事件流本身不落库。
- 活动运行的 `queued: true` 表示尚未开始，`phase` 为 `queued | delaying | sending | passed | failed | skipped`；取消与未执行步骤用 `cancelled` / `notRun` 标志区分。
- `GET /runs/active` 与 `GET /runs/:id/events?after=` 读取活动运行；`GET /runs/:id` 先返回活动快照，再回退到持久化记录。
- `source`：`panel | agent`。
- 列表接口返回 `publicRunSummary`（不含 steps 正文），详情接口返回 `publicRun`（步骤请求/响应头、请求 URL query、`variables` 与敏感 `extract` 值均再打码）。
- 失败或取消步骤 `error.code`：`assertion_failed | extract_failed | request_not_found | cancelled` 或发送引擎错误码；未执行步骤 `error` 为 null。
- 单次运行最多保留 500 步（数据行展开后可能多于套件步骤数）。

## Run report

`GET /runs/:id/report?format=json` 在运行与步骤之外返回对比信息：

```json
{
  "schemaVersion": 1,
  "run": { "id": "run_...", "status": "failed", "suiteSelection": "failed" },
  "baseline": { "runId": "run_...", "status": "failed", "startedAt": "...", "ms": 19, "suiteSelection": "all" },
  "comparison": { "newFailures": 0, "fixed": 0, "stillFailing": 1, "newSteps": 0, "removedSteps": 0, "durationDeltaMs": 8 },
  "flake": { "historyCount": 10, "flakySteps": [], "failingSteps": 1 },
  "steps": [{ "rowId": "row_...", "rowName": "alice", "baseline": null, "flake": { "state": "new", "runs": 1, "passes": 1, "failures": 0, "transitions": 0 } }]
}
```

基线取同目标的最近一次已完成运行；`select=failed` 的基线取最近一次 `all` / `failed` 运行，`case` / `tag` 只与同选择比较。失败步骤按稳定 `stepId`（含行后缀）匹配。步骤 `baseline.change` 为 `new | fixed | still-failing | regressed | changed | unchanged`；步骤 `flake.state` 为 `new | stable | failing | flaky`，统计最近 10 次运行。

CLI 的 `--format html` 用同一份报告渲染自包含 HTML（内联 CSS、无脚本/外链）；HTML 只是呈现层，不增加字段。

## Suggestions

记忆建议是纯派生结果，不落库。`GET /suggestions?projectId=` 读取项目内缺少稳定 `key` 或 `tags` 的请求/用例/套件，返回：

```json
{ "id": "sg_...", "target": "request", "targetId": "r_...", "targetName": "1 获取 Token", "field": "key", "value": "get-token", "reason": "接口缺少稳定 key（基于方法/路径）", "confidence": "high", "createdAt": "..." }
```

`POST /suggestions/apply` 逐条应用：校验目标与项目、`key` 在同项目同类资产内唯一、`tags` 非空，然后用对应 `updateRequest` / `updateCase` / `updateSuite` 带 `baseRev` 写入并 bump revision。不会批量应用，也不会在读取建议时改数据。

## 打码规则

`publicStore()` 统一投影：

- secret 变量：`value` 变空串并带 `masked: true`；
- `auth.token/password/value`：非空变 `***`；
- 敏感请求头（authorization、cookie、x-api-key、x-auth、x-token、proxy-authorization 等）：值变 `***`；若值中含 `{{var}}` 模板，模板保留、其余片段打码，保证变量依赖仍可派生；
- 面板提交 `***` 时，服务端按同键还原原值（`preserveMasked`），避免保存把密钥写成星号。

## v5 → v6 迁移

读取到 `schemaVersion: 5` 时先把原文件复制为 `store.json.v5.bak`，再原地升级：项目补 `settings`（`captureBodyBytes` / `sensitiveHeaders` / `retention`），历史补 `tool` / `runId` / `parentHistoryId` / `idempotencyKey` / `requestFingerprint` / 响应指纹 / `timings` / `captureBytes`，用例补 `sourceHistoryId`，套件补 `baselineRunId`，落盘为 v6，并提示 `migrated_v5`。旧字段与运行记录原样保留。

## v4 → v6 迁移

读取到 `schemaVersion: 4` 时先把原文件复制为 `store.json.v4.bak`，再原地升级：补空 `cases` / `suites` 数组、请求补 `key` / `tags` / `status` / `notes` / `lastVerifiedAt` 的缺省值，随后继续 v5→v6 的字段回填，落盘为 v6，并提示 `migrated_v4`。旧流程与运行记录原样保留，仍可回看和运行。

## v3 → v6 迁移

读取到 `schemaVersion: 3` 时先把原文件复制为 `store.json.v3.bak`，再原地升级：先补项目 `kind` / `status`（`alias: "legacy-v1"` 的旧导入标为 `imported` / `unbound`，其余为 `workspace` / `active`），再补空 `cases` / `suites` 与请求记忆字段，随后继续升级到 v6，并提示 `migrated_v3`。同 `key` 多份项目时，资产最多者保持 `active`，其余标 `conflict`。

## v2 → v6 迁移

读取到 `schemaVersion: 2` 时原地升级：补空 `flows` / `flowRuns` / `cases` / `suites`，settings 缺省键回填，请求补记忆字段，随后继续升级到 v6，并提示 `migrated_v2`。旧字段不删除，可回退读取。

## v1 迁移

来源：`~/.dsh/postman-desktop/store.json`（无 schemaVersion）。

1. 建 `key=null`、`kind=imported`、`status=unbound` 的项目「发包台导入」。
2. collections → collections，requests → requests，environments → 全局环境。
3. history 映射为 `source=panel`，响应样本截到 4KB。
4. 原文件复制为 `store.json.v1.bak`，只读；`settings.migrate` 记录源文件 sha256，重复调用幂等。
