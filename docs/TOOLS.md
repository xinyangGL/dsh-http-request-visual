# Agent 工具契约

八个工具都在插件 `apply()` 时注册；每个工具声明 `parameters`（JSON Schema）与 `output.schema`，`render` 返回一段文本摘要供模型直接阅读。

agent 调用 `http_visual_send`、`http_visual_flow`（run）或 `http_visual_test`（run）时，宿主还会发布只含元数据的 live 事件；0.12.2 起历史还会记录本次使用的环境、非密变量与脱敏标记，复跑按这份 provenance 还原；0.14.0 起复跑可用 `http_visual_send historyId` 并沿用同一输出预算；DSH 客户端据此自动展开原生右侧栏的「实时接口」页签，默认按当前会话过滤，也可在面板切到全部会话。flow 的 `run.start`/`run.step`/`run.end` 与单请求事件走同一条 feed。事件不保存正文、请求头或密钥，URL 在进入 feed 前脱敏；这是展示层，不改变工具返回或运行引擎。0.9.0 起面板还显示实时通道状态与「当前」调用耗时；清空后可在 8 秒内撤销，宿主通过 `POST /live/undo` 恢复内存事件。0.10.0 起单请求的 start/end 事件与工具返回都带 `callId`，end 在历史写入成功后发布并带 `historyId` 与 `persisted:true`；写入失败发 `persisted:false` 与 `history_write_failed`。流程的 `run.end` 同样带 `persisted`。0.11.0 起面板可在「历史」页签按 `callId`/`requestId`/会话回查已落库调用，打开详情抽屉或导出证据 JSON（`GET /evidence`）；这只是同一批事件的展示与导出，不新增 agent 工具，也不改变工具返回。0.12.0 起历史搜索改由服务端执行（`GET /history?q=`，覆盖 URL、名称、方法、状态与证据 id），详情抽屉可直接「复跑这条请求」（`POST /history/:id/replay`：优先复用已保存请求，请求缺失时用历史里的脱敏快照），复跑结果写入新的历史条目。0.12.4 起历史快照在写入时即打码字面 Authorization/query/auth 并保留 `{{var}}`；无请求模板的历史复跑/保存返回 409 `replay_snapshot_unavailable` / `promote_snapshot_unavailable`，不再假装能复现。0.13.0 起新增只读的 `http_visual_history` 与资产工具 `http_visual_assets`；`http_visual_send` 增加 `select`/`fields`/`maxBodyChars`/`dryRun`/`idempotencyKey`/`next`；`http_visual_test` 收缩为 `run`/`list`/`report`；旧 action 从 0.14.4 起返回 400 `deprecated_action`，0.15.0 移除旧参数。

## http_visual_send

发送一个请求，自动落历史。二选一：

- `requestId`：发送已保存请求（可同时给字段覆盖，未给的字段沿用原请求）；
- 内联 `method` + `url`：不保存也能发；
- `historyId`：复跑一条历史证据，沿用其请求模板、环境与变量，并同样受 `select`/`maxBodyChars`/`fields` 约束。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| requestId | string | 已保存请求 id |
| historyId | string | 复跑历史证据（`h_...`）；与 `requestId`、`dryRun` 互斥 |
| project / cwd | string | 内联请求的归属项目；缺省按会话工作区解析 |
| method | string | GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS |
| url | string | 可含 `{{var}}` |
| params / headers | array | `[{key,value,enabled}]` |
| body | object/string | 普通对象按 JSON 序列化；带 `type` 且同时有 `raw`/`form`/`urlencoded`/`formdata`/`binaryBase64`/`body` 任一字段的对象才当 wrapper；字符串原样。`bodyType` 决定编码；`urlencoded` wrapper 的 `raw` 字符串会解析成表单行，`formdata` 的 `raw` 字符串返回 400 |
| bodyType | string | `json|text|xml|urlencoded|formdata|binary` |
| form | array/object | `[{key,value}]` 或对象，等价 urlencoded/formdata 字段 |
| auth | object | `{type,token,username,password,key,value,in}` |
| variables | array/object | 调用级变量覆盖，优先级最高 |
| assertions | array | `[{id,type,op,path,header,expected}]`；`id` 由服务端生成并在读取时返回，提交时按 `id` 还原掩码值 |
| timeoutMs | number | 默认 30000，上限 120000 |
| followRedirects | boolean | 默认 true，最多 5 跳 |
| verifyTls | boolean | 默认 true |
| allowPrivateNetwork | boolean | 默认仅回环（127/8、localhost、::1）；宿主设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` 且此处 true 才放行全部内网，仅 true 而宿主未开仍只允许回环，false 连回环也拒绝；每一跳重新校验，跨源跳转剥离 Authorization/Cookie/Host/Proxy-Authorization |
| save / saveName | boolean/string | 为 true 时把本次请求保存为项目请求 |
| select | string | 返回投影：`all`（默认）、`summary`（只留状态与体量）、`body`、`headers` |
| fields | array | 只返回指定点路径字段（最多 50 个，如 `result.response.status`、`historyId`）；`ok` 与 `summary` 始终保留 |
| maxBodyChars | integer | `result.response` 正文上限，默认 20000，上限 100000；0 表示不返回正文 |
| dryRun | boolean | 只解析请求与校验策略、不发送、不写历史；返回 `request` 与 `response:null` |
| idempotencyKey | string | 同一键复用首次历史证据而不重复发送；同键不同请求返回 409 `idempotency_conflict`。0.14.3 起 0.14.0 的 `v2:` 指纹只在同一环境 rev 内复用，环境 secret 轮换后同键返回 409 |
| next | boolean | 默认 true，返回读取/提升下一步；false 时不返回 |
| confirm | boolean | `historyId` 复跑时，若原环境已变更且用过 secret，需显式 true 才按当前环境继续 |

返回：

```json
{
  "ok": true,
  "code": null,
  "callId": "c_0123456789abcdef",
  "verdict": "passed",
  "httpOk": true,
  "expectedHttpFailure": false,
  "details": null,
  "assertions": { "passed": 1, "total": 1, "results": [] },
  "historyId": "h_...",
  "project": { "id": "p_...", "name": "…" },
  "revision": 7,
  "savedRequest": null,
  "dryRun": false,
  "idempotent": false,
  "fieldsMissing": [],
  "replay": null,
  "failure": null,
  "next": { "historyId": "h_...", "read": "http_visual_history action=get", "promote": "http_visual_assets kind=request action=promote" },
  "warnings": [],
  "result": {
    "ok": true, "verdict": "passed", "httpOk": true, "expectedHttpFailure": false, "code": null, "message": "",
    "request": { "method": "GET", "url": "https://…", "headers": [], "bodyPreview": "", "bodyBytes": 0 },
    "response": { "status": 200, "statusText": "OK", "headers": [], "bodyText": "…", "size": 12, "ms": 42, "binary": false, "truncated": false, "redirects": [] },
    "assertions": { "passed": 1, "total": 1, "results": [] },
    "timing": { "ms": 42, "timeout": 30000 },
    "warnings": []
  },
  "summary": "GET https://…\nHTTP 200 OK · 42ms · 12B"
}
```

0.9.0 起不再同时返回顶层 `request`/`response`，请求与响应只在 `result` 内出现一次。文本正文最多 20000 字符，二进制 base64 最多 2000 字符，被截断时带 `bodyClipped: true`；`summary` 里的正文另有 2000 字符上限，超出时提示「摘要已截断，完整正文见 result.response」。`assertions[].path` 支持 `$.a.b[0]`、`$["key"]`、`*` 通配与递归 `..`，最多 1000 个匹配、深度 32；正则断言限制 pattern 512 字符、输入 20000 字符。`timeoutMs` 最小 1000、最大 120000。`send` 不跨调用保存 Cookie；需要登录态串联时用流程。`body` 接受普通对象（按 JSON 序列化）与 `{type:"json",raw:"…"}` wrapper；wrapper 判定为「`type` 是字符串且同时带 `raw`/`form`/`urlencoded`/`formdata`/`binaryBase64`/`body` 任一自有字段」，`{type:"json"}` 这类只有 type 的对象仍按普通 JSON body。`{type:"urlencoded",form:{a:1}}` 与 `{type:"formdata",form:[…]}` 分别按表单编码发送；工具层还接受 `{type:"urlencoded",raw:"a=1&b=2"}` 并解析成表单行，HTTP `/send` 仍按 body 字段透传；`bodyType:"urlencoded"` 配合原始字符串 `a=1&b=2` 也会解析成表单行，而不是发送空 body；`bodyType:"formdata"` 的原始字符串无法可靠拆成 multipart 字段，会返回 400 `invalid_arguments`，请改用 `form` 数组/对象。`binaryBase64` 必须是合法 base64，否则 400 `invalid_arguments`。未知 `type` 的普通对象（如 `{type:"message",body:"hi"}`）按 JSON 发送，不再误判为 wrapper；只有未知 type 同时带 `raw`/`form`/`binaryBase64` 等 wrapper 字段时才返回 400。`bodyType` 只接受 `json|text|xml|urlencoded|formdata|binary|none`，未知值返回 400 `invalid_arguments`。失败时 `summary` 先给「失败: [code] message」，再给 HTTP 状态与最多 2000 字符的响应正文预览；成功时不再重复响应头与正文。返回顶层 `failure` 为 `{ code, message, status, statusText, url, bodyPreview, bodyBase64, assertionFailures }`，成功为 null。`callId` 在历史、live 与工具返回三处一致；`historyId` 只在历史写入成功后出现。0.13.0 起 `select`/`fields`/`maxBodyChars` 控制返回体积：`summary` 不返回正文与请求头，`headers` 不返回正文，`fields` 在最终返回值上投影且强制保留 `ok` 与 `summary`。`historyId` 复跑与普通发送共用同一套投影与截断：`replay` 给出源证据、是否用快照、环境是否变更；`fields` 里不存在的点路径会列进 `fieldsMissing`，不再静默丢弃。`dryRun` 返回 `dryRun:true`、`response:null`、`callId:null`、`historyId:null`，不发送也不写历史；0.14.25 起这两个 id 在 schema 中允许 null；`idempotencyKey` 命中时返回 `idempotent:true` 与首次的 `historyId`，不再次发送，同键换了请求则 409 `idempotency_conflict`。返回顶层还有 `httpOk`（仅 2xx/3xx）、`expectedHttpFailure` 与 `details`；缺变量时 `details.missing` 列出变量名。

结果分两层：`httpOk` 只表示 HTTP 状态是 2xx/3xx；`verdict` 是测试结论。2xx/3xx 有断言时看断言：全部通过即 `verdict=passed`，任一条失败即 `failed` / `code=assertion_failed`。非 2xx/3xx 必须同时满足「全部断言通过」且「至少一条通过的状态断言（`type=status`）」才是 `verdict=passed`、`ok=true`、`expectedHttpFailure=true`、`code=null`；如果只有 body/header/json 断言通过，结果仍是 `failed` / `code=http_error`，并提示缺少通过的状态断言。没有断言时，2xx/3xx 为 `passed`，4xx/5xx 为 `failed` / `code=http_error`。若请求已到达服务器，`response` 仍会返回。通用断言 `op` 接受 `eq|neq|contains|not_contains|matches|not_matches|gt|gte|lt|lte|exists|type|length|in`；`status` 只接受 `eq|neq|in`，`time` 只接受 `neq|gt|gte|lt|lte`（0.12.2 起不再接受 `eq`；旧库里的 `time eq` 读取时归一为 `lte`）。`send`/`save`/`flow` 保存时传未知组合返回 400 `invalid_arguments` 并列出可用值；运行引擎对历史遗留的未知 `op` 会记为失败并给出「不支持的断言操作符」，不会静默按 `eq` 处理。

| code | 含义 |
| --- | --- |
| invalid_url | URL 非法或缺少协议 |
| missing_variables | 变量未定义，`details.missing` 列出全部键，**不发网络** |
| dns / connect / tls | 网络阶段失败 |
| timeout | 超过 timeoutMs |
| aborted | 调用方取消 |
| too_large | 响应超过 8MB |
| private_network_blocked | 非公网地址超出当前策略（默认只允许回环；需宿主 env + 显式 true 才全放行） |
| assertion_failed | HTTP 成功但至少一条断言未通过（`response` 与 `assertions.results` 仍完整返回） |
| http_error | 没有断言且收到 4xx/5xx（响应仍完整返回） |

预期内的 4xx/5xx 不应被当成失败，但必须给它一条通过的状态断言：例如 `status eq 404`、`status neq 500` 或 `status in "404,410"`，结果才是 `verdict=passed`、`expectedHttpFailure=true`、`code=null`；面板显示 amber「404 · 预期失败」。只加 body 断言不会改变失败结论。

## http_visual_save

保存/更新请求。`mode` 默认 `upsert`：先按 `key`、再按 `name` 复用；`create` 要求 `name` + `url`，重名或重 key 返回 409（`duplicate_name` / `duplicate_key`），`details.id` 给出已有请求；`update` 需要 `key` 或 `name`，不存在返回 404 `request_not_found`。

记忆字段：`key`（≤64，项目内唯一稳定标识）、`tags`（≤8，小写）、`status`（`active | draft | deprecated`）、`notes`（≤10 条，`{ kind: "gotcha"|"convention"|"fixture"|"deprecation", text }`，正文 ≤280 字符）、`purpose`、`expectation`、`description`、`visibility`。secret 变量与敏感头仍打码。

## http_visual_list

列项目内请求。`query` 模糊匹配名称/URL/method/purpose/expectation/tag；`tag`、`status`、`stale`（从未验证或超过 30 天）过滤；`detail` 默认 `brief`（id / name / method / url / key / tags / stats），`full` 返回完整请求。默认 50 条、上限 200。没有 `project` 时先按会话工作区找项目，找不到则列出全部项目。secret 已打码。返回含 `total`（过滤后总数）与 `truncated`（是否被 `limit` 截断），便于 agent 判断要不要收窄查询。`stats` 包含 `runs / passed / failed / lastStatus / lastMs / p95Ms / lastError / lastRunAt`。

## http_visual_flow

列出、保存或运行流程。流程属于项目，步骤引用已保存请求；运行按顺序执行并持久化运行记录。0.3.0 起新资产优先用用例/套件，`http_visual_flow` 保留为流程兼容入口。用例/套件由 `http_visual_assets` 管理（`kind=case|suite` 的 list/get/save/update/delete），由 `http_visual_test action=run` 运行；需要由 agent 新建可复用流程时，用 `http_visual_flow` 保存。运行结果含 `runId`，可再用 `http_visual_test action=report` 取报告。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| action | string | `run`（默认）\| `save` \| `list` |
| flow | string | 流程 id 或名称；`run` 时必填 |
| project | string | 项目 id、名称或工作区路径；`save`/列表作用域。`run`/`save` 必须解析到一个项目，缺省按会话工作区；`list` 可显式 `all` |
| name | string | `save` 时的流程名，项目内唯一 |
| description | string | 流程说明 |
| steps | array | `[{ requestId | request, name?, enabled?, delayMs?, timeoutMs?, followRedirects?, verifyTls?, retries?, retryDelayMs?, variables?, assertions?, extract? }]`；`request` 可为请求 id/名称字符串，或 `{name,method,url,...}` 内联对象 |
| variables | object | 本次运行变量覆盖，优先级最高 |
| environment | string | 环境 id；缺省用项目当前激活环境 |
| stopOnFailure | boolean | 失败后停止，缺省沿用流程设置 |

`steps[].extract`：`[{ variable, from: "json"|"header"|"status"|"body", path?, header?, regex?, required?, defaultValue? }]`。`from=header` 读取发送时的原始响应头，因此 `set-cookie`、`x-auth` 等展示层已打码的头仍可用于下一步；运行投影与 `extract` 仍按变量名打码。

内联 `steps[].request` 先按 key、再按名称、最后按 method+URL 在项目内复用；没有匹配时以 `source=agent` 自动保存一个请求再绑定。缺少 url 返回 400 `request_url_required`；既无 requestId 也无 request 返回 400 `request_required`。

每个流程运行共享一个内存 RFC 6265 Cookie jar（不持久化）：登录步骤的 `Set-Cookie` 会按 domain/path/secure/过期规则保存，后续步骤自动带上；手写 `Cookie` 头优先，同名 cookie 以手写值为准。步骤可设 `timeoutMs`（1000–120000）、`followRedirects`、`verifyTls`、`retries`（0–5）与 `retryDelayMs`；重试遇到 4xx、`assertion_failed`、`aborted`、`invalid_url`、`private_network_blocked`、`missing_variables`、`request_not_found` 或 TLS 错误会停止，步骤结果记录 `attempts`。`required` 提取失败时，若给了 `defaultValue` 就使用它。

返回（`run`）：

```json
{
  "ok": true,
  "verbosity": "summary",
  "run": { "id": "run_...", "status": "passed", "variables": { "token": "..." }, "steps": [], "ms": 312 },
  "flow": { "id": "f_...", "name": "登录后下单" },
  "project": { "id": "p_...", "name": "..." },
  "revision": 9,
  "summary": "流程「登录后下单」: 2 步 · 通过 · 312ms\n变量: token=...\n1. ✓ POST 登录取 token → 200 120ms"
}
```

- `verbosity` 默认 `summary`：每步不返回 `request`/`response` 正文；`steps` 保留 request 的 method/url/headers 与 response 的 status/statusText/size/truncated/redirects；`full` 返回完整步骤（正文可能很大）。需要正文时显式传 `verbosity: "full"`。
- `run.status`：`passed | failed`；任一步失败即 failed。
- `run.steps[].error.code`：`assertion_failed | extract_failed | request_not_found | aborted` 或发送引擎错误码。
- `save` 时 `steps` 为空返回 400 `steps_required`；`run` 找不到流程返回 404 `flow_not_found`；请求 id/名称不存在返回 404 `request_not_found`。`run`/`save` 缺少明确项目返回 400 `project_required`；步骤引用其他项目的请求返回 400 `request_project_mismatch`，运行旧流程时该步骤会直接失败且不会发出请求。
- agent 运行会额外发布 `run.start` / `run.step` / `run.end` live 事件（仅 runId、步骤元数据、状态与耗时；无正文）；`run.end` 带 `persisted`，表示这次运行是否已写入运行历史。
- 流程步骤可传 `timeoutMs`、`followRedirects`、`verifyTls`、`retries`、`retryDelayMs`，但**不接受** `allowPrivateNetwork`：agent 不能从流程放宽宿主网络策略。

## http_visual_context

读取项目记忆摘要，agent 开始任务前应先调用：资产计数、tag、环境、最近变更、最近失败、待验证资产、推荐动作，以及可选的关键词/tag 匹配资产。0.10.0 起返回 `activeEnvironment`（当前环境 id/名称与变量名，secret 变量只给名字），`text` 里也有一行「当前环境」，agent 不必再猜变量前缀。返回 `text` ≤2KB。面板的「记忆建议」会基于同一批资产提出 key/tags 候选，逐条人工确认后通过业务路由写回；agent 工具不会自动应用建议。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| project | string | 项目 id、名称或工作区路径；省略时按会话工作区。首次访问的工作区会自动登记为项目 |
| query | string | 可选：只补充匹配的接口/用例/套件 |
| tags | string[] | 可选：只补充带这些 tag 的资产 |

返回：

```json
{
  "ok": true,
  "counts": { "requests": 4, "cases": 2, "suites": 1, "stale": 3 },
  "recentFailures": [{ "id": "run_...", "status": "failed" }],
  "recommended": [],
  "text": "项目 demo …\n接口 4 · 用例 2 · 套件 1 …",
  "summary": "…"
}
```

找不到项目：404 `project_not_found`。省略 `project` 时按会话工作区找；传工作区路径（绝对路径、`~`、`./`、`../`）时首次访问会自动登记。

## http_visual_history

只读取历史证据，不发送网络请求、不写 store、不产生 live 事件。适合在会话之间找回一条失败证据，再决定复跑或保存为请求。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| action | string | `get`（单条）、`list`（默认）、`session`（按会话） |
| id | string | `action=get` 的 historyId（`h_...`） |
| project | string | 项目 id、名称或工作区路径；`list` 可用 `all` 查看全部项目 |
| sessionId | string | `action=session` 的会话 id；省略时用当前会话 |
| q | string | 按 id、callId、requestId、名称、URL、方法、状态或判定过滤 |
| source / verdict | string | 按来源（`panel`、`agent`、`flow`）或判定（`passed`、`failed`）过滤 |
| status | integer | 按 HTTP 状态过滤 |
| before / beforeId / offset / limit | string/number | 分页：`createdAt` 早于 `before`（同毫秒用 `beforeId` 稳定续页），跳过 `offset`，默认 20 条、上限 100 |
| maxBodyChars | integer | `get` 时请求/响应正文上限，默认 20000 |
| fields | array | `get` 时只返回指定顶层字段，最多 50 个 |

返回 `entry`（get）或 `entries` + `total` + `next`（list/session），`next` 给出下一页 `before` 与 `offset`。`get` 的条目含请求模板、响应样本（`status`、`headers`、`bodyText`/`bodyBase64`、`contentType`、`size`、`ms`、`bodySha256`、`bodyBytes`、`bodyTruncated`）、断言、`environment`、`variables`、`secretKeys`、`masked`、`tool`、`runId`、`parentHistoryId`、`requestFingerprint` 与 `timings`；正文超过 `maxBodyChars` 时截断并标记 `truncated`。`list`/`session` 只返回元数据，不含正文。

错误：缺 id 返回 400 `history_id_required`；不存在返回 404 `history_not_found`；未传 `project` 且当前工作区无法解析时返回 400 `project_required`，工作区没有登记项目时返回 404 `project_not_found`（不会静默跨项目；查看全部请显式 `project=all`）。显式传 `project` 时只返回该项目的条目，其他项目的历史 id 返回 404 `history_project_mismatch`；`http_visual_send historyId` 同样要求项目归属，缺项目 400 `project_required`、跨项目 404 `history_project_mismatch`。

## http_visual_assets

管理可复用资产：已保存请求、用例、套件。用例和套件不再需要先进界面创建，agent 可用 `save`/`update`/`delete` 维护回归资产。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| kind | string | `request`（默认）、`case`、`suite` |
| action | string | `list`（默认）、`get`、`save`、`update`、`delete`、`promote` |
| id | string | 资产 id（`r_`/`c_`/`s_...`）；get/update/delete 需要 |
| historyId | string | `action=promote` 的历史 id；`kind=request action=save` 也可用它直接从证据创建请求 |
| name | string | promote 时新请求名；save/update 也可覆盖 name |
| project | string | 项目 id、名称或工作区路径；省略时按会话工作区解析 |
| q / limit | string/number | list 过滤与条数，默认 50、上限 200 |
| input | object | save/update 的资产内容；case 必须含 `requestId`，suite 含 `name` 与 `steps` |
| confirm | boolean | delete 必须显式 true |

`action=list` 返回 `requests`/`cases`/`suites` 与 `total`；`get` 返回 `request`/`case`/`suite`；`save`/`update` 返回更新后的资产。`promote` 调与界面相同的提升逻辑：把历史转成已保存请求并把该历史链到新请求，返回 `request` 与 `historyId`；历史没有请求模板返回 409 `promote_snapshot_unavailable`，模板仍含打码值返回 409 `promote_masked_snapshot`。

`save` 用例必须引用当前项目里真实存在的 `requestId`，否则 400 `request_id_required`；跨项目返回 400 `request_project_mismatch`。删除用例会清空并禁用引用它的套件步骤，返回 `affectedSuites`（含 `disabled: true`），避免套件在失去断言后静默通过；删除必须 `confirm=true`，否则 400 `confirm_required`。`get`/`update`/`delete` 与 `promote` 都校验资产或历史所属项目，跨项目返回 404 `asset_project_mismatch`；目标不存在返回 404 `request_not_found`/`case_not_found`/`suite_not_found`。0.14.3 起 `get`/`update`/`delete`/`promote` 与 `kind=request action=save historyId` 必须解析到明确项目：`project=all`、空 project 且工作区无法登记时返回 400 `project_required`，不会跨项目读写。0.14.4 起 `http_visual_history get` 与 `http_visual_send historyId` 也强制项目归属，跨项目返回 404 `history_project_mismatch`。

## http_visual_test

运行或查看用例/套件测试。0.14.0 起参数只暴露 `run`/`list`/`report`；历史读取改用 `http_visual_history`，历史复跑用 `http_visual_send historyId`，用例/套件增删改与提升改用 `http_visual_assets`。旧 action 在 0.14.4 起不再执行：返回 400 `deprecated_action`，错误信息指向 `http_visual_history`、`http_visual_assets` 或 `http_visual_send historyId`；新脚本不应再依赖这些名字。默认 `verbosity=summary`，只返回计数和首个失败步骤，不携带完整响应体。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| action | string | `run`（默认）\| `list` \| `report` |
| project | string | 项目 id、名称或工作区路径；缺省按会话工作区。`run`/`report` 必须解析到一个项目；`list` 可用 `all` |
| suite / case | string | id、key 或名称；`action=run` 二选一 |
| select | string | 套件步骤选择：`all`（默认）\| `failed` \| `tag` \| `case` |
| tag | string | `select=tag` 时按用例 tag 过滤 |
| caseId | string | `select=case` 时套件内要运行的用例 id（必填） |
| environment / stopOnFailure | string/boolean | 本次运行覆盖 |
| verbosity | string | `summary`（默认）\| `failures` \| `full`；full 的响应体每步最多 512B |
| runId | string | `action=report` 的运行 id |
| limit | number | `action=list` 条数，默认 10 |

返回（run）：

```json
{
  "ok": false,
  "runId": "run_...",
  "status": "failed",
  "counts": { "total": 2, "passed": 1, "failed": 1, "skipped": 0, "notRun": 0, "cancelled": 0 },
  "failedStep": { "index": 1, "name": "失败用例", "status": 200, "error": { "code": "assertion_failed" } },
  "ms": 19,
  "run": { "id": "run_...", "targetKind": "suite", "suiteName": "回归套件", "counts": {}, "failedStep": {} },
  "summary": "运行 run_...: failed · 19ms · 1/2 通过 · 1 失败\n首个失败: #2 …"
}
```

- `action=report` 返回 JSON 报告 schemaVersion 1，含运行、项目、步骤（带 `rowId` / `rowName`）、断言、提取与变量，以及 `baseline` / `comparison` / `flake` 对比信息。
- 旧 action（`replay`/`promote`/`history`/`cases`/`suites`/`save_*`/`update_*`/`delete_*`）从 0.14.4 起不再执行，统一返回 400 `deprecated_action`，不会读写或复跑任何资产。请改用 `http_visual_send historyId`、`http_visual_history` 与 `http_visual_assets`；旧参数将在 0.15.0 从 schema 移除。
- 目标不存在：404 `case_not_found` / `suite_not_found`，消息会提示改用 `http_visual_assets kind=case action=save` 创建；未给目标：400 `target_required`。
- `select=case` 缺 `caseId` 返回 400 `case_id_required`；`select=tag` 缺 `tag` 返回 400 `tag_required`。`select=failed` 在套件从未运行过时返回 400 `no_failed_history`，上次运行没有失败步骤时返回 400 `no_failed_steps`。
- 用例与套件引用：`http_visual_assets` 保存的 suite 步骤必须恰好引用 `requestId` 或 `caseId` 之一，否则 400 `step_target_required` / `step_target_conflict`；删除仍被用例、套件或流程引用（含套件间接引用）的请求返回 409 `request_in_use`。

0.14.5 起 `http_visual_flow` 的 `run`/`save` 必须解析到一个项目，跨项目 requestId 返回 400 `request_project_mismatch`；`http_visual_test` 的 `list` 可用 `project=all`，`run`/`report` 必须有明确项目，报告校验运行归属（404 `run_project_mismatch`），项目名写错返回 404 而不是静默全局。旧 action 的执行分支已删除，调用统一 400 `deprecated_action`；URL 脱敏只命中真实凭据段，普通资源路径保持可读，路径打码的历史 `masked=true` 并拒绝复跑。

0.14.6 起 `http_visual_send` 带 `requestId` 时按项目校验归属（跨项目 404 `request_project_mismatch`）；更新/发送提交服务端生成的掩码 URL 会先精确还原，无法还原返回 409 `masked_url_unresolved`。`http_visual_test` 同时给 `case` 与 `suite` 返回 400 `invalid_arguments`，资产从全量 store 按项目查找，不受列表 200 条上限影响；成功/失败/`dryRun` 的最终 URL、失败 URL 与重定向 from/to 都在返回前打码。

0.14.7 起 `http_visual_send` 带 `requestId` 或 `dryRun` 时必须解析到一个项目：跨项目 404 `request_project_mismatch`，无项目 400 `project_required`。最终请求 URL、失败 `failure.url`、未跟随的 `Location`、重定向 `from`/`to` 与 `dryRun` URL 都在返回前打码，响应头按项目 `sensitiveHeaders` 处理；历史投影同时打码 params/variables 与 redirects。更新/发送提交服务端生成的掩码参数且无法精确还原时返回 409 `masked_value_unresolved`（URL 仍为 `masked_url_unresolved`）。请求/用例/套件的 `rev` 持久化，`deleteCase` 会 bump 套件 `rev`；`http_visual_test` 同时给 `case` 与 `suite` 返回 400 `invalid_arguments`，资产从全量 store 查找。

0.14.8 起 `send` 的三条请求体预览（`dryRun`、成功、网络失败）都会把本次解析出的 secret 变量替换为 `***`；幂等复用命中时返回投影后的 request 与打码的 `failure.url`，历史落盘顶层 URL 改用已脱敏的 `historyRequest.url`。`publicRequest`/`publicRun`/`publicCase`/`publicSuite` 与流程步骤的断言 expected/actual 统一按项目敏感名打码；`accessToken`/`clientSecret`/`session_token`/`X-Amz-Signature`/`X-Amz-Credential` 等按后缀判定为敏感 query，`bot<id>:{{token}}` 保留占位符。`http_visual_assets` 保存/更新 request 前会规范化对象形式的 headers/params/variables、body wrapper 与 assertions，不再静默丢弃。

0.14.9 起 `send` 的 `result.assertions`、`failure.assertionFailures`、`details.failedAssertions` 与 `error.details.failedAssertions` 都按项目敏感名打码 expected/actual，内部 `historyRequest` 不进入返回；urlencoded 预览同时覆盖原始值与 `encodeURIComponent`/`URLSearchParams` 编码；`/state`、case/suite 列表与 flow list/run/save 投影都带项目敏感头。`pageToken`/`nextPageToken`/`continuationToken`/`syncToken` 作为分页游标保留，显式 `sensitiveHeaders` 仍优先。掩码断言在 request/case/suite/flow 更新时按索引还原原值，无法匹配返回 409 `masked_value_unresolved`。

0.14.10 起掩码断言回写同时匹配数组位置与 `type`/`op`/`path`/`header`，重复目标的多条断言各自还原，不再交叉覆盖；短 secret（如 `a/b`）的 `a%2Fb` 编码变体在三条请求体预览中一并打码；`paginationToken` 与既有分页游标一样保留，显式 `sensitiveHeaders` 仍优先。

0.14.11 起 request/case/suite/flow 的掩码断言回写在数组长度变化时不再按旧位置匹配：删除同目标两条断言中的一条会保留 `***` 并返回 409 `masked_value_unresolved`，不会把剩余断言恢复成被删条目的值；长度不变时仍按位置与 `type`/`op`/`path`/`header` 还原。发布包补齐 `/events` 在写 SSE 头前加载 store 的修复，git HEAD 与 tarball 的 `routes.js` 一致。

0.14.12 起 request/case/suite/flow 的掩码断言回写不再只比较数组长度：只有整段 `type`/`op`/`path`/`header` 目标序列逐项一致时才按位置还原。等长的“删除一条 + 新增一条”会因目标序列变化而改走唯一 target 匹配；重复 target 保留 `***` 并返回 409 `masked_value_unresolved`。纯删除、重排与仅追加同目标断言也无法唯一匹配，需要重新填写该值。

0.14.13 起每个断言带稳定 `id`；0.14.14 起 `id` 改为随机生成（`a_` + 16 位 hex），不再由 `expected` 派生，因此公开投影不能用于离线校验低熵 secret。掩码回写按 `id` 还原时同时要求 `type`/`op`/`path`/`header` 未变化；改 target 后仍为 `***` 返回 409 `masked_value_unresolved`，不会写入非敏感断言。任何带 `id` 的未还原 `***`（包括 create 路径的 status 断言）都 fail closed；工作区导出保留 `id`。0.14.15 起旧库缺失的 `id` 在首次加载时补随机 `id` 并写回存储；后续 reload、保存、重启与 CLI 导出使用同一组 `id`，不再依赖位置回退。

0.14.16 起旧库断言 `id` 的首次写回在跨进程 store 锁内完成：`loadStore()` 先获取锁，再在锁内重新读取并确认仍缺 `id` 才写回，避免并发 PATCH 或另一个 CLI 导出被整份覆盖、revision 回退；同一进程已持有锁时直接写回。写回失败返回 503 `assertion_id_persist_failed`，不再返回只存在于内存的随机 `id`；锁等待超时沿用 409 `store_busy`。

0.14.17 起 v1 legacy store 迁移也走同一把跨进程锁：锁内重新检查正式 store、迁移并备份，失败返回 503 `legacy_migration_failed`（details 含 `path`/`reason`），不再吞错返回空库；stale lock 文件无法删除时不会无限 `continue`，而是继续等待到 deadline 后返回 409 `store_busy`。两个并发 CLI 导出只迁移一次，输出字节一致。

0.14.18 起 stale lock 的探测改用 `lstatSync`，悬空 symlink/junction 不再让 `statSync` 抛错后 `continue` 自旋：异步与同步两条路径都按 `age=Infinity` 走 stale unlink 或 deadline，最终 fail closed 为 409 `store_busy`；`openSync` 的 `EISDIR` 视同 `EEXIST`。锁路径保持原样供排查，删除后恢复。

0.14.19 起 `lstatSync` 失败视为锁年龄未知：只有 `Number.isFinite(age) && age > LOCK_STALE_MS` 才允许 unlink，未知年龄不会删除可能仍被持有的锁，而是等待 deadline 返回 409 `store_busy`；`setLockLstatForTests` 提供测试注入。

0.14.20 起 stale takeover 不再按路径 unlink：先确认 owner pid 不存活（或无 pid）且年龄超阈值，再把锁 `renameSync` 到隔离路径，复核 inode/dev/token 后才删除；若期间被替换，恢复新锁并继续等待。`releaseStoreLock` 同样 rename+token 复核；`touchStoreLock` 用已打开的 fd 复核 token。`setLockBeforeTakeoverForTests`/`setLockBeforeReleaseForTests` 仅用于测试注入。

0.14.21 起 release 在 ownership 检查后发现锁已被 takeover 移走时，会按 token 清理主路径与 `.stale.*`/`.release.*` 隔离副本，避免已结束 writer 的副本被恢复成永久活锁；`writeAtomic`/`writeAtomicSync` 在最终 rename 前调用 `assertActiveLockOwned()`，锁被接管时返回 409 `store_busy` 而不是继续写；`withStoreLockSync` 让同步迁移写回也设置 `activeLock`；`touchStoreLock` 打开 fd 后再次解析并比较 token。`setLockReadForTests` 与 take/release 钩子仅用于测试。

0.14.22 起 release 的清理扫描改为最多 4 轮，主路径与 `.stale.*`/`.release.*` 隔离副本都按本进程 token 删除；restore 在清理首轮之后把副本 link 回主路径也会在下一轮被清掉。`writeAtomicSync`/`writeAtomic` 的最终 rename 与 `assertActiveLockOwned()` 在同一同步 turn，rename 后再次确认，失败会清理 `.tmp-*`；`restoreQuarantine` 只用 `linkSync`，不再用 existsSync+rename 覆盖新锁；`takeOverStaleLock` 在 rename 前复核 snapshot；`touchStoreLock` 从偏移 0 写 payload 并 ftruncate；`saveStore`/`saveStoreSync` 在无 `activeLock` 时自行取锁；`persistAssertionIds` 保留 `StoreError` 的 409/503。

0.14.23 起 release 在锁被 takeover 移走、release rename 失败或误移他人锁时写入 `<lock>.released.<token>` 标记；`restoreQuarantine` 在 `linkSync` 前后都检查 token 与标记，token 为空或已 released 的隔离副本直接删除，延迟 restore 不会把已结束 writer 的 token 放回主路径造成永久 `store_busy`。`saveStore` 在 `activeLock` 非空但已不归本进程时立即返回 409，不再重新取锁写回旧 draft；`withStoreLockSync` 同样 fail closed。`writeAtomic`/`writeAtomicSync` 撤销 rename 后的第二次归属检查，已提交的文件不再被误报为失败；提交前的归属检查与 rename 仍在同一同步 turn，rename 失败清理 `.tmp-*`。`setLockBeforeWriteRenameForTests` 仅用于测试注入。

0.14.24 起锁归属检查与最终 `renameSync` 在同一把 `store.json.lock.commit` 提交保护锁内完成：`writeAtomic`/`writeAtomicSync` 先取 guard，再确认 `activeLock` 仍属于本进程并 rename，finally 释放；旧 writer 被 stale takeover 接管后不能再用旧 draft 覆盖新 revision。guard 是普通锁文件（JSON 含 `pid`/`token`/`kind:"commit"`），自身 stale 时可按锁记录回收，等待 2 秒仍被占用返回 409 `store_busy`（消息「store 提交保护锁正被占用，请稍后重试」）。`releaseStoreLock` 的 rename、隔离、标记与清理也在同一 guard 内；`restoreQuarantine` 在 link 后记录 inode/dev 并再次 `lstat`，只有仍是自己 link 的副本才删除，避免误删另一进程新建的活锁。`setLockAfterRestoreLinkForTests` 仅用于测试注入。

0.14.25 起工具输出在注册边界统一经过 `output-contract`：生产模式删除值为 undefined 的对象键、把数组洞/NaN/Infinity 修成 null；`DSH_HTTP_VISUAL_STRICT_OUTPUT=1` 时改为抛出 `invalid_tool_output` 并带 JSON path。`http_visual_send` 的 `request.assertions` 与 `failure.assertionFailures` 只在存在时出现，默认/`select=body`/`select=headers`/`dryRun` 不再返回显式 undefined；send 的 `callId`/`historyId` 与 history 的 `projectId`/`next` 在 dryRun、project=all、无下一页时为 null，schema 已允许 null。新增 `test/contract.test.mjs` 直接按 DSH 的无损 JSON 规则校验 8 个工具。

0.14.26 起工具 schema 限制在 DSH 宿主支持的子集内：可空字段使用 type 与 null 的精确匹配 oneOf，不再使用 type 数组；注册时由 `assertSupportedOutputSchema` 校验 properties/required/items/additionalProperties/enum/oneOf 形状。`sanitizeOutput` 在两个模式都拒绝顶层 undefined，`__proto__` 通过 `Object.defineProperty` 保留为普通自有键；生产模式的 undefined/数组洞/NaN/Infinity 修复按 path+kind 去重后打印一条 `console.warn`。

0.14.28 起本地输出契约镜像与 `@deepseek-ai/dsh-tools` 0.2.2-rc.5 逐字一致：`required` 必须是字符串数组（允许空数组）且每个名字都在 `properties` 中，`enum` 必须非空且每项匹配标量类型，`const` 必须是标量且同时声明 `enum` 时必须属于该 `enum`，`description`/`title`/`default`/`examples` 注解也做类型与无损校验；循环 schema、错位的 `properties`/`items`、非法 `additionalProperties` 与未知关键字都按宿主文案拒绝。注册期真正执行 `assertSupportedOutputSchema`，不再只是文档约定。夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表性输出，`npm run test:fixture` 无需 DSH 即可逐字复验并进入双平台 CI；`scripts/host-contract.mjs` 的临时目录改为按需创建并在 `finally` 清理。`publicRunRequest` 与 `publicRun` 的步骤断言同时抑制 `null`。
0.14.29 起七个公开投影（request/history/flow/runRequest/run/case/suite）在断言缺失时删除 `assertions`，恢复为 schema 允许的 object 或直接省略，不再出现 `assertions:null`；`assertionFailures` 的清理在 0.14.30 补上。本地输出契约镜像补齐宿主边界：跨 realm 的普通对象按 object 校验，稀疏数组跳过空洞后报宿主同款 dense 文案，抛错 getter 归为 `must be a lossless JSON value`。提交的 `scripts/e2e.mjs` 不再写死作者路径：`DSH_BIN` 或参数覆盖（`DSH_TOOLS_ENTRY` 从 0.14.30 起支持），默认在仓库内建工作目录，`--keep` 保留现场，host 计数读 `health.store`，递归扫描 raw store 并检查 flow save/step（48 项）。`test/` 与 `build.mjs` 随包发布，安装包内可运行 `npm test`；夹具脚本改用 repo-local 临时目录，不要求可写 OS temp。

0.14.30 起 `assertionFailures` 也纳入公开投影清理：`publicHistory`、`publicHistoryError`（含 `details`）、`publicRun`、`publicFlow`、`publicSuite` 与 `publicCase` 在失败断言缺失时删除字段，不再输出 null。本地镜像把非枚举键与 symbol 键视为有损：`isJsonValue` 拒绝它们，`sanitizeOutput` 在修复模式删除并告警、严格模式抛 `invalid_tool_output`；抛错 getter 统一包装为 `OutputContractError`，`validateOutput` 的兜底文案按 object/array/普通值分别对齐宿主的 `must be a lossless JSON object` / `dense lossless JSON array` / `lossless JSON value`。宿主夹具扩到 8 accepted / 19 rejected / 18 values；`scripts/e2e.mjs` 默认使用工作目录内的隔离 DSH profile，不再读写真实 `~/.dsh`，并新增 host 计数 0→1、plain-object 与 finalStoreBytes 检查（55 项）。

0.14.31 起数组分支与对象分支使用同一套 lossless 判断：数组原型不是原生 `Array.prototype`、存在非索引自有键（含非枚举键与 symbol 键）或索引 getter 抛错时，严格模式抛 `invalid_tool_output`、修复模式删除额外键并告警，null 原型数组与非法 getter 归为无损校验错误；`validateOutput` 对稀疏/额外键报宿主同款 `must be a dense lossless JSON array`，对 null 原型或 getter 报 `must be a lossless JSON value`。宿主夹具新增 5 类数组边界，总计 8 accepted / 19 rejected / 23 values，契约 28 个。`scripts/e2e.mjs` 只使用工作目录内的 `DSH_HOME`，由 `scripts/e2e-safety.mjs` 拒绝未标记非空目录、根目录、home 与仓库，host store 文件字节数与 tool store 全部计数都进入检查；`--evidence` 让提交的 manifest 成为 runner 原样输出（64 项，相对路径，含 `allTrue`）。

0.14.32 起数组输出契约的原生原型判断改为 realm 无关：`sanitizeOutput` 严格模式接受 `vm.runInNewContext` 等跨 realm 的普通数组，仍拒绝 null/外来原型；Proxy 抛错 length getter 与对象 `ownKeys` trap 在修复模式也抛 `OutputContractError`（`invalid_tool_output`，path `$`），不再泄漏原始 Error；数组 items 与宿主一样通过 `value.flatMap` 展开，`getPrototypeOf` trap 落到 dense 文案，`flatMap` getter 抛错落到通用文案。`validateOutput` 的异常兜底统一为 `must be a lossless JSON value`，对象/数组专用文案只用于最终密度检查；`isJsonValue` 对 getter/Proxy 失败返回 false，与宿主 `safelyIsJsonValue` 一致。宿主夹具新增跨 realm 数组、抛错 length getter、抛错 getPrototypeOf trap 与抛错 flatMap getter，帧 node 不是普通 schema 记录时不再单独兜底，而是按宿主规则上抛到数组帧：原始值/数组 node 报 dense 文案，非法 type node 报通用 lossless 文案。总计 8 accepted / 19 rejected / 30 values，契约 28 个；新增自定义 flatMap 函数、原始值帧 node 与非法 type 帧 node 用例。

0.14.27 起本地 schema 镜像与真实 DSH 宿主对齐：拒绝 type 与 oneOf 并存、单分支 oneOf、缺 type/oneOf 的约束节点，以及 properties/items 放错类型；`const` 按 JSON 深比较校验。`test/fixtures/dsh-schema-contract.json` 记录 `@deepseek-ai/dsh-tools` 0.2.2-rc.5 的 8 个可接受 schema、7 个应拒绝写法与 8 个代表性输出（0.14.28 已扩到 19 个应拒绝写法与 15 个代表性输出）；`scripts/host-contract.mjs --write` 重新生成夹具，`--check` 在真实宿主上复验，`npm run test:host` 可直接执行。`publicSendResult` 不再输出 `null` 的断言字段，schema 声明 object 时运行值不会是 null。

## CLI：dsh-http-visual-run-suite

headless 运行套件，读取同一个 store（可用 `DSH_HTTP_VISUAL_DIR` / `DSH_HOME` 指向其他数据目录）：

```bash
dsh-http-visual-run-suite --suite regression --project demo --format junit --out report.xml
dsh-http-visual-run-suite --suite regression --format html --out report.html
dsh-http-visual-run-suite --suite su_... --select failed --verbose
```

- `--suite` 接受 id、key 或名称；项目内只有一个套件时可省略。
- `--select all|failed|tag|case`，`--tag` 配 tag，`--case` 配 case id/key/name。
- `--format json|junit|html`（默认 json）；`--out` 写文件，否则 stdout。`html` 是内联 CSS、无脚本/外链的单文件报告，含摘要、基线/对比、flake、逐步结果、失败断言与错误；JSON 供脚本，JUnit 供 CI，HTML 供归档。
- 退出码：0 通过，1 失败/取消/中断，2 用法或运行错误。

## CLI：dsh-http-visual-export-workspace

导出确定性、git 友好的工作区快照（secret 不落包）：

```bash
dsh-http-visual-export-workspace --project demo --out workspace.json
dsh-http-visual-export-workspace --out - --verbose   # 项目内只有一个项目时可省略 --project
```

按 id 排序、丢弃时间戳与运行状态、敏感头/query/auth 打码（保留 `{{var}}`）、secret 变量值置空，并附带 sha256 `digest`；同一 store 重复导出字节一致。`--help` 列出参数，错误以 JSON 输出并退出 2。

## 示例

```json
{
  "name": "http_visual_send",
  "arguments": {
    "method": "POST",
    "url": "{{baseUrl}}/users",
    "headers": [{ "key": "content-type", "value": "application/json" }],
    "body": { "type": "json", "raw": "{\"name\":\"demo\"}" },
    "variables": { "baseUrl": "https://api.example.com" },
    "assertions": [
      { "type": "status", "op": "eq", "expected": "201" },
      { "type": "json", "op": "exists", "path": "$.id" }
    ]
  }
}
```
