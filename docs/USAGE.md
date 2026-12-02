# 使用指南

面向使用者的完整操作手册：从安装到第一个请求、流程、用例与套件，再到 CLI、右侧栏证据与故障排查。
只想先跑通一个请求，看 [README](../README.md#第一个请求)；要查工具参数，看 [工具契约](TOOLS.md)。

---

## 1. 安装

前置：DeepSeek Harness **>= 0.2.2-rc.5**；当前在桌面版 **0.2.2-rc.5**（内置 `@deepseek-ai/dsh` 0.2.2-rc.5）通过全量验证。低于该版本的宿主缺少本插件依赖的插件加载与工具契约，不保证可用。

```bash
# 方式一：DSH 内置市场 dshmarket（条目上架后）
# 在 DSH 内置市场搜索「接口台」或 dsh-http-request-visual，一键安装

# 方式二：GitHub Release 包（无需 clone；从 https://github.com/xinyangGL/dsh-http-request-visual/releases 下载 tgz）
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.32.tgz

# 方式三：从 GitHub 安装（公开仓库：clone 后 link）
git clone https://github.com/xinyangGL/dsh-http-request-visual.git
dsh plugin --profile desktop add link:/absolute/path/to/dsh-http-request-visual

# 方式四：本地 link（开发调试，改代码即时生效）
dsh plugin --profile desktop add link:C:/path/to/dsh-http-request-visual

# 方式五：本地打包
npm pack
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.32.tgz
```

装完重启 DeepSeek Harness，侧边栏出现「接口台」。

**DSH 版本适配**

| 宿主版本 | 状态 |
| --- | --- |
| 0.2.2-rc.5（桌面版） | 全量验证：215 项单测、28 项契约、30 值宿主夹具、64 项 E2E |
| 高于 0.2.2-rc.5 | 未逐版验证；升级后建议先跑 `npm test`，工具契约以宿主实际注册为准 |
| 低于 0.2.2-rc.5 | 不支持（`engines.dsh` 要求 `>=0.2.2-rc.5`） |

**装不上时的检查顺序**

1. 看 `~/.dsh/profiles/desktop/package.json`，`dependencies` 与 `dsh.profile.bundles` 里是否都有 `dsh-http-request-visual`。
2. 确认 Node 能加载宿主半：`node -e "import('dsh-http-request-visual')"（在 profile 目录下）。
3. 重启应用（不是刷新页面），客户端半由 profile 在启动时注入。

---

## 2. 界面总览

| 位置 | 作用 |
| --- | --- |
| 侧边栏「接口台」 | 主工作台：请求、环境、流程、用例、套件、报告 |
| 顶部项目下拉 | 当前项目；首次打开会按会话工作目录自动登记并选中 |
| 顶部记忆条 | 接口/用例/套件计数、最近失败、待验证资产、记忆建议入口 |
| 右侧栏「实时接口」 | agent 调用时的实时证据（实时 / 历史两个页签） |

**项目 = DSH 工作区**：路径归一化后 1:1 对应，可重命名，目录删了也不会丢数据。导入的旧空间标记为「未绑定」，不会自动挂到某个目录。

---

## 3. 环境与变量

变量写在「环境」页，用 `{{name}}` 在 URL、Params、Headers、Body、Auth 里引用。

**覆盖顺序（后者覆盖前者）**

```
全局 < 项目 < 选中环境 < 请求级 variables < 调用级 variables
```

- 递归替换深度上限 6 层，变量值里再套变量也能解析。
- **缺失变量在发网络之前就报错**，并一次列出全部缺失键，不会发半截请求。
- 勾选 secret 的变量在界面、工具输出、历史、报告、导出中始终显示为 `***`。
- 已保存请求的模板保留明文原值（为了能复跑），但所有读取接口（`GET /requests`、`GET /history`、`GET /evidence`）与工具结果都会打码。

---

## 4. 发第一个请求

1. 粘贴 URL，例如 `https://httpbin.org/get`。
2. 按 **Ctrl/Cmd + Enter** 发送（也可以点「发送」）。
3. 右侧出现状态、耗时、大小、重定向链、响应头与正文；JSON 自动格式化，二进制会识别并提示，超大正文按 4MB 截断。
4. 底部历史出现这次调用，点行上的「保存为请求」即可命名落库。

**Body 类型**：none / raw（JSON、Text、XML、HTML、JS）/ urlencoded / form-data / binary（base64）。
**认证**：Bearer、Basic、API Key（header 或 query）、自定义 header。

**网络边界**：只允许 `http://` 与 `https://`。默认策略为 `loopback`——可以访问本机回环，但内网/私有地址会被拒绝；确有需要时由宿主设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` 并在请求里显式打开 `allowPrivateNetwork`。重定向逐跳复检，跨源跳转会剥离认证、Cookie 与 Host，并对解析结果做私有网段复查（防 DNS rebinding）。

---

## 5. 断言

断言挂在请求（保存时）、步骤（流程）或用例上，逐条给出 pass/fail 与 actual。

```json
[
  { "type": "status", "op": "eq", "expected": "200" },
  { "type": "json",   "path": "$.data.id", "op": "exists" },
  { "type": "header", "header": "content-type", "op": "contains", "expected": "application/json" },
  { "type": "body",   "op": "matches", "expected": "ok" },
  { "type": "time",   "op": "lt", "expected": "800" }
]
```

**操作符**：`eq | neq | contains | not_contains | matches | not_matches | gt | gte | lt | lte | exists | type | length | in`

- JSON 路径支持 `$`、数组下标、通配 `*` 与递归 `..`。
- `exec` 以外没有脚本能力：断言是声明式的，不会执行用户代码。
- 未知操作符直接返回 `invalid_arguments`，**不会**静默按 `eq` 处理。
- `time` 断言不接受 `eq`，只允许 `neq/gt/gte/lt/lte`。
- **预期内的 4xx**：非 2xx 响应只有在存在一条通过的 `status` 断言时才算「预期失败」（面板显示 amber「404 · 预期失败」），不会和真失败混在一起。

---

## 6. 流程

流程 = 按顺序执行的已保存请求。

1. 「流程」→ 新建流程 → 添加步骤，每步选一个已保存请求。
2. 每步可覆盖变量、追加断言、设置间隔、超时、TLS 校验、重定向、失败重试次数与启用状态。
3. 在步骤上配「提取变量」：JSON 路径 / 响应头 / 状态码 / 正文正则。
4. 后续步骤用 `{{token}}` 引用提取结果。
5. 点「运行」，右侧时间线逐步展开入参、出参、断言与提取值。

**执行语义**

- 一次运行共享内存 Cookie jar，登录态自动带到后续步骤。
- 开启「失败后停止」时，后续步骤标记为「未执行」而不是被省略。
- `retries` 是固定次数的失败重试，不是分支或循环。
- 每次运行持久化完整时间线（入参/出参/断言/提取/错误），「运行历史」可载入最近 20 次快照回看，**不重新发请求**。

**它不是工作流平台**：不支持条件、分支、并行、循环、join，也不能从界面改执行顺序。

---

## 7. 用例与套件

- **用例** = 一个已保存请求 + 断言/提取/变量 + key/tags/notes。可直接运行；成功运行会写 `lastVerifiedAt`。
- **套件** = 有序的用例或请求步骤 + 失败后停止 + 环境。支持：
  - 运行全部
  - **只跑失败**（重跑上次失败的用例）
  - **按标签**跑（只跑带指定 tag 的用例）
- 用例和套件复用与流程相同的执行引擎和运行记录。

**数据行**：一个用例可带多行变量（如 alice / bob），运行时每行展开成一个独立步骤，报告用 `rowId`/`rowName` 区分。上限 50 行 × 每行 30 个变量。

---

## 8. 报告、基线与 flake

「报告」页列出最近运行，选中后显示：

- 基线对比：新增失败 / 已修复 / 仍失败 / 耗时变化
- 步骤级 flake 标记（最近 10 次运行的稳定性）
- 失败断言、错误码与逐步结果

JSON 报告由 `http_visual_test action=report` 或 CLI 的 `--format json` 取得；HTML 报告是自包含单文件（内联 CSS、无脚本、无外链），可直接归档到 CI。

---

## 9. headless CLI

两个可执行文件随包安装：

```bash
# 跑套件
dsh-http-visual-run-suite --suite <id|key|name> --format junit --out report.xml
dsh-http-visual-run-suite --suite <name> --format html  --out report.html
dsh-http-visual-run-suite --suite <name> --select failed      # 只跑上次失败
dsh-http-visual-run-suite --suite <name> --select tag --tag smoke

# 导出确定性工作区快照（按 id 排序、去时间戳、secret 置空、带 sha256 digest）
dsh-http-visual-export-workspace --project <id|name> --out workspace.json
```

| 项 | 语义 |
| --- | --- |
| `--format` | `json`（默认）/ `junit` / `html` |
| `--select` | `all`（默认）/ `failed` / `tag`（配合 `--tag`）/ `case` |
| 退出码 0 | 全部通过 |
| 退出码 1 | 有失败、被取消或中断 |
| 退出码 2 | 用法错误或运行错误（如无项目时返回 `project_required`） |
| `--help` | 打印用法，exit 0 |

CI 接法见 [CI 集成](CI.md)，示例工作流在 [examples/ci/github-actions.yml](../examples/ci/github-actions.yml)。

---

## 10. 右侧栏实时接口

不需要打开「接口台」页面：agent 调 `http_visual_send` / `http_visual_flow` / `http_visual_test` 时，DSH 原生右侧栏自动展开「实时接口」。

- **实时页签**：直连请求显示方法、名称、路径、状态、耗时、`callId` 与 `historyId`；流程/套件运行显示分组的每一步。标题栏 live pill 区分「连接中 / 实时连接 / 重连 / 轮询 / 离线」，有活动时下方出现「当前」条与逐秒耗时。
- **历史页签**：按 `callId`、`requestId`、会话或关键词（服务端执行）筛选；点行打开详情抽屉，看请求/响应头与正文、断言 expected/actual、错误与证据 id。
- 抽屉里可以「复跑这条请求」（优先复用已保存请求）、「保存为请求」、「创建用例」、「复制 bug 报告」、导出证据 JSON。
- 面板默认只看当前会话，可切「全部会话」核对子智能体的调用；「清空」只清当前范围，8 秒内可撤销。
- 实时 feed 只含元数据并在进入前脱敏，按会话隔离、不持久化；SSE 用 `Last-Event-ID` 判断缺口并发 `resync` 刷新快照。

---

## 11. 导入与导出

| 场景 | 入口 | 说明 |
| --- | --- | --- |
| 从浏览器/Postman 粘贴 curl | 请求页「导入 cURL」/ `POST /curl` | 解析 `-X -H -d/--data* -F -u -b -A -e -G -I -k -L` 等常用参数，保留 `{{var}}`，**不执行任何内容** |
| 导出 curl | 请求页「复制 cURL」/ `POST /curl/export` | 生成可直接粘贴到终端的命令 |
| Postman 集合 | `POST /import/postman` | v2.0/v2.1，脚本、文件体等不支持项以 warning 返回，不中断导入 |
| 工作区快照 | `GET /workspace/export` 或 CLI | 确定性 JSON，适合作 code review 基线与回归对比 |
| 会话证据 | `GET /evidence/report?format=md|html` | 当前会话的 Markdown / 自包含 HTML 证据报告 |

---

## 12. Agent 工具速查

| 工具 | 什么时候用 |
| --- | --- |
| `http_visual_context` | 开工先读项目记忆：资产计数、tag 约定、最近失败、待验证资产（≤2KB） |
| `http_visual_list` | 先找有没有现成接口，避免重复保存 |
| `http_visual_send` | 发一次请求；支持 `dryRun`、`select`、`fields`、`maxBodyChars`、`idempotencyKey`、`historyId` 复跑 |
| `http_visual_save` | 值得复跑的接口存成命名请求（create / update / upsert） |
| `http_visual_flow` | 多步骤链路：保存并运行流程，步骤间提取变量 |
| `http_visual_assets` | 请求 / 用例 / 套件的 list/get/save/update/delete/promote |
| `http_visual_test` | 运行套件或用例，取 JSON 报告 |
| `http_visual_history` | 只读证据：get 单条、list 筛选、session 看整场会话；不发送网络 |

典型顺序：`context` → `list` → `send` 调通 → `save` →（多步）`flow` → 需要回归时 `assets` 建用例/套件 → `test` 跑。
项目由调用会话的工作区自动决定，不用传 `project`。完整参数与返回结构见 [工具契约](TOOLS.md)。

---

## 13. 数据与安全边界

- 数据文件：`~/.dsh/http-request-visual/store.json`（权限 0600），可用 `DSH_HOME` 或 `DSH_HTTP_VISUAL_DIR` 覆盖。
- 写操作要求插件请求头，且默认只接受本机 Host；跨进程写用 `store.json.lock`（token + 心跳 + stale 接管），CLI 与宿主不会互相覆盖。
- 配额：8MB 软上限先裁最旧历史与运行，16MB 硬上限继续下探证据地板，仍超限返回 413 `store_too_large`。
- 历史快照写入前就脱敏明文 `authorization`/`cookie`/`x-api-key`/敏感 query 与 auth 值，保留 `Bearer {{token}}` 这类占位符。
- 无遥测、无云同步、不代理浏览器请求。设计边界见 [产品说明](PRODUCT.md#非目标)。

---

## 14. 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| 侧边栏没有「接口台」 | profile 未包含包或未重启；见 [§1](#1-安装) 的检查顺序 |
| 发送前报「缺少变量」 | 环境里没有该键，或没选中环境；报错会列出全部缺失键 |
| `private_network_blocked` | 目标是内网/私有地址；默认策略只允许回环，需宿主 env + 请求显式开关 |
| `store_busy` (409) | 另一个进程持锁且无法回收；稍后重试，别手工删 `.lock` |
| `store_unreadable` / `store_schema_unsupported` (503) | 文件损坏或版本高于当前；原文件保留，先备份再升级插件 |
| `store_too_large` (413) | 超出 16MB 硬上限；调小项目 `retention` 或清理历史 |
| 复跑返回 409 | `replay_needs_saved_request`（快照含打码值）/ `replay_environment_missing` / `replay_environment_changed` / `masked_value_unresolved`：改用已保存请求，或 `confirm: true` 确认按当前环境复跑 |
| `request_in_use` (409) | 请求被用例/套件引用；先解绑再删 |
| `deprecated_action` (400) | 用了 0.14.4 起不再执行的旧 `http_visual_test` action；改用 `http_visual_assets` |
| `project_required` / `history_project_mismatch` | 没解析到明确项目，或跨项目访问；显式指定项目，或 `project=all` 查看全部 |
| 断言不生效 | 操作符拼错会被拒（`invalid_arguments`）；`time` 不支持 `eq` |
| 面板一直「轮询」 | SSE 被中间层缓冲；刷新页面或检查反向代理是否禁用缓冲 |

更多错误码与路由语义见 [路由](ROUTES.md)，测试与验证方式见 [测试](TESTING.md)。
