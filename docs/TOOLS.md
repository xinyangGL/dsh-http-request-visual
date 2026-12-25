# Agent 工具契约

「接口台」只注册四个 agent 工具：`http_visual_assets`、`http_visual_send`、`http_visual_run`、`http_visual_history`。文档、示例与技能都应只使用这四个名字。

## 通用约定

- **项目**：`project` 可传项目 id、名称或工作区路径；省略时取当前会话工作区。`http_visual_assets action=overview` 是唯一会在省略项目时按工作区自动登记的入口。其他动作在无法解析到已登记项目时返回 400 `project_required` 或 404 `project_not_found`。只有 `http_visual_assets action=list`、`http_visual_run action=list`、`http_visual_history`（list）支持显式 `project=all`。
- **结果**：成功为 `{ ok: true, summary, ... }`；业务失败为 `{ ok: false, code, error, details, suggestion, summary }`。断言失败或非预期 HTTP 状态时 `ok=false`，同时带 `code`、`verdict`、`httpOk`、`failure`、`result`，便于区分工具执行错误与接口结果。
- **预算**：`send` 用 `select` / `fields` / `maxBodyChars`；`run` 用 `verbosity`；`history get` 用 `fields` / `maxBodyChars`。默认都不回传正文全文。
- **未知枚举**：显式传入不支持的 `action`、`kind` 等值返回 400 `invalid_arguments`；省略时使用各工具的默认值。
- **删除**：必须显式传 `confirm: true`；否则返回 400 `confirm_required`。

## http_visual_assets

管理已保存请求、用例、套件、流程与项目概览。

参数：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `kind` | `request\|case\|suite\|flow` | 资产类型，默认 `request` |
| `action` | `overview\|list\|get\|save\|update\|delete\|promote` | 默认 `list` |
| `id` | string | 资产 id；请求/流程的 `get` 与流程度可传 key 或名称；`update`/`delete` 必填 |
| `historyId` | string | `promote` 或 `kind=request action=save` 使用的历史证据 |
| `name` | string | `promote` 命名；`save`/`update` 覆盖名称 |
| `project` | string | 项目 id、名称或工作区；省略取当前会话工作区；仅 `list` 可传 `all` |
| `q` | string | `list` 关键词；`overview` 的补充匹配关键词 |
| `tag` / `status` / `stale` | string / enum / boolean | `list` 过滤条件（请求/用例/套件）；`stale` 仅对请求有意义 |
| `tags` | string[] | 仅 `overview`：只补充同时带这些 tag 的资产 |
| `limit` | integer | `list` 条数，默认 50，上限 200 |
| `input` | object | `save`/`update` 的资产内容，字段见下 |
| `confirm` | boolean | `delete` 必须为 `true` |

`input` 常用字段：

- `request`：`name`、`key`、`method`、`url`、`headers`、`params`、`body`、`bodyType`、`form`、`auth`、`variables`、`assertions`、`purpose`、`expectation`、`description`、`contract`、`tags`、`status`、`visibility`、`notes`、`mode`（`create\|update\|upsert`，仅 `action=save` 且 `kind=request`）。`headers`/`params`/`form` 可传对象或 `[{key,value}]` 数组，`variables` 可传对象。命中已有请求时按补丁只更新传入字段。
- `case`：`name`、`key`、`requestId`（必填）、`assertions`、`extract`、`variables`、`rows`、`tags`、`status`、`notes`、`description`。
- `suite`：`name`、`key`、`steps`（每步 `{caseId}` 或 `{requestId}` 等）、`tags`、`status`、`notes`、`description`。
- `flow`：`name`、`description`、`stopOnFailure`、`steps`。步骤字段：`requestId` 或 `request`（已保存请求的 id/名称，或内联请求对象）、`name`、`enabled`、`delayMs`、`timeoutMs`、`followRedirects`、`verifyTls`、`allowPrivateNetwork`、`retries`、`retryDelayMs`、`variables`、`assertions`、`extract`。内联请求按 key、名称或 method+url 复用已有请求，否则自动保存。

动作：

- `overview`：返回 `project`、`counts`、`tags`、`environments`、`activeEnvironment`、`recentChanges`、`recentFailures`、`stale`、`recommended`、`summary`（≤2000 字符，`truncated` 标记截断）。
- `list`：返回 `total`、`truncated` 与 `requests` / `cases` / `suites` / `flows` 之一；请求摘要省略长 `contract`。
- `get`：返回单条资产；请求可按 id、key 或名称读取，返回完整公开投影（含契约正文，敏感值打码）。
- `save` / `update`：创建或更新资产；`kind=flow` 的步骤校验与旧流程编辑一致；流程运行不在此工具。
- `delete`：删除资产；删除用例会禁用引用它的套件步骤并在 `affectedSuites` 返回受影响摘要。
- `promote` / `kind=request action=save + historyId`：把一条历史证据保存为请求；模板含打码值时返回 409，不静默保存。

## http_visual_send

发送 HTTP 请求、复跑历史证据，并把结果写入项目历史。

| 参数组 | 关键参数 |
| --- | --- |
| 目标 | `requestId`、`requestRef`、`historyId` 三者互斥；都不传时必须传 `url` |
| 请求 | `method`、`url`、`params`、`headers`、`body`、`bodyType`、`form`、`auth`、`variables`、`timeoutMs`、`followRedirects`、`verifyTls`、`allowPrivateNetwork` |
| 校验 | `assertions`：`[{type,op,expected,path,header}]`；未知操作符返回 400 |
| 环境 | `project`、`environment` |
| 保存 | `name`、`save`、`saveName`；`save: true` 按 key 或名称原地 upsert，命中同一 id 不产生副本 |
| 预算 | `select`（`summary\|body\|headers\|all`）、`fields`（点路径，最多 50）、`maxBodyChars`（默认 20000，最大 100000，0 省略正文） |
| 幂等/预演 | `idempotencyKey`、`dryRun`、`confirm`、`next` |

主要返回字段：`code`、`assertions`、`sent`、`callId`、`historyId`、`verdict`（`passed\|failed\|null`）、`httpOk`、`expectedHttpFailure`、`details`、`failure`、`dryRun`、`idempotent`、`replay`、`fieldsMissing`、`next`、`project`、`revision`、`savedRequest`、`warnings`、`result`。

- `result` 是唯一包含请求/响应正文的地方；`summary` 只放可读摘要，响应正文预览最多 2000 字符。
- `dryRun: true` 只解析变量、请求头与正文，不发网络、不写历史、不更新验证时间；`callId`/`historyId` 为 `null`。
- `idempotencyKey` 在同一项目内相同请求直接返回原证据（`idempotent: true`），不同请求返回 409 `idempotency_conflict`。
- 环境已变更且历史用过密钥时，`historyId` 复跑需显式 `confirm: true`；无法还原的掩码值返回 409，不会发出 `***`。
- 常见诊断码：`missing_variables`、`invalid_arguments`、`assertion_failed`、`http_error`、`timeout`、`dns_failed`、`private_network_blocked`、`request_project_mismatch`、`history_project_mismatch`。

## http_visual_run

| 参数 | 说明 |
| --- | --- |
| `action` | `run\|list\|report`，默认 `run` |
| `target` | `run` 必填：`flow\|suite\|case`；`list` 可用于过滤 |
| `ref` | `run` 的目标 id、key 或名称 |
| `select` / `tag` / `caseId` | 仅套件：`all\|failed\|tag\|case`；`select=tag` 需要 `tag`，`select=case` 需要 `caseId`；对流程传这些会返回 `invalid_arguments` |
| `environment`、`variables`、`stopOnFailure` | 运行环境与覆盖 |
| `verbosity` | `summary\|steps\|full`，默认 `summary`；`steps` 保留请求/响应头等元数据，`full` 含响应正文样本；超过约 64KB 自动裁剪并置 `truncated` |
| `dryRun` | 只解析与预演，不发送、不写运行记录、不更新验证时间 |
| `maxRunMs` | 仅 `run`：1000–600000，默认 180000；超时中止并返回 `run_deadline_exceeded` |
| `runId` | `report` 必填 |
| `limit` | `list` 条数，默认 10，上限 50 |

- `run` 返回 `runId`、`status`（`passed\|failed\|cancelled`）、`target`、`counts`、`failedStep`、`ms`、`code`、`run`、`flow`、`project`、`revision`。`ok` 仅在 `passed` 时为 `true`。
- 默认 `verbosity=summary` 时 `run.steps` 仍包含每步状态、耗时、断言与提取，不带请求/响应正文。
- `run_deadline_exceeded`：正在执行的请求被中止，其步骤 `error.code=run_deadline_exceeded`；未执行步骤 `notRun=true` 且 `reason=deadline_exceeded`；运行记录以 `cancelled` 持久化，不更新任何 `lastVerifiedAt`。
- `dryRun: true` 对流程、用例、套件都零落库、零验证时间更新、零 live 事件，`revision` 为 `null`。
- `list` 返回 `runs` 摘要；`report` 返回完整 JSON 报告（含 `baseline`、`comparison`、`flake`）。
- 常见错误：`target_required`、`ref_required`、`flow_not_found`、`case_not_found`、`suite_not_found`、`run_id_required`、`run_project_mismatch`、`project_required`、`no_failed_history`、`no_failed_steps`。

## http_visual_history

只读查看历史证据，不发送网络、不写 store、不产生 live 事件。

- `action=get`：需要 `id`（`h_...`）。返回 `entry`（公开投影，正文默认截断到 20000 字符）；`fields` 传顶层点路径时仅返回所选字段并给出 `fieldsMissing`。
- `action=list`：可按 `project`（或 `all`）、`q`、`sessionId`、`source`、`verdict`、`status`、`before`、`beforeId`、`offset`、`limit`（默认 20，上限 100）筛选；返回 `entries`、`total`、`next`。
- `action=session`：查看某个会话的证据，`sessionId` 省略时用当前会话。
- 证据条目包含 `callId`、`requestId`、`source`、`sessionId`、`tool`、`runId`、`parentHistoryId`、`method`、`url`、`status`、`ms`、`size`、`verdict`、断言摘要以及 `environment`/`variables`/`secretKeys`/`masked` 等来源信息。

## 常见错误码

| 码 | 含义 |
| --- | --- |
| `invalid_arguments` | 参数组合、枚举或取值非法 |
| `project_required` / `project_not_found` | 未解析到项目 / 项目不存在 |
| `request_project_mismatch`、`asset_project_mismatch`、`history_project_mismatch`、`run_project_mismatch` | 目标不属于当前项目 |
| `*_not_found` | 请求、流程、用例、套件、运行或历史不存在 |
| `duplicate_name` / `duplicate_key` | 名称或 key 冲突 |
| `request_in_use` | 删除的请求仍被用例、套件或流程引用 |
| `confirm_required` | 删除未传 `confirm: true` |
| `replay_needs_saved_request` / `replay_environment_missing` / `replay_environment_changed` | 历史证据无法忠实复跑 |
| `masked_url_unresolved` / `masked_value_unresolved` | 提交的掩码值无法还原，拒绝静默写入 |
| `store_busy` / `store_unreadable` / `store_too_large` | 本地 store 暂时繁忙、不可读或超过上限 |
