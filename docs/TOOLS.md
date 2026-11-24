# Agent 工具契约

七个工具都在插件 `apply()` 时注册；每个工具声明 `parameters`（JSON Schema）与 `output.schema`，`render` 返回一段文本摘要供模型直接阅读。

agent 调用 `http_visual_send`、`http_visual_flow`（run）或 `http_visual_test`（run）时，宿主还会发布只含元数据的 live 事件；DSH 客户端据此自动展开原生右侧栏的「实时接口」页签，并按当前会话过滤。事件不保存正文、请求头或密钥，URL 在进入 feed 前脱敏；这是展示层，不改变工具返回或运行引擎。

## http_visual_send

发送一个请求，自动落历史。二选一：

- `requestId`：发送已保存请求（可同时给字段覆盖，未给的字段沿用原请求）；
- 内联 `method` + `url`：不保存也能发。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| requestId | string | 已保存请求 id |
| project / cwd | string | 内联请求的归属项目；缺省按会话工作区解析 |
| method | string | GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS |
| url | string | 可含 `{{var}}` |
| params / headers | array | `[{key,value,enabled}]` |
| body | object | `{type,raw,urlencoded,formdata,binaryBase64}` 或字符串（按 JSON/文本推断） |
| bodyType | string | `json|text|xml|urlencoded|formdata|binary` |
| form | array | `[{key,value}]`，等价 urlencoded |
| auth | object | `{type,token,username,password,key,value,in}` |
| variables | array/object | 调用级变量覆盖，优先级最高 |
| assertions | array | `[{type,op,path,header,expected}]` |
| timeoutMs | number | 默认 30000，上限 120000 |
| followRedirects | boolean | 默认 true，最多 5 跳 |
| verifyTls | boolean | 默认 true |
| allowPrivateNetwork | boolean | 默认 true；false 时内网地址直接拒绝 |
| save / saveName | boolean/string | 为 true 时把本次请求保存为项目请求 |

返回：

```json
{
  "ok": true,
  "code": null,
  "request": { "method": "GET", "url": "https://…", "headers": [], "bodyPreview": "", "bodyBytes": 0 },
  "response": { "status": 200, "statusText": "OK", "headers": [], "bodyText": "…", "size": 12, "ms": 42, "truncated": false, "redirects": [] },
  "assertions": { "passed": 1, "total": 1, "results": [] },
  "historyId": "h_...",
  "project": { "id": "p_...", "name": "…" },
  "revision": 7,
  "warnings": [],
  "summary": "GET https://…\nHTTP 200 OK · 42ms · 12B"
}
```

失败时 `ok=false`，`code` 为下表之一；若请求已到达服务器，`response` 仍会返回。

| code | 含义 |
| --- | --- |
| invalid_url | URL 非法或缺少协议 |
| missing_variables | 变量未定义，`details.missing` 列出全部键，**不发网络** |
| dns / connect / tls | 网络阶段失败 |
| timeout | 超过 timeoutMs |
| aborted | 调用方取消 |
| too_large | 响应超过 8MB |
| private_network_blocked | 内网地址且 allowPrivateNetwork=false |
| http_error | 收到 4xx/5xx（响应仍完整返回） |

## http_visual_save

保存/更新请求。`mode` 默认 `upsert`：先按 `key`、再按 `name` 复用；`create` 要求 `name` + `url`，重名或重 key 返回 409（`duplicate_name` / `duplicate_key`），`details.id` 给出已有请求；`update` 需要 `key` 或 `name`，不存在返回 404 `request_not_found`。

记忆字段：`key`（≤64，项目内唯一稳定标识）、`tags`（≤8，小写）、`status`（`active | draft | deprecated`）、`notes`（≤10 条，`{ kind: "gotcha"|"convention"|"fixture"|"deprecation", text }`，正文 ≤280 字符）、`purpose`、`expectation`、`description`、`visibility`。secret 变量与敏感头仍打码。

## http_visual_list

列项目内请求。`query` 模糊匹配名称/URL/method/purpose/expectation/tag；`tag`、`status`、`stale`（从未验证或超过 30 天）过滤；`detail` 默认 `brief`（id / name / method / url / key / tags / stats），`full` 返回完整请求。默认 50 条、上限 200。没有 `project` 时先按会话工作区找项目，找不到则列出全部项目。secret 已打码。`stats` 包含 `runs / passed / failed / lastStatus / lastMs / p95Ms / lastError / lastRunAt`。

## http_visual_flow

列出、保存或运行流程。流程属于项目，步骤引用已保存请求；运行按顺序执行并持久化运行记录。0.3.0 起新资产优先用用例/套件（`http_visual_test`），`http_visual_flow` 保留为流程兼容入口。运行结果含 `runId`，可再用 `http_visual_test action=report` 取报告。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| action | string | `run`（默认）\| `save` \| `list` |
| flow | string | 流程 id 或名称；`run` 时必填 |
| project | string | 项目 id 或工作区路径；`save`/列表作用域 |
| name | string | `save` 时的流程名，项目内唯一 |
| description | string | 流程说明 |
| steps | array | `[{ requestId, name?, enabled?, delayMs?, variables?, assertions?, extract? }]` |
| variables | object | 本次运行变量覆盖，优先级最高 |
| environment | string | 环境 id；缺省用项目当前激活环境 |
| stopOnFailure | boolean | 失败后停止，缺省沿用流程设置 |

`steps[].extract`：`[{ variable, from: "json"|"header"|"status"|"body", path?, header?, regex?, required?, defaultValue? }]`。

返回（`run`）：

```json
{
  "ok": true,
  "run": { "id": "run_...", "status": "passed", "variables": { "token": "..." }, "steps": [], "ms": 312 },
  "flow": { "id": "f_...", "name": "登录后下单" },
  "project": { "id": "p_...", "name": "..." },
  "revision": 9,
  "summary": "流程「登录后下单」: 2 步 · 通过 · 312ms\n变量: token=...\n1. ✓ POST 登录取 token → 200 120ms"
}
```

- `run.status`：`passed | failed`；任一步失败即 failed。
- `run.steps[].error.code`：`assertion_failed | extract_failed | request_not_found | aborted` 或发送引擎错误码。
- `save` 时 `steps` 为空返回 400 `steps_required`；`run` 找不到流程返回 404 `flow_not_found`。

## http_visual_graph

只读查看项目业务图，不执行、不修改。执行顺序始终来自流程步骤；人工标注边不参与执行。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| project | string | 项目 id、名称或工作区路径；缺省按会话工作区解析 |
| flow | string | 流程 id 或名称；缺省用项目内第一个流程 |

返回：

```json
{
  "ok": true,
  "project": { "id": "p_...", "name": "demo", "kind": "workspace", "status": "active" },
  "flow": { "id": "f_...", "name": "登录态串联", "stepCount": 2 },
  "stepCount": 2,
  "orphanCount": 1,
  "annotationCount": 1,
  "muteCount": 0,
  "nodes": [
    { "id": "r_a", "stepIndex": 1, "name": "登录取 token", "method": "POST", "url": "…", "extract": [{ "variable": "token", "from": "json", "path": "$.token" }], "usedVariables": [] },
    { "id": "r_b", "stepIndex": 2, "name": "下单", "method": "POST", "url": "…", "extract": [], "usedVariables": ["token"] }
  ],
  "variableEdges": [{ "from": "r_a", "to": "r_b", "fromStep": 1, "toStep": 2, "label": "token" }],
  "summary": "项目 demo (p_...) · 流程「登录态串联」 2 步…"
}
```

- 找不到项目：404 `project_not_found`；既没有 `project` 又无法从会话工作区解析：400 `project_required`。
- 指定了 `flow` 但不存在：404 `flow_not_found`。
- 没有流程时仍返回全部请求，均标为 `orphan: true`。

## http_visual_context

读取项目记忆摘要，agent 开始任务前应先调用：资产计数、tag、环境、最近变更、最近失败、待验证资产、推荐动作，以及可选的关键词/tag 匹配资产。返回 `text` ≤2KB。面板的「记忆建议」会基于同一批资产提出 key/tags 候选，逐条人工确认后通过业务路由写回；agent 工具不会自动应用建议。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| project | string | 项目 id、名称或工作区路径；省略时按会话工作区 |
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

找不到项目：400 `project_required` / 404 `project_not_found`。

## http_visual_test

运行或查看用例/套件测试。默认 `verbosity=summary`，只返回计数和首个失败步骤，不携带完整响应体。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| action | string | `run`（默认）\| `list` \| `report` |
| project | string | 项目 id、名称或工作区路径 |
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
- 目标不存在：404 `case_not_found` / `suite_not_found`；未给目标：400 `target_required`。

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
