# 测试

## 运行

```bash
npm test          # node --test，13 个文件 215 个用例（`node --test` 自动发现时还会把 test/smoke.mjs 算作 1 个，共 216）
npm run smoke     # 用 fake ctx 验证插件契约（8 工具 + 1 条 prefix 路由）
npm run build     # esbuild 打包 src/client/index.jsx -> client.js
npm run test:fixture # 无需 DSH，逐字复验 8 个 accepted / 19 个 rejected / 30 个 values
npm run test:host   # 需 DSH_TOOLS_ENTRY 指向真实 @deepseek-ai/dsh-tools/lib/index.js
```

Windows 下 `npm test` 显式列出文件，避免 cmd 不展开 glob。

## 覆盖

| 文件 | 用例 | 重点 |
| --- | --- | --- |
| test/store.test.mjs | 58 | 空库 revision/schema v6；项目+请求 CRUD；重名 409 带 id；baseRev 冲突 409；公开投影打码而原始存储保留明文；掩码模板回写恢复原值；`publicRun` 对 `x-auth`/`x-token` 的 URL、variables、extract 打码（含旧数组形）；历史裁剪到 200；v1 迁移幂等 + 备份；v2→v5 与 v3→v5 升级保留数据、补 cases/suites/记忆字段并落盘；v4→v5 备份 `.v4.bak`、补 `cases`/`suites`、保留旧流程与运行；用例数据行归一化、上限与 secret 打码；公开请求/历史的 URL query 敏感值打码；`trimStoreForSize` 在 8MB 软上限下先裁最旧历史到至少 50 条、再裁最旧运行到至少 20 条并报告 `overLimit`；硬上限救援可下探证据地板；store 读失败返回 503 `store_unreadable`、保留原文件且不返回空库；配额按写盘的 pretty JSON 字节计算（不再低估），超大项目触发 413 `store_too_large` 并带 `bytes`；项目 `settings` 的 captureBodyBytes/sensitiveHeaders/retention 归一化与边界钳制；请求、用例与套件 `rev` 持久化（reload 后仍可带原 baseRev 更新）；公开投影保留 URL 模板、params/variables 打码且重定向打码；提交无法还原的掩码 URL/参数分别返回 409 `masked_url_unresolved`/`masked_value_unresolved` |
| test/engine.test.mjs | 23 | 真实 127.0.0.1 HTTP 服务：GET + 断言；断言失败 actual/expected；缺变量不发网络；303 POST→GET；307 保方法保 body；超时；显式内网拒绝；默认策略放行回环并拒绝 RFC1918/元数据字面量；404 保留 body；Authorization 打码；重定向跳转重新校验内网策略；断言失败使 `ok=false`/`code=assertion_failed`；跨源重定向剥离 Authorization；agent 参数不能自行放宽内网策略；策略解析地址固定用于连接；`httpOk`/`verdict`/`expectedHttpFailure` 区分预期 4xx 与断言失败；未知断言操作符返回失败结果并带清晰错误；省略操作符时仍默认 `eq`；status 的 `neq`/`in`/非法 op、time 的 `gt`/`eq`/非法 op；5xx 上只有 body 断言时仍为 failed/`http_error`，不会被当成预期失败；成功/失败/重定向的最终 URL、`Location` 响应头与 `dryRun` 请求 URL 都打码，响应头按项目敏感名打码 |
| test/routes.test.mjs | 27 | health、跨源 403、bootstrap 提议项目、同路径幂等、请求 CRUD + 409、send + 历史、/state 304、promote、curl 互转、Postman 导入、SSE 首帧、删除空间级联流程/运行/历史、清空历史 + 未知路由 404；用例/套件 CRUD 与 duplicate_key、套件/用例运行共用运行引擎、`select=failed`、`select=case` 的 `caseId` 与旧 `case` 别名、真正的禁用步骤前缀后的 failed-only、部分 case 通过后 failed-only 仍重跑失败步骤、部分运行不写套件级 `lastVerifiedAt`、`GET /runs` 的 flowId 过滤、JSON 报告 schema v1、`GET /context` 计数与 text、成功运行写 `lastVerifiedAt`/`lastRun`/请求 stats；数据行展开为稳定步骤、行级报告 baseline/flake 与 secret 保留；GET /suggestions 的 key/tag 提议、单条应用与 projectId 校验；`GET /environments` 对 secret 变量返回空值与 `masked:true`；写请求缺 `x-dsh-http-visual: 1` 403、非回环 Host 403、`/health` 不返回 store 路径；并发 send 的 `callId` 在 live start/end 与历史中一致，end 带 `historyId`/`persisted`；不同范围的 `POST /live/undo` 返回 `scopeMismatch`；`GET /history` 按 session/callId/ok/since 过滤并返回 total/hasMore，非法 ok/since 返回 400；`GET /evidence` 按项目/会话导出、顶层 URL 与头打码、`cache-control: no-store`；`GET /bootstrap?ensure=1` 首次创建、再次复用同一项目；`GET /history?q=` 搜索 URL/名称；`POST /history/:id/replay` 复用已保存请求、缺请求时回退快照并返回 `snapshot:true`，含 `***` 的掩码快照返回 409 `replay_needs_saved_request` 且不发送，未知历史 404；`PUT /projects` 返回 405 且 `Allow` 含 GET |
| test/client.test.mjs | 2 | 用 vm + fake `window.__ModuleLoader__` 加载 client.js：模块 id、`inject=['slots','locale']`、2 个插槽注册、order 52、main key；`preferredProject` 优先实时项目、再回退记住/最近项目 |
| test/flow.test.mjs | 28 | normalizeFlow/normalizeExtractor 默认值与上限（含重复 stepId 去重）；extractValue 的 json/header/status/regex 与全部失败分支；createFlow 掩码与 listFlows lastRun；真实本机 HTTP 上跑通「提取 token → 下一步注入头」；断言失败 + stopOnFailure；在途请求取消（stopOnFailure true/false）记为 cancelled；extract_failed 与 defaultValue 兜底；request_not_found；禁用步骤跳过；/flows 与 /runs 路由全链路（创建/列表/运行/摘要/明细/清空/改名/删除/404/405）；http_visual_flow 工具按项目路径 save/list/run 与 project_not_found；notRun 补齐、取消状态、敏感 extract 打码与 flow_rev_conflict；startRun 事件顺序与 running 计划；同流程 409 + 在途取消；活动运行路由与事件增量；重启遗留 running 标 interrupted；run start/step/end 的 URL query 与断言 actual 正文脱敏；agent 流程运行发布 run.start/step/run.end live 事件且无正文；敏感响应头（`x-auth`）提取到下一步后仍能通过鉴权，投影值为 `***`；跨步骤 Cookie jar；步骤重试与 attempts；timeoutMs；required + defaultValue |
| test/tools.test.mjs | 16 | fake ctx + 独立 store：`http_visual_save` 默认 upsert、create 重 key 409、key 复用不换 id；`http_visual_list` 按 tag/status/stale 过滤且默认 brief；`http_visual_context` 注入计数与文本；`http_visual_test` 运行套件，summary 不含 steps、failures/full 预算正确，action=list/report 读取同一运行；flow save 接受内联 request 并按 key 复用、运行绑定同一 requestId，缺 url 报 `request_url_required`；新工作区首个 context 自动登记项目且幂等，未知项目名报 `project_not_found`；send 只返回一份 result 且正文截断；对象 body（普通对象、`{type,raw}`、urlencoded 对象）与未知 `bodyType` 的 `invalid_arguments`；flow 默认 summary 预算与 `verbosity=full`；send 顶层 verdict/httpOk/expectedHttpFailure/details 与 callId；仅 `{type}` 无 `raw` 的对象按普通 JSON 处理；未知断言 op、status 的 `contains`、time 的 `in` 在 send/save 返回 `invalid_arguments`；大响应 `summary` 正文 ≤2000 并提示截断、`result.response` 仍到 20000；list 返回 total/truncated；`select=case` 缺 caseId、`select=tag` 缺 tag 的守卫；只读 `http_visual_history` 的 get/list/session 与 `fields`/`maxBodyChars` 且不触网不写库；`send` 的 `select=summary` 投影、`fields` 顶层投影、`dryRun` 不发送、幂等键复用与冲突；`http_visual_assets` 对请求/用例/套件的 save/list/get/update/delete/promote 全链路 |
| test/cli.test.mjs | 9 | 临时 store 与父进程 HTTP 服务：`bin/run-suite.mjs` 的 JSON、JUnit、HTML 文件与失败退出码；异步 spawn 避免阻塞 target server |；`bin/export-workspace.mjs` 两次并发导出会在 store 锁内迁移旧库断言 id，字节一致且不残留 `.lock`
| test/report.test.mjs | 4 | HTML 报告纯函数：自包含且转义所有动态字段、摘要（含未运行/运行中分离）/基线/对比/flake/步骤结果、空报告 |
| test/live.test.mjs | 10 | 客户端 live store：request start/end 合并与 startedAt 保留、仅 agent run 建节点、run.end 阶段映射、snapshot 顺序恢复、run.start 重放幂等、同一 requestId 跨会话独立与会话级清空、visibleLiveItems 的 session/project 组合过滤与 allSessions、按项目清空、失败/通过/运行中的 phaseKey 与 phaseTone；步骤重试 attempts；同 requestId 并发用 `callId` 分成两个节点并保留 historyId/persisted/verdict；预期 4xx 的 phaseTone 为 expected；host feed 的 seq 递增与 projectId 过滤 |
| test/live-bridge.test.mjs | 4 | bridge：只对当前会话的 request start 与 agent run.start 打开右侧栏（step/end 不抢焦点）、同一会话第二次 start 不再抢焦点而新会话再展开一次、canOpen=false 时等 mounted 再打开、openTab 首次抛错后 400ms 重试成功、页面常驻 entry 通过 openLivePanel 重新打开 |
| test/sse.test.mjs | 4 | SSE writer 的 `event:`/`data:` 格式、`res.write` 返回 false 后的队列与 `drain` 刷新、队列超过 64KB 时回调 `onOverflow` 并拒绝入队 |
| test/event-stream.test.mjs | 2 | 单 EventSource 按类型 fan-out、最后一个退订关闭；`reconnecting` → `offline` 状态通知 |
| test/contract.test.mjs | 28 | 工具输出契约：sanitizer 删除 undefined 对象键、数组洞转 null、NaN/Infinity 转 null，strict 模式抛出带 JSON path 的 `invalid_tool_output`，并拒绝 bigint/循环引用/类实例；`validateOutput` 覆盖 required/type/additionalProperties/const/oneOf；send 默认/select/fields/断言失败/网络错误/dryRun/幂等、history project=all 与分页、list/context、save/assets、flow save 与 summary/full、flow/test list 全部用 `assertLossless` + schema 校验；本地 schema 镜像与真实 DSH 宿主夹具逐字一致（8 个 accepted、19 个 rejected、30 个 values）；稀疏数组、跨 realm 普通对象与跨 realm 数组、抛错 getter、抛错 length getter、抛错 getPrototypeOf trap、抛错 flatMap getter、自定义 flatMap 函数、原始值/非法 type 帧 node、数组额外/非枚举/symbol 键、索引 getter、null 原型、ownKeys trap、七个公开投影的 null 断言清理与 E2E 工作目录守卫 |

0.12.2 新增覆盖：store 的外部锁 409、环境 rev 与 history provenance 重载保留；engine 的 environment trace、失败 details/failure、time 拒绝 `eq`；routes 的 `Last-Event-ID` resync、复跑环境变更/删除 409；tools 的 body wrapper（form/urlencoded/formdata/binaryBase64）、binary 非法 base64、失败摘要与 `failure` 顶层字段、test 工具的 replay/promote/case/suite CRUD；sse 的 `id:` 行。

0.12.3 新增覆盖：promote 对含 `***` 的模板返回 409、环境变更可用 `confirm` 复跑、save_case 缺 requestId、delete_case/delete_suite 必须 confirm 且返回 affectedSuites、history/cases/suites 读取、未知 type 对象按 JSON、urlencoded 字符串解析。

0.12.4 新增覆盖：历史写入前对字面 Authorization/query/params/auth 打码且保留 `{{var}}`；跨项目 requestId 的 `request_project_mismatch`；无运行记录的 `no_failed_history` 与无失败步骤的 `no_failed_steps`；禁用步骤在运行摘要中计入 `disabledSteps` 而不计入 `stepCount`/`skippedSteps`。

0.13.0 新增覆盖：`http_visual_history` 读取证据不发送、不写库；响应 `bodySha256`/`bodyBytes`/请求指纹与 `fields` 投影；`send` 的 select 投影、dryRun、幂等复用与 `idempotency_conflict`；`http_visual_assets` 对请求/用例/套件与 promote 的全链路；store v5→v6 备份与 schemaVersion。

0.13.0 E2E 证据：`docs/e2e/0.13.0.json` 钉住 bundle bytes/sha256、host 版本与 store revision、12 文件 131 用例、8 工具 smoke、隔离 host 的场景 ID、两张截图的尺寸/字节/sha256，以及真实验证过的 405、dryRun、幂等复用/冲突、只读 history、assets promote 与投影检查。

0.14.0 新增覆盖：`send historyId` 复跑沿用输出预算并返回 `replay`、`fieldsMissing` 报告缺失路径；`history` 未指定项目时 `project_required`、同毫秒 `beforeId` 续页；`assets kind=request action=save historyId` 直接从证据建请求；`test replay` 返回 `deprecated` 且结果受 summary/2000 字预算；suite 步骤必须唯一指向 request/case；删除被用例、套件或流程引用的请求 `request_in_use`；项目 `settings` PATCH 生效；`/evidence/report` 的 Markdown/HTML 与 `/workspace/export` 的确定性、去 secret、排序；E2E manifest 必须可解析并带 provenance。

0.14.1 新增覆盖：工作区导出对 JSON 正文与 urlencoded 敏感键打码、binary 省略、`project.path` 不导出；项目 retention 在 PATCH 后立即裁剪到 `maxHistory`；流程运行按项目 `sensitiveHeaders`/`captureBodyBytes` 脱敏响应头；删除项目级联清理用例与套件；套件引用跨项目请求返回 `request_project_mismatch`；报告 Markdown/HTML 不泄漏响应正文 secret，HTML 含 `<table>`/`<pre>`；未知项目报告 404；导出 CLI `--out -` 走 stdout；环境 secret 轮换后同幂等键返回 409。

0.14.2 新增覆盖：导出/报告识别 camelCase 私钥键、JSON 字符串中的 `Bearer`、XML 密码标签与裸 `tok-`/`sk-` token，并保留 `{{var}}`；`$.token` 这类敏感断言 path 的 expected/actual 在报告中统一 `***`；`assets` 跨项目 get/delete 返回 404 `asset_project_mismatch`；0.14.0 `v2:` 指纹的同键同请求继续复用；项目 `maxHistory: 250` 在 255 条时保留 250（不再被 200 截断）；schema v5 → v6 生成 `.v5.bak` 并补默认 settings/历史字段。

0.14.3 新增覆盖：导出/报告识别数组与嵌套对象中的 secret、带属性与 CDATA 的 XML 密码标签、`tok-3` 短 token，并在打码后保留 `{{sk-live}}`；项目 `sensitiveHeaders` 自定义头断言（`$.privateKey`、`x-trace`）在 Markdown 报告中 expected/actual 为 `***`，导出的 `assertions[].expected` 同样打码；`assets` 在 `project=all` 时 get 与 `save historyId` 返回 `project_required`；`/evidence/report` 无 projectId/sessionId 返回 400；导出 CLI 无参数在空 store 下 exit 2 并返回 `project_required`。0.14.3 E2E 证据：`docs/e2e/0.14.3.json` 钉住 bundle/host revision、真实导出的 digest/bytes、报告与导出脱敏检查，以及 CLI 与 HTTP 导出字节一致。

0.14.4 新增覆盖：URL 路径凭据（`/services/<ws>/<ch>/<token>` 与 `/bot<id>:<token>`）在 `/state`、报告与导出中保留主机但打码路径；XML 属性值与自闭合敏感标签输出 `***`；`/state` 历史里敏感断言的 expected/actual 与 `failedAssertions` 按 index 关联原断言打码；`history get` 无项目/跨项目、`send historyId` 跨项目分别返回 `project_required`/`history_project_mismatch`；`assets` 无项目返回 `project_required`；旧 `http_visual_test` action 返回 400 `deprecated_action`；`deleteCase` 后套件步骤显示禁用提示。0.14.4 E2E 证据：`docs/e2e/0.14.4.json` 钉住 bundle/host revision、导出 digest/bytes、报告与 `/state` 脱敏检查。

0.14.5 新增覆盖：URL 脱敏只命中真实凭据，普通 `/services/healthcheck`、`/v1/projects/<id>` 与 40 位 commit id 保持可读；userinfo 与 `#access_token=` 片段打码、`{{var}}` 保留；路径打码时历史 `masked=true` 且 replay 返回 409；掩码 URL 回写请求时还原原值；flow 跨项目 requestId、无项目 run/save、test 的 project_not_found/`run_project_mismatch` 与旧 action 死分支；工具层 urlencoded wrapper `raw` 发送真实表单行。0.14.5 E2E 证据：`docs/e2e/0.14.5.json` 钉住 bundle/host revision、导出 digest/bytes、报告与 CLI 一致性检查。

0.14.6 新增覆盖：`normalizeRequest` 保留请求 `rev`，reload 后仍可带原 `baseRev` 更新；URL 模板 `{{var}}` 在 create/get/rename 后保留，提交服务端生成的掩码 URL 返回 409 `masked_url_unresolved`；`send` 带其他项目 `requestId` 返回 404 `request_project_mismatch`；成功/失败/`dryRun` 的最终请求 URL、失败 URL 与重定向 `from`/`to` 都在结果中打码，历史 `response.redirects` 同步打码；`http_visual_test` 同时给 `case` 与 `suite` 返回 400 `invalid_arguments`。0.14.6 E2E 证据：`docs/e2e/0.14.6.json` 钉住 bundle/host revision、模板请求与三条发送证据、导出 digest/bytes 与脱敏检查。

0.14.7 新增覆盖：`send` 带其他项目 `requestId` 返回 404 `request_project_mismatch`，`dryRun` 与 `requestId` 缺项目返回 400 `project_required`；成功/失败/未跟随重定向/`dryRun` 的最终 URL、`failure.url`、`Location` 与重定向 `from`/`to` 打码；历史 params/variables 与 `response.redirects` 同步投影；请求/用例/套件 `rev` 跨 reload 持久化，`deleteCase` 禁用步骤并 bump 套件 `rev`，陈旧 `baseRev` 返回 409；掩码参数无法还原返回 409 `masked_value_unresolved`；`http_visual_test` 同时给 case+suite 返回 400 `invalid_arguments`，资产从全量 store 查找。0.14.7 E2E 证据：`docs/e2e/0.14.7.json` 钉住 bundle/host revision、17 项发送/导出/报告/版本检查与 CLI 字节一致性。

0.14.8 新增覆盖：`send` 的 `dryRun`、成功与网络失败三条请求体预览都把本次解析的 secret 变量替换为 `***`；幂等复用失败时 `failure.url` 打码、返回的 request 走历史投影；历史落盘顶层 URL 使用已脱敏的 `historyRequest.url`；`publicRequest`/`publicRun`/`publicCase`/`publicSuite` 与流程步骤的断言 expected/actual 按项目敏感名打码；`accessToken`/`clientSecret`/`session_token`/`X-Amz-Signature`/`X-Amz-Credential` 按后缀判定为敏感 query；`bot123456:{{token}}` 保留占位符；`http_visual_assets` 的 request 保存/更新接受对象形式 headers/params/variables 并实际落库。0.14.8 E2E 证据：`docs/e2e/0.14.8.json` 钉住 bundle/host revision、39 项发送/导出/报告/CLI 检查。

0.14.9 新增覆盖：`send` 结果、失败断言、`details.failedAssertions` 与 `error.details.failedAssertions` 的 expected/actual 打码，`historyRequest` 不进入返回值；urlencoded 预览覆盖 `+`/`/`/`=` 的原始与百分号编码形式；`/state`、case/suite 列表、flow list/run/save 与幂等复用都带项目敏感头；`pageToken`/`syncToken` 等分页游标保持可读；掩码断言回写按索引还原，无法匹配返回 409 `masked_value_unresolved`。0.14.9 E2E 证据：`docs/e2e/0.14.9.json` 钉住 67 项发送/投影/状态/导出/CLI 检查。

0.14.10 新增覆盖：掩码断言回写先按数组位置匹配，并要求 `type`/`op`/`path`/`header` 一致，重复 `Authorization` 目标分别恢复原值；短 secret `a/b` 在成功、失败与 `dryRun` 的 urlencoded 预览中同时替换原值与 `a%2Fb`；`paginationToken` 与既有游标名一样保持可读；无法唯一匹配的 `***` 继续返回 409 `masked_value_unresolved`。0.14.10 E2E 证据：`docs/e2e/0.14.10.json` 钉住 27 项预览、投影、状态、raw store、导出、报告与 CLI 检查。

0.14.11 新增覆盖：同目标两条 `Authorization` 断言在数组长度变化（删除一条）时不再按旧位置还原，`updateRequest` 返回 409 `masked_value_unresolved` 且 raw store 保留两条原值；长度不变时仍按位置与 `type`/`op`/`path`/`header` 还原。发布前的 blob 核对补齐 `/events` 在写 SSE 头前加载 store 的修复，避免 HEAD 与 tarball 的 `routes.js` 不一致。0.14.11 E2E 证据：`docs/e2e/0.14.11.json` 钉住 29 项短 secret、重复断言、删除 409、投影、状态、导出、报告与 CLI 检查。

0.14.12 新增覆盖：同目标两条 `Authorization` 断言在等长“删除一条 + 新增一条”后，目标序列不再逐项一致，`updateRequest` 返回 409 `masked_value_unresolved` 且 raw store 仍保留 `Bearer one`/`Bearer two`；同长度原地回写仍按位置还原，公开投影保持 `***`。0.14.12 E2E 证据：`docs/e2e/0.14.12.json` 钉住 12 项等长删除+新增拒绝、公开打码、raw 保留与导出检查。

0.14.13 新增覆盖：断言归一化生成稳定 `id`，掩码回写按 `id` 优先还原，删除同目标一条再追加同目标一条、或重排重复目标断言都不再串值；新增仍为 `***` 的同目标断言返回 409，`createRequest`/`createCase`/`createSuite`/`createFlow` 拒绝持久化无法还原的 `***`；0.14.15 起旧库缺失的 `id` 在首次加载时写回，不再依赖位置回退。0.14.13 E2E 证据：`docs/e2e/0.14.13.json` 钉住 21 项删除/追加/重排/掩码拒绝、raw store、导出与 reload 稳定性检查。

0.14.14 新增覆盖：断言 `id` 改为随机生成（同内容请求 id 不同、与 `expected` 指纹无关）；按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍提交 `***` 返回 409 且 raw target/secret 不变；任何带 `id` 的未还原 `***`（含 create 的 status 断言）fail closed；导出保留 `id`。0.14.14 E2E 证据：`docs/e2e/0.14.14.json` 钉住 31 项 retarget/random/round-trip/create/export 检查。

0.14.15 新增覆盖：旧库 `requests`/`cases`/`flows`/`suites` 的断言缺失 `id` 时，首次 `loadStore` 补随机 `a_` id 并写回 `store.json`；再次 reload、原样 PATCH、宿主重启与两次 CLI 导出均保持同一组 id，旧请求保存成功并还原两条 `Authorization` secret；`history` 与 `flowRuns` 快照无 id 时不触发重写。0.14.15 E2E 证据：`docs/e2e/0.14.15.json` 钉住 22 项迁移、持久化、保存、导出与重启检查。

0.14.16 新增覆盖：删除全部断言 `id` 后，旧库首次加载在跨进程锁内补随机 `a_` id 并写回；并发 mutation 与另一个 CLI 导出不会覆盖或回退 revision，迁移后的 id 在 `/requests`、raw store、导出和重启后一致；写回失败返回 503 `assertion_id_persist_failed`。0.14.16 E2E 证据：`docs/e2e/0.14.16.json` 钉住 28 项锁内迁移、并发 mutation、并发导出、重启与 lock 清理检查。

0.14.32 新增覆盖：数组原生原型判断改为 realm 无关，严格模式接受跨 realm 普通数组、仍拒绝 null/外来原型；Proxy 抛错 length getter 与对象 `ownKeys` trap 在修复/严格/assertLossless 都包装为 `OutputContractError`（`invalid_tool_output`，path `$`）；数组 items 与宿主一样通过 `value.flatMap` 展开，`getPrototypeOf` trap 落到 dense 文案、`flatMap` getter 抛错落到通用文案；`validateOutput` 的异常兜底统一为宿主通用 lossless JSON value 文案，对象/数组专用文案只用于最终密度检查，`isJsonValue` 对 getter/Proxy 失败返回 false。夹具新增七类边界（含自定义 flatMap 函数与原始值/非法 type 帧 node），总计 8 accepted / 19 rejected / 30 values，契约 28 个。0.14.32 E2E 证据：`docs/e2e/0.14.32.json` 含 64 项检查。

0.14.31 新增覆盖：数组输出契约补齐：额外/非枚举/symbol 键、索引 getter 与 null 原型数组在严格模式抛 `invalid_tool_output`、修复模式删除并告警，`validateOutput` 的 dense/generic 文案与宿主一致；夹具新增 5 类数组边界，总计 8 accepted / 19 rejected / 23 values，契约 28 个。`scripts/e2e.mjs` 只使用工作目录内隔离的 `DSH_HOME`，新增安全守卫拒绝未标记非空目录、根目录、home 与仓库，host store 文件字节数、tool store 的 revision/projects/history/requests/flows/flowRuns 计数全部显式断言，`--evidence` 让 manifest 与 runner 输出同构（64 项，相对路径，含 `allTrue`）。0.14.31 E2E 证据：`docs/e2e/0.14.31.json` 含 64 项检查。

0.14.30 新增覆盖：`publicHistory`、`publicHistoryError`（含 `details`）、`publicRun`、`publicFlow`、`publicSuite` 与 `publicCase` 在 `assertionFailures` 缺失时删除该字段，tools 与 history 投影不再出现 null 失败断言；本地镜像把非枚举键和 symbol 键判为有损，严格模式抛 `invalid_tool_output`、修复模式删除键并告警，抛错 getter 归为 object 的 `must be a lossless JSON object`；宿主夹具扩到 18 个代表值并与真实宿主逐字一致。`scripts/e2e.mjs` 使用工作目录内隔离 DSH profile，按 `DSH_BIN`/`DSH_TOOLS_ENTRY` 启动，host store 计数 0→1 显式断言，新增 finalStoreBytes 与 plain-object 检查，55 项全部通过。0.14.30 E2E 证据：`docs/e2e/0.14.30.json` 含 55 项检查。

0.14.29 新增覆盖：`publicRequest`、`publicHistory`、`publicFlow`、`publicRunRequest`、`publicRun`、`publicCase`、`publicSuite` 在断言缺失时删除 `assertions`，store 与工具结果不再出现 `assertions:null`（`assertionFailures` 的清理在 0.14.30 补上）；本地镜像把跨 realm 普通对象按 object 处理，稀疏数组先跳过空洞再报宿主 dense 文案，抛错 getter 归为 lossless JSON 错误；`scripts/e2e.mjs` 支持 `DSH_BIN`/`--keep` 与 repo-local 工作目录（`DSH_TOOLS_ENTRY` 从 0.14.30 起支持），host 计数读 `health.store`，递归扫描 raw store 的 null 断言并新增 flow save/step 检查（48 项）。0.14.29 E2E 证据：`docs/e2e/0.14.29.json` 含 48 项检查。

0.14.28 新增覆盖：本地 schema 镜像逐字对齐真实宿主，required、enum、const、description/title/default/examples 注解、循环引用与错位 properties/items 均按宿主规则和文案拒绝；注册期真正调用 assertSupportedOutputSchema；publicRunRequest 与 publicRun 的步骤断言同时抑制 null。夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表性输出，npm run test:fixture 不依赖 DSH 即可逐字复验，Windows/Linux 两个 CI job 都执行；scripts/host-contract.mjs 的临时目录改为按需创建并在 finally 清理。新增可提交的 scripts/e2e.mjs，真实启动 0.14.28 宿主，覆盖 HTTP 发送/dryRun、8 个工具 schema 与 value 校验、flow 保存/运行以及 store 中不存在 null 断言字段。0.14.28 E2E 证据：docs/e2e/0.14.28.json 含 46 项检查。
0.14.27 新增覆盖：本地 schema 镜像与真实 DSH 宿主对齐，拒绝 type 与 oneOf 并存、单分支 oneOf、缺 type/oneOf 的约束节点以及错位的 properties/items；`const` 按 JSON 深比较校验。`test/fixtures/dsh-schema-contract.json` 记录 @deepseek-ai/dsh-tools 0.2.2-rc.5 的 8 个可接受 schema、7 个应拒绝写法与 8 个代表性输出，`scripts/host-contract.mjs --check` 在真实宿主上复验，契约用例增至 25 个。`publicSendResult` 同时抑制 null 断言字段。0.14.27 E2E 证据：`docs/e2e/0.14.27.json` 含 32 项检查，覆盖 8 个工具 schema、工具默认发送、dryRun、断言失败、HTTP 默认发送与 dryRun。

0.14.26 新增覆盖：8 个工具输出 schema 用 DSH 支持的单 type + 精确匹配 oneOf 表达可空字段，并由 assertSupportedOutputSchema 做子集校验；sanitizer 在两个模式都拒绝顶层 undefined，__proto__ 保留为普通自有键，onRepair 按 path+kind 去重并打印一条修复告警；契约用例增至 22 个（顶层 undefined、__proto__、onRepair、nullable oneOf、8 个工具 schema 子集）。0.14.26 E2E 证据：docs/e2e/0.14.26.json 含 22 项检查，覆盖 HTTP/tool 默认发送、dryRun、select=body、断言失败、网络错误、history project=all、flow save/run 与 nullable schema。

0.14.25 新增覆盖：`publicSendResult` 只在断言对象实际存在时写 `request.assertions`/`failure.assertionFailures`，不再产生显式 undefined；8 个工具注册边界统一经过 `sanitizeOutput`，生产模式修 undefined/数组洞/NaN/Infinity，`DSH_HTTP_VISUAL_STRICT_OUTPUT=1` 时抛出带 JSON path 的 `invalid_tool_output`；`send.callId`/`send.historyId` 与 `history.projectId`/`history.next` schema 允许 null；17 个契约用例直接按 DSH 的无损 JSON 规则校验 send 默认/select/fields/失败/网络错误/dryRun/幂等、history 全项目与分页、list/context、save/assets、flow save/run、flow/test list。0.14.25 E2E 证据：`docs/e2e/0.14.25.json` 含 47 项检查；`toolDefaultRequestAssertionsAbsent`/`toolDryRunRequestAssertionsAbsent` 证明默认与 dryRun 的 `result.request` 不再带 undefined，`httpDryRunCallId`/`httpDryRunHistoryId` 证明 dryRun 返回 null 且不 bump revision。

0.14.24 新增覆盖：`.lock.commit` 提交保护锁在 `assertActiveLockOwned()` 与最终 `renameSync` 之间串行化，提交前锁被移走时 mutate 返回 409 `store_busy` 且 revision 不变；死 pid 的 stale commit guard 可被回收后继续写入；`restoreQuarantine` link 后另一进程新建的锁不会被清理删掉。0.14.24 E2E 证据：`docs/e2e/0.14.24.json` 含 27 项检查；`liveCommitGuard*` 证明活 guard 在 4 秒内 fail closed 且恢复，`staleCommitGuardRecovered` 证明死 guard 回收，`releaseMarkerBounded`/`releaseMarkerToken` 证明 release 标记数量与 token 形态受控。0.14.23 新增覆盖：`saveStore`/`withStoreLockSync` 在 activeLock 已丢失时返回 409 而不重新取锁；rename 已提交后不再因锁被接管误报失败；release 在锁被移走/误移他人锁时写 `.released.<token>` 标记；延迟 restore 看到标记后删除副本而不是 link 回主路径。0.14.23 E2E 证据：`docs/e2e/0.14.23.json` 含 25 项检查；`unrelatedMarkerIgnored` 证明无关标记文件不影响正常写入，`noReleaseMarkers` 证明正常路径不遗留标记。0.14.22 新增覆盖：release 在首轮清理后，restore 又把带本进程 token 的隔离副本 link 回主路径时，第二轮扫描会把它删除；`writeAtomicSync`/`writeAtomic` 在 rename 前后的锁归属 guard、临时文件清理与 heartbeat 从偏移 0 写回由 store 套件覆盖。0.14.22 E2E 证据：`docs/e2e/0.14.22.json` 含 async dead/live/dangling/directory 锁、sync dead/live 锁、并发导出与 23 项检查。

0.14.21 新增覆盖：stale takeover 的隔离副本在 takeover 钩子中原地写入 live token 时，复核会失败并恢复该锁，而不是删除；`readFileSync` 抛 EACCES 的锁不可读，不按 stale 处理，等待 deadline 返回 409；release 的 ownership 检查后锁被 takeover 移走、或 work 内锁被 rename 到隔离路径时，本 token 的副本与主路径都被清理，且保存 guard 返回 409。0.14.21 E2E 证据：`docs/e2e/0.14.21.json` 含 async dead/live/dangling/directory 锁、sync dead/live 锁、并发导出与 35 项检查。

0.14.20 新增覆盖：锁 owner pid 存活时即使 mtime 已老也不抢占；无主且 mtime 超阈值的 stale 锁可被接管；takeover 暂停期间另一进程替换锁时，接管方必须恢复新锁并 409，而不是删除它；release 的 ownership 检查后锁被替换时，只恢复新锁、不删除。`touchStoreLock` 通过已打开的 fd 复核 token。0.14.20 E2E 证据：`docs/e2e/0.14.20.json` 含 async dead/live lock、dangling fail closed、sync dead lock 接管与 v1 断言 id 恢复共 22 项。

0.14.19 新增覆盖：`lstatSync` 失败时锁年龄保持未知，`stale` 只在 `Number.isFinite(age) && age > LOCK_STALE_MS` 时成立；未知年龄不会 unlink 锁，而是等待 deadline 返回 409 `store_busy`；`setLockLstatForTests` 模拟元数据不可读，async mutation 保留锁文件并快速 409。0.14.19 E2E 证据：`docs/e2e/0.14.19.json` 钉住 16 项悬空锁、同步/异步 fail closed、v1 迁移与恢复检查。

0.14.18 新增覆盖：stale lock 指向不存在目标时，异步 mutate 与同步 CLI 都在约 5 秒内 fail closed 为 409 `store_busy`/exit 2，而不是在 stat catch 里无限 continue；`lstatSync` 让悬空 symlink/junction 仍可读，`EISDIR` 与 `EEXIST` 都按锁占用处理；锁路径在失败后保留，删除后恢复。0.14.18 E2E 证据：`docs/e2e/0.14.18.json` 钉住 16 项悬空锁、同步/异步 fail closed、v1 迁移与恢复检查。

0.14.17 新增覆盖：v1 legacy store 迁移在跨进程 store 锁内完成，锁内重新检查正式 store 并串行迁移；两个并发 CLI 导出只迁移一次且输出字节一致；写盘失败返回 503 `legacy_migration_failed`，不再返回空库；stale lock 目录无法 unlink 时在 deadline 后返回 `store_busy`，不再无限自旋。

## 约定

- 每个测试文件使用独立的 `DSH_HTTP_VISUAL_DIR` / `DSH_HOME` 临时目录，动态 `import()` 模块以避开模块级缓存。
- 路由测试的 `call()` 自动拼前缀 `/api/dsh-http-visual`；直接请求 `/health` 会 404，这是设计而非缺陷。
- 网络用例只连本机临时端口，不访问公网。
- `parseCurl` 把任意非 flag token 当 URL（与 curl 行为一致），非法命令用例用未闭合引号构造。

## 手工验收清单

1. 安装后侧边栏出现「接口台」，order 52。
2. 新工作区首次打开自动出现项目，名称是目录名。
3. 新建请求 → 填 URL → 发送，三次点击内看到响应。
4. agent 调 `http_visual_send` 后 ≤2s 面板历史出现 `agent` 徽标条目。
5. 历史条目点「存为请求」，名称可改，保存后面板出现。
6. 环境里放 `{{baseUrl}}`，切换环境后同一请求命中不同地址。
7. 断言失败时显示 expected/actual，且响应体仍可读。
8. 两个会话同时改同一请求：后提交者收到 409 提示。
9. 跨源 `curl -H 'Origin: http://evil' ` 访问 `/health` 返回 403。
10. store.json 权限 0600；面板看不到 Authorization 原值。
11. 新建流程 → 添加两步 → 第一步提取 `token` → 第二步头里用 `{{token}}` → 运行，时间线第二步入参头已替换。
12. 第二步断言改错 → 运行失败，步骤标红并显示 expected/actual；开启失败后停止时后续步骤不执行。
13. 运行历史可切换，展开任一步能看到入参、出参与提取值；刷新页面后记录仍在。
14. agent 调 `http_visual_flow { action: "run", flow: "<名称>" }`，面板运行记录出现 `agent` 来源条目。
15. 删除空间后，其请求、流程、运行记录、历史一并消失，其他空间不受影响。
16. 运行中时间线依次显示「发送中 / 排队中」并实时更新，出现「取消运行」；取消后当前步标为已取消，后续步骤标为未执行。
17. 运行中刷新页面，接口台自动选中正在运行的流程并恢复实时步骤与运行面板。
18. 同一流程运行中再次启动，接口返回 409 `run_in_progress` 并带上活动 `runId`。
19. 宿主重启后，遗留的 `running` 记录显示为 `interrupted`，已完成步骤仍可查看。
20. 新建用例：选请求、加断言与提取、填 key/tags/notes，保存后「运行」；用例状态、通过数与 `lastVerifiedAt` 在同一面板更新。
21. 新建套件：添加两个用例步骤，首次「运行套件」得到 1 通过 1 失败；「只跑失败」只执行失败用例；「按标签」只执行匹配 tag 的用例；「指定用例 + 只跑此用例」只执行选中的用例，且不更新套件级 `lastVerifiedAt`。
22. 用例失败后 `lastVerifiedAt` 不更新，成功运行后才更新；`GET /requests/:id` 的 `stats` 随运行增加。
23. 顶栏项目记忆摘要显示接口/用例/套件计数、最近失败与待验证数量；切换空间后同步变化。
24. 请求编辑器「说明」面板可编辑 key/tags/status/notes，保存后重新打开仍在；`http_visual_list` 能按 tag 过滤到它。
25. 旧 v4 store 首次读取生成 `.v4.bak`，原请求、流程与运行记录仍可打开。
26. 套件首步为禁用用例、后一步失败时，先「运行套件」再「只跑失败」：应只重跑同一失败步骤，而不是返回 `suite_empty`。
27. 用例加两行数据（alice / bob，变量 username），保存后运行：得到两个步骤，步骤名带行名，报告里每步有 `rowId` / `rowName`。
28. 打开「报告」，选「用例」：能看到最近运行、基线、新增失败/已修复/仍失败/耗时变化与稳定性；新步骤显示「新步骤 / 无历史」。
29. 用 `dsh-http-visual-run-suite --suite <key> --format json` 运行同一套件，stdout 是报告 JSON，退出码 0；失败套件退出码 1；`--format junit --out report.xml` 生成 JUnit。
30. 运行中或刷新后报告页列表刷新，不出现 `.hv-error`，控制台无异常。
31. 窄窗口（约 800×900）：侧栏收窄，运行面板与时间线正常；顶栏「记忆建议」打开后可逐条应用 key/tags，取消或关闭不改数据。
32. `dsh-http-visual-run-suite --suite <key> --format html --out report.html`：生成单文件，浏览器打开有摘要/基线/步骤与失败断言，无脚本和外链；`--format junit` 仍生成 XML。
33. 在任意 DSH 会话中让 agent 调 `http_visual_send`：右侧栏自动展开「实时接口」页签，出现该方法/路径/状态/耗时；关掉右侧栏后再调一次，页签重新展开。再调 `http_visual_flow`：出现运行分组与逐步状态。切换到另一个 DSH 会话，页签不再显示上一个会话的节点；「清空」只清当前会话。
34. 运行失败后右侧栏的运行分组显示失败色（不是绿色）；两个会话各自调用同一个已保存请求 id 时仍显示为两条节点，切回另一个会话互不覆盖。
35. 0.6.1 视觉：DSH 深色主题下右侧栏背景/卡片/边框与原生一致，不出现白块；标题栏只有一次「智能体活动」，右侧有节点数、清空与收起；请求与运行分组在同一条时间线，失败 run 与 `200 · 失败` 的步骤为红色；相对时间显示「刚刚 / x 分钟前」；阅读旧事件时不被自动滚动拽到底部。
36. 0.7.0 选中与空态：进入「接口台」自动选中第一条请求；切到「流程」自动选中第一条流程并加载最近 20 次运行；列表非空但未选中时显示「请选择」而不是「还没有」。
37. 0.7.0 键盘与空 URL：请求行用 Tab 聚焦后按 Enter 或空格可打开；新建请求未填 URL 时「发送」禁用，按钮 title 与输入框下方都提示「填写 URL 后才能发送」。
38. 0.7.0 报告语义：取消的运行显示「0 通过 / 0 失败 / N 未运行 / 1 已取消」，步骤按 `流程已取消` / `未执行` / `已取消` 标注，不把未运行算成失败或跳过；报告侧栏提示只出现一次，顶部「报告」计数与列表一致。
39. 0.7.0 清理与右侧栏：分段无「业务图」，`GET /api/dsh-http-visual/graph` 返回 404；agent 调 `http_visual_send` 或 `http_visual_flow` 后右侧栏自动打开并显示节点，清空后 `GET /live` 为 0 条。
40. 0.8.0 常驻入口：会话标题旁有「实时接口」按钮；收起右侧栏后点它，面板重新出现，按钮不因插件全页无右侧栏而变成假入口。
41. 0.8.0 会话范围：面板标题栏在「本会话 / 全部会话」间切换；切到全部时可看到子智能体调用，切回后只剩本会话；清空只删除当前范围的事件。
42. 0.8.0 流程内联与实时：agent 调 `http_visual_flow` save 时步骤传 `{ request: { name, method, url } }` 能保存并运行，重复保存按 key 复用同一 requestId；run 过程中右侧栏出现运行分组和逐步状态。
43. 0.8.0 网络默认：默认策略下 `http://127.0.0.1:<port>/` 可发送；`http://10.0.0.1/`、`http://192.168.1.1/`、`http://169.254.169.254/latest/meta-data/` 返回 `private_network_blocked`；传 `allowPrivateNetwork: true` 后才放行内网。
44. 0.8.0 历史别名：`GET /api/dsh-http-visual/history?project=<工作区路径>` 返回该空间历史而不是全项目历史；`DELETE` 同样作用于解析后的项目。
45. 0.8.0 实时断言失败：发送带断言且故意失败的请求，右侧栏节点显示红色「失败」与「断言未通过 (0/1)」，不再是绿色 200；`GET /live` 对应 end 事件为 `ok:false`、`code=assertion_failed`。
46. 0.8.1 新工作区：在尚未登记的工作区先调 `http_visual_context`（只传路径或省略 project），应自动创建项目并返回计数；不存在的项目名返回 `project_not_found`。
47. 0.8.1 项目跟随：agent 在项目 A 调用后打开插件页，项目下拉应优先选 A；没有实时项目时才回退到上次选择或最近项目。
48. 0.8.2 发送契约：带一条故意失败的断言发送，工具返回 `ok=false`、`code=assertion_failed`、`error.message=断言未通过 (0/1)`，HTTP 状态仍为 200。
49. 0.8.2 环境打码：创建含 secret 变量的环境，`GET /environments` 中该变量 `value=""` 且 `masked=true`，非 secret 变量保持原值。
50. 0.8.2 敏感头提取：流程第一步从 `x-auth: abc123` 提取 token，第二步用 `{{token}}` 访问受保护接口应通过；运行详情中该提取值显示 `***`。
51. 0.8.2 跨源重定向：`/redirect-cross` 302 到另一 origin 时，第二跳收不到 `Authorization`/`Cookie`/`Host`，结果 `warnings` 含「重定向跨源」。
52. 0.8.2 自动展开：同一会话连续调两次 `http_visual_send`，右侧栏只在第一次自动展开；切到另一会话再调用时再展开一次。
53. 0.9.0 实时状态与撤销：侧栏标题显示「实时连接」；运行中出现「当前」条并逐秒更新耗时；清空后 8 秒内点「撤销」，节点与宿主 `GET /live` 都恢复。
54. 0.9.0 内网门槛：宿主未设 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` 时，`allowPrivateNetwork: true` 访问 `http://10.0.0.1/` 仍返回 `private_network_blocked`；设置 env 并重启后可越过策略检查（是否连通由网络决定）。
55. 0.9.0 Cookie 串联：流程第一步 `/login-cookie` 拿到 `sid`，第二步访问 `/whoami` 时服务端收到 `Cookie: sid=abc123`，步骤通过。
56. 0.9.0 步骤重试与超时：`/retry` 首次 500、重试后 200 的步骤显示 `x2` 且 `attempts=2`；`timeoutMs=1000` 打 1300ms 接口返回 `timeout`。
57. 0.9.0 输出预算：`http_visual_flow` 默认 `verbosity=summary` 的步骤无 `request`/`response`；传 `full` 才有正文；`http_visual_send` 只有一份 `result`，超过 20000 字符的文本带 `bodyClipped: true`。
58. 0.9.0 URL 脱敏：历史与公开请求中的 `?token=abc` 显示 `***`，普通 query 保留；`GET /live` 同样脱敏。
59. 0.9.0 JSONPath：`$..id` 与 `$.items[*].id` 能命中多条（上限 1000），超长正则或输入被拒绝/截断而不拖垮宿主。
60. 0.10.0 证据身份：agent 调 `http_visual_send`，工具返回 `callId`/`historyId`；右侧栏节点显示同一短 `callId`，历史条目也有该 `callId`；`GET /live` 的 end 事件带 `historyId` 与 `persisted:true`。
61. 0.10.0 预期失败：发送 `/notfound` 并断言 status=404，工具返回 `ok:true`、`verdict:"passed"`、`expectedHttpFailure:true`；右侧栏为 amber「404 · 预期失败」而不是红色。
62. 0.10.0 对象 body：`send` 传普通对象 `{hello:"world"}` 得到 JSON 正文；传 `bodyType:"yaml"` 返回 `invalid_arguments`。
63. 0.10.0 写保护：不带 `x-dsh-http-visual: 1` 的 POST 返回 403 `write_header_required`；用 `curl -H "Host: evil.example"` 访问返回 403 `host_not_allowed`。
64. 0.10.0 跨进程锁：宿主运行时用 CLI 跑一个套件，再刷新插件页，双方写入都保留；并发写入时第二个进程最多等 5 秒，超时返回 409 `store_busy`。
65. 0.10.0 流程网络选项：步骤传 `retries:1` 的失败请求显示 `x2`；流程步骤不接受 `allowPrivateNetwork`，内网目标仍按宿主策略拒绝。
66. 0.11.0 历史页签：右侧栏切到「历史」，按 `callId` 或 `requestId` 筛选，点行打开详情抽屉，确认请求/响应头与正文、断言 expected/actual、错误都可读；实时节点打开同一抽屉时只显示元数据。
67. 0.11.0 证据导出：点「导出」，检查下载的 JSON 含 `version:1`、`project`、`sessionId`、`counts`、`history`、`runs`；顶层 `url` 的 `token`/`key` 为 `***`，响应头 `authorization` 已打码，响应带 `cache-control: no-store`。
68. 0.11.0 单 SSE：打开 DevTools Network，刷新页面，确认只有一个 `/events` 连接（全页与右侧栏共用）；`GET /health` 的 `sse` 计数与连接数一致。
69. 0.11.0 重连：停掉宿主再启动，面板连接态按「重连 → 实时连接」恢复，不需要刷新页面；历史页签的数据在重连后仍可加载。
70. 0.11.0 详情边界：超长响应正文显示截断标记，二进制响应显示 base64/大小提示，复制按钮写入剪贴板的内容与抽屉一致。
71. 0.12.0 零输入首启：新工作区打开「接口台」，项目下拉自动选中按目录命名的空间，页面顶部出现自动创建提示；不填路径也能新建请求。
72. 0.12.0 历史搜索与复跑：切到「历史」，输入普通关键词（URL/名称）或 `c_`/`r_` 前缀，列表由服务端过滤；打开一条详情点「复跑这条请求」，提示「已复跑 · HTTP xxx」，历史自动新增一条；请求被删且快照无打码值时提示「快照复跑」；快照含 `***` 时提示失败并保留原历史。
73. 0.12.0 详情错误：打开失败断言的历史详情，断言显示 expected/actual，错误显示「断言未通过 (n/m)」而非 `[object Object]`。
74. 0.12.0 契约：`send` 传普通对象与 `{type:"json"}`（无 raw）都按 JSON 正文；未知断言 op、非法 `bodyType` 返回 `invalid_arguments`；`send` 顶层有 verdict/httpOk/expectedHttpFailure/details；`list` 有 total/truncated；`test` 的 `select=case` 缺 caseId 返回 `case_id_required`。
75. 0.12.0 store 韧性：把 store.json 改成非法 JSON 后刷新，页面/接口返回 503 `store_unreadable` 且文件仍在；恢复文件后正常工作。
76. 0.12.1 断言操作符：`status neq 200` 对 HTTP 200 应为失败，`status in "200,201"` 对 200 通过，`time gt 10` 对 50ms 通过；`send` 传 `status contains` 或 `time in` 返回 `invalid_arguments`。
77. 0.12.1 预期失败收紧：给 500 接口只加 body 断言时 `verdict=failed`、`code=http_error`；再加一条 `status eq 500` 后变为 `passed`、`expectedHttpFailure=true`。
78. 0.12.1 复跑诚实与 405：删除已保存请求后复跑带打码 `***` 的历史，返回 409 `replay_needs_saved_request`，历史不新增；`curl -X PUT` 调 `/projects` 返回 405。
79. 0.12.1 预算与配额：大响应 `send` 的 `summary` 正文不超过 2000 字符并提示截断，`result.response` 仍到 20000；store 超过 16MB 且无法再裁时返回 413，`details` 含 `bytes`/`limit`。
80. 0.12.2 失败可读：发送一个 500 接口并断言 200，`send` 的 `summary` 直接出现「失败: [assertion_failed]」「状态: 500」和响应正文预览，返回顶层 `failure` 带 status/bodyPreview/assertionFailures；成功调用不再重复响应头与正文。
81. 0.12.2 time 断言：`send` 传 `{type:"time",op:"eq"}` 返回 400 `invalid_arguments`；旧库里已有的 `time eq` 读取时归一为 `lte`，运行不再把它当 `lte` 静默通过。
82. 0.12.2 复跑 provenance：带环境和 secret 变量发送一条请求，历史详情显示环境、变量与「快照含脱敏值」；删除该环境后复跑返回 409 `replay_environment_missing`，修改环境 rev 后返回 409 `replay_environment_changed`，两种情况都不发送、不写历史。
83. 0.12.2 保存后复跑：对含 `***` 的历史点「保存为请求」，再点「复跑这条请求」应成功并提示「已复跑 · HTTP xxx」；`GET /history` 中该条 `requestId` 指向新请求。
84. 0.12.2 body 与 SSE：`{type:"urlencoded",form:{a:1}}` 发送为 `a=1`，`{type:"binaryBase64",binaryBase64:"aGVsbG8="}` 发送 hello，非法 base64 返回 400；DevTools 中 `/events` 帧带 `id:`，断线重连后先收到 `event: resync` 并刷新快照。
86. 0.12.4 写入即打码：发送带字面 `Authorization: Bearer plain`、`?token=plain`、`auth.token` 的请求，直接读 store.json 应看到这些位置已是 `***` 且 `masked=true`；已保存请求模板仍能用环境变量复跑；`GET /history` 与工具结果不泄露原值。
87. 0.12.4 选择器与计数：未运行过的套件 `select=failed` 返回 400 `no_failed_history`，上次全通过的套件返回 400 `no_failed_steps`；含禁用步骤的套件运行后摘要 `disabledSteps` 增加而 `stepCount` 不把禁用步骤算进去；用另一项目的 requestId 建用例返回 400 `request_project_mismatch`。
85. 0.12.3 资产与防残缺：`save_case` 不带 requestId 返回 400；`delete_case`/`delete_suite` 不带 confirm 返回 400，带 confirm 后成功且删用例返回 affectedSuites；对含打码模板的历史调 promote 返回 409 `promote_masked_snapshot`；环境 rev 变化后 replay 加 `confirm:true` 能继续；`{type:"message",body:"hi"}` 按 JSON 发送，urlencoded 原始字符串发送为表单。
88. 0.13.0 只读证据：`http_visual_history` 的 `get` 返回 `response.bodySha256`/`bodyBytes`/`requestFingerprint`，`list`/`session` 只返回元数据；调用前后 target 命中数不变、store revision 不变、面板不出现新节点。
89. 0.13.0 发送控制：`send` 的 `dryRun:true` 返回 `dryRun` 且 `historyId` 为空、`response` 为 null；同一 `idempotencyKey` 第二次返回 `idempotent:true` 与同一 historyId 且不重复请求；换请求体但仍用同一键返回 409 `idempotency_conflict`；`select:"summary"` 不含正文，`maxBodyChars` 截断，`fields` 只回指定顶层字段并保留 `ok`/`summary`。
90. 0.13.0 资产闭环：`http_visual_assets kind=request action=promote historyId=...` 返回新请求且历史 `requestId` 已链上；`kind=case/suite` 的 save/get/update/delete 可用，delete 不带 `confirm` 返回 400 `confirm_required`；`http_visual_test` 只负责 run/list/report，旧 action 仍可调用但提示 deprecated。
91. 0.13.0 抽屉动作：历史失败详情可直接看到状态码、错误与响应正文；点「复制 bug 报告」得到包含 callId/historyId/断言/响应的 Markdown；对已链请求的历史点「创建用例」成功并在用例列表出现；`docs/e2e/0.13.0.json` 的截图与哈希和当前构建一致。
92. 0.14.0 证据报告：`GET /evidence/report?format=md|html` 导出当前项目/会话的 Markdown 与 HTML，报告含项目/会话、失败详情、断言、运行与基线对比、复现命令；HTML 无外链脚本、可直接打印。
93. 0.14.0 工作区导出：`GET /workspace/export` 或 `dsh-http-visual-export-workspace` 连续导出两次文本完全一致；不含 secret 与环境 secret 值；敏感头为 `***`、`{{var}}` 保留；资产按 id 升序；`digest` 为 64 位 hex。
94. 0.14.0 agent 复跑：同一 `historyId` 用 `http_visual_send` 复跑，返回 `replay.snapshot` 或 `replay.from=request`，且 `select:summary` 不返回正文；`fields` 传不存在的路径时 `fieldsMissing` 列出。
95. 0.14.0 引用完整性：套件步骤同时缺 requestId/caseId 时保存返回 400 `step_target_required`；删除仍被用例、套件或流程引用的请求返回 409 `request_in_use`；`http_visual_test` 的参数表不再出现 `replay`/`promote`/`save_case`，旧 action 调用返回 `deprecated`。
96. 0.14.1 导出隐私：含 `{"password":"p","token":"t"}` 的正文导出后两值均为 `***` 且 `bodyRedacted:true`；binary 请求 `binaryBase64` 为空、`binaryOmitted:true`；`project.path` 不出现；urlencoded/formdata 敏感行打码。
97. 0.14.1 限域与保留：PATCH `retention.maxHistory=50` 后发 52 次请求，`GET /history` 只回 50 条；套件引用另一项目请求返回 400 `request_project_mismatch`；环境 secret 轮换后同幂等键返回 409；未知项目 `/evidence/report` 返回 404
98. 0.14.2 脱敏扩展：正文含 `{"message":"Bearer abc","privateKey":"pk-live","xml":"<password>x</password>"}` 时导出后均不出现原值且 `{{var}}` 保留；`$.token` 断言失败的 Markdown 报告中 expected/actual 均为 `***`
99. 0.14.2 升级与限域：0.14.0 写入的 `v2:` 指纹同键同请求仍 `idempotent:true`；`assets` 用工作区项目读取其他项目请求返回 404 `asset_project_mismatch`；`maxHistory:250` 注入 255 条后保留 250；schema v5 加载后 `schemaVersion:6`、有 `.v5.bak` 与默认 settings；HTML 报告含 `<table>` 与 `<pre>`；`docs/e2e/0.14.1.json` 可解析且截图/哈希与当前构建一致。
100. 0.14.3 脱敏边界：正文数组 `["tok-live-array"]`、嵌套 `privateKey.value`、带属性的 `<password x="1">...</password>`、CDATA 密码与 `tok-3` 导出后均不出现原值，`{{sk-live}}` 仍在；项目 `sensitiveHeaders: ["x-trace"]` 时 `/trace` 断言失败的报告与导出中 expected/actual 均为 `***`。
101. 0.14.3 作用域与幂等：`assets project=all` 的 get 与 `save historyId` 返回 400 `project_required`；无 scope 的 `/evidence/report` 返回 400；`v2:` 指纹在环境 rev 变化后同 key 返回 409；`export-workspace --help` exit 0，无项目 exit 2。
102. 0.14.4 路径与状态脱敏：Slack webhook 与 `/bot<id>:<token>/...` 导出后路径为 `***` 且不含 token；`<password value="...">` 与 `<password value="..."/>` 均不出现原值；`GET /state` 中敏感断言的 expected/actual 与失败详情同样为 `***`。
103. 0.14.4 作用域与旧动作：`history get` 不带项目返回 400，跨项目 404 `history_project_mismatch`；`send historyId` 跨项目同样 404；旧 `http_visual_test action=replay` 返回 400 `deprecated_action` 且不执行；删除被套件引用的用例后套件步骤 `enabled:false` 并在界面显示锁定说明。
104. 0.14.5 路径脱敏：普通 `/services/healthcheck`、`/v1/projects/01H8X9Y2Z3ABCDEF` 在 `/state` 与导出中原样保留；Slack webhook 仍为 `/services/***/***/***`，`/bot<id>:<token>` 为 `bot***`，`https://user:pass@example.com/path#access_token=secret` 的用户名/密码与片段为 `***`；模板 `#access_token={{token}}` 保留占位符。
105. 0.14.5 限域与复跑：带路径凭据的历史 `masked:true`，`POST /history/:id/replay` 返回 409 `replay_needs_saved_request` 且不发送；工具层 flow 引用其他项目请求返回 400 `request_project_mismatch`，flow save 无项目返回 400；test 的 `project=all` report 返回 400，其他项目的 run 报告返回 404 `run_project_mismatch`；`{type:"urlencoded",raw:"a=1&b=2"}` 工具调用发送 `a=1&b=2`。

106. 0.14.6 请求版本与模板：创建请求后读回 `rev` 与更新响应一致，用同一 `rev` 连续更新两次成功；URL `?api_key={{apiKey}}` 在 create/get/rename 后保持模板；提交 `?api_key=***` 返回 409 `masked_url_unresolved`。
107. 0.14.6 最终链路脱敏：`send` 带字面 token 时 `result.request.url`、失败 `failure.url`、`dryRun` 的 `request.url` 与 `response.redirects[].from/to` 均为 `***`；`send` 用其他项目 `requestId` 返回 404 `request_project_mismatch`；`http_visual_test` 同时给 case 与 suite 返回 400 `invalid_arguments`。

108. 0.14.7 发送限域：`send` 带其他项目 `requestId` 返回 404 `request_project_mismatch`；未传项目且工作区未登记时 `dryRun`/`send requestId` 返回 400 `project_required`；成功、失败、未跟随重定向与 `dryRun` 的最终 URL，以及 `Location` 与重定向 `from`/`to` 都打码，响应头按项目敏感名处理。
109. 0.14.7 版本与掩码：请求/用例/套件 `rev` reload 后保持，删用例 bump 套件 rev 并禁用步骤，陈旧 `baseRev` 与陈旧套件版本均返回 409；参数掩码无法还原返回 409 `masked_value_unresolved`；`http_visual_test` 同时给 case+suite 返回 400；`docs/e2e/0.14.7.json` 可解析且截图/哈希与当前构建一致。
110. 0.14.8 请求体预览：发送 body 含 `{{secret}}`（secret 变量）的请求，成功、断言失败与 `dryRun` 三种结果的 `request.bodyPreview` 都不含解析值且出现 `***`；网络失败同样。
111. 0.14.8 投影与输入：幂等复用命中时 `failure.url` 打码且不返回 raw history；`/workspace/export` 与 `/evidence/report` 不含 `accessToken`/`clientSecret`/`X-Amz-Signature` 原值，`bot123456:{{token}}` 保留；`assets` 保存 request 时 headers/params/variables 用对象传入仍能读回；`docs/e2e/0.14.8.json` 可解析且截图/哈希与当前构建一致。

112. 0.14.9 失败断言与编码预览：保存带 `Authorization` 断言的请求并发送，失败结果中 `failure.assertionFailures`、`details.failedAssertions`、`error.details.failedAssertions` 的 expected/actual 均为 `***`，摘要与 JSON 不含原值，也不含 `historyRequest`；urlencoded 预览的 secret 含 `+`/`/`/`=` 时，原文与 `%2B`/`%2F`/`%3D` 形式都不出现。
113. 0.14.9 分页与掩码回写：`pageToken`/`nextPageToken`/`continuationToken`/`syncToken` 在 URL、历史、`/state` 与导出中原样保留；case/suite/flow 的敏感断言公开为 `***`，PATCH 回写后 raw store 恢复原值；无法匹配的 `***` 返回 409 `masked_value_unresolved`；`docs/e2e/0.14.9.json` 可解析且截图/哈希与当前构建一致。

114. 0.14.10 重复断言回写：同一 `Authorization` 目标保存两条断言（`eq` / `contains`），公开投影 expected 均为 `***`；PATCH 回写后 raw store 分别恢复 `Bearer one`/`Bearer two`，`op` 也保持不变，不再把第二条写成第一条。
115. 0.14.10 短 secret 与游标：urlencoded 字段 `password={{shortSecret}}`（值 `a/b`）在成功、失败与 `dryRun` 预览中均为 `***`，不含 `a%2Fb`；`paginationToken` 与 `pageToken` 等一样在 URL、`/state` 与导出中保持原样；`docs/e2e/0.14.10.json` 可解析且截图/哈希与当前构建一致。

116. 0.14.11 删除重复断言：同一 `Authorization` 目标保存两条 `eq` 断言，公开投影均为 `***`；只提交第二条更新时返回 409 `masked_value_unresolved`，raw store 仍保留 `Bearer one`/`Bearer two`，不会把第二条写成第一条。
117. 0.14.11 发布一致性：`git hash-object src/host/routes.js` 与 `git rev-parse HEAD:src/host/routes.js` 相同；`/events` 在 `res.writeHead` 前加载 store，store 不可读时返回 503 而不是先写 200；`docs/e2e/0.14.11.json` 可解析且截图/哈希与当前构建一致。

118. 0.14.12 等长删除+新增：同一 `Authorization` 目标保存两条 `eq` 断言，公开投影均为 `***`；提交「保留第二条 + 新增 status 断言」时数组长度不变但目标序列变化，返回 409 `masked_value_unresolved`，raw store 仍保留 `Bearer one`/`Bearer two`。
119. 0.14.12 回归与证据：156 个测试（自动发现 157）、真实 E2E 12 项全通过；`docs/e2e/0.14.12.json` 可解析，bundle 269861 bytes / sha256 `cc9d4c44…`。

120. 0.14.13 删除后追加同目标：同一 `Authorization` 目标保存两条断言，公开投影均为 `***`；提交「保留第二条 + 新增 `Authorization` 断言（Bearer three）」后数组长度不变，但按稳定 `id` 还原为 `Bearer two`/`Bearer three`，不会继承被删的 `Bearer one`；再提交一条仍为 `***` 的新同目标断言返回 409 `masked_value_unresolved`。
121. 0.14.13 重排与 create：交换两条同目标断言顺序后 raw store 仍按 `id` 各自还原；`createRequest`/`createCase`/`createSuite`/`createFlow` 直接带无法还原的 `***` 断言返回 409；`docs/e2e/0.14.13.json` 可解析且截图/哈希与当前构建一致。
122. 0.14.14 改 target 不能继承 secret：保存 `Authorization eq Bearer retarget-secret`，公开 expected 为 `***`；把同一 `id` 的 header 改成 `X-Public`、expected 仍为 `***` 提交，返回 409 `masked_value_unresolved`，raw 仍是 `Authorization`/`Bearer retarget-secret`，列表、`/state` 与导出均无 secret。
123. 0.14.14 随机 id 与导出：两个内容相同的请求得到不同 `id`，且不等于 `expected` 指纹；修改 expected 后追加同 target 断言，两条 `id` 仍不同，掩码回写后 raw 为 `[Bearer three, Bearer one]`；`GET /workspace/export` 保留断言 `id`；`docs/e2e/0.14.14.json` 可解析且 bundle 269861 bytes / sha256 `eaeaf16e…`。

124. 0.14.15 旧库断言 id 迁移：从 0.14.12 store 删除两条 Authorization 断言的 id，重启宿主；首次读取补随机 `a_` id 并写回，原样 PATCH 返回 200，raw 恢复 `Bearer legacy-one`/`Bearer legacy-two`，再重启 id 不变。
125. 0.14.15 导出与只读：连续两次 `bin/export-workspace.mjs --out -` 输出 2049 bytes 且 digest `1b358647…`，id 与 store 一致；`history`/`flowRuns` 的无 id 快照不会触发 store 重写；`docs/e2e/0.14.15.json` 可解析且 bundle 269861 bytes / sha256 `c02fa4ee…`。

126. 0.14.16 锁内迁移：删除旧库两条 Authorization 断言的 id 并启动宿主；`loadStore` 在锁内补随机 `a_` id 并写回，并发 PATCH 返回 200、revision 不回退，导出与 raw store 的 id 一致；`.lock` 在完成后被清理。
127. 0.14.16 并发导出与 fail closed：两个 `bin/export-workspace.mjs --out -` 同时运行，输出字节一致且 id 都写入持久化 store；store 写回失败返回 503 `assertion_id_persist_failed`，不会返回只存在于内存的随机 id；`docs/e2e/0.14.16.json` 可解析且 bundle 269861 bytes / sha256 `d4c42f00…`。

128. 0.14.17 v1 迁移锁：准备只有 v1 store 的临时 `DSH_HOME`/`DSH_HTTP_VISUAL_DIR`，两个 `bin/export-workspace.mjs --out -` 并发运行；两者 exit 0、stdout 字节一致、store 只有一组请求、生成 `.v1.bak` 且不残留 `.lock`。
129. 0.14.17 stale lock 与 fail closed：把 `store.json.lock` 建成目录并设旧 mtime，CLI 导出应在约 5 秒后 exit 2 且 stderr 含「另一个进程写入」；删除锁目录后导出成功，断言 id 与持久化 store 一致。`docs/e2e/0.14.17.json` 可解析且 bundle 269861 bytes / sha256 `c56dcab6…`。

130. 0.14.18 悬空锁：把 `store.json.lock` 建成指向不存在目标的 symlink/junction；POST mutation 与 `bin/export-workspace.mjs --out -` 都应在约 5 秒内 fail closed（409 `store_busy` / exit 2），锁路径保留，不再永久自旋；删除后恢复。
131. 0.14.18 证据：`docs/e2e/0.14.18.json` 可解析，checks 16 项全为 true，bundle 269861 bytes / sha256 `dbca5880…`，E2E 记录的 cliDigest 与 host/legacy 结果一致。

132. 0.14.19 未知年龄锁：通过测试钩子让 `lstatSync` 抛 EACCES，同时锁路径是目录；async mutation 应在 deadline 后返回 409 `store_busy`，锁路径保留，不执行 unlink。
133. 0.14.19 证据：`docs/e2e/0.14.19.json` 可解析，checks 16 项全为 true，bundle 269861 bytes / sha256 `a234be6d…`，cliDigest `27ac1fbf…`。

134. 0.14.20 stale takeover：旧锁 mtime 超阈值且无存活 pid；在 `setLockBeforeTakeoverForTests` 暂停期间用新 token 替换锁，恢复后 takeover 应返回 409 并保留新 token；另测 release 的 ownership 检查后替换同样保留新锁。

135. 0.14.20 证据：`docs/e2e/0.14.20.json` 可解析，checks 22 项全为 true，bundle 269861 bytes / sha256 `4ac0a790…`，cliDigest `b545fff6…`。

136. 0.14.21 锁恢复：release 的 ownership 检查后把锁 rename 到隔离路径，或在 work 内移走锁；mutation 应返回 409 `store_busy`，且主路径与隔离副本都不存在，不能留下带存活 token 的锁。

137. 0.14.21 证据：`docs/e2e/0.14.21.json` 可解析，checks 35 项全为 true，bundle 269861 bytes / sha256 `859413f1…`，syncDeadDigest `9d9127c5…`，concurrentDigest `4526d1b7…`。

138. 0.14.22 restore 回主路径：release 在 ownership 检查后把锁 rename 到隔离路径，并在清理首轮读取副本时把带本进程 token 的副本 link 回主路径；release 必须第二轮扫描删除主路径，不能留下活锁。
139. 0.14.22 证据：`docs/e2e/0.14.22.json` 可解析，checks 23 项全为 true，bundle 269861 bytes / sha256 `31cd6d04…`，exportDigest `6160c4d7…`，concurrentDigest `d449f819…`。
140. 0.14.23 release 标记：lock 被 takeover 移走后 release 写入 `<lock>.released.<token>`；延迟 restore 必须删除隔离副本，不能把已结束 writer 的 token link 回主路径。
141. 0.14.23 证据：`docs/e2e/0.14.23.json` 可解析，checks 25 项全为 true，bundle 269861 bytes / sha256 `87222e13…`，exportDigest `68bd748a…`，concurrentDigest `3e75549c…`。

142. 0.14.24 提交保护锁：在 `setLockBeforeWriteRenameForTests` 中移走锁后，mutation 必须返回 409 `store_busy`，store revision 不增加；死 pid 的 `.lock.commit` 可被下一次写入回收；restore link 后另一进程写入的新锁必须保留，不能被清理删除。
143. 0.14.24 证据：`docs/e2e/0.14.24.json` 可解析，checks 27 项全为 true，bundle 269861 bytes / sha256 `d604ef2f…`，exportDigest `c7003482…`，cliDigest `ac6c4918…`。
144. 0.14.25 输出契约：`http_visual_send` 默认参数不再返回 `request.assertions: undefined`；`dryRun` 的 `callId`/`historyId` 为 null；`history project=all` 与分页 `next` 不再出现 undefined；用 DSH 的 lossless JSON 校验直接检查 8 个工具输出。
145. 0.14.25 证据：`docs/e2e/0.14.25.json` 可解析，checks 47 项全为 true，bundle 269861 bytes / sha256 `79eca298…`，`toolDefaultRequestAssertionsAbsent` 与 `toolDryRunRequestAssertionsAbsent` 为 true，`toolHistoryDryRunNotRecorded` 为 true。

146. 0.14.26 契约硬化：8 个工具 schema 只使用 DSH 支持的单 type 与精确匹配 `oneOf`；顶层 `undefined` 直接被拒绝；`__proto__` 作为普通自有键保留；`onRepair` 去重记录 `$.a:undefined` 与 `$.b[0]:NaN`；nullable `oneOf` 只接受 string 或 null、object 或 null。
147. 0.14.26 证据：`docs/e2e/0.14.26.json` 可解析，checks 22 项全为 true，bundle 269861 bytes / sha256 `e87f1ae3…`；工具默认发送、dryRun、select=body、断言失败、网络错误与 flow save/run 全部 lossless；全量 209 用例（自动发现 210）。

148. 0.14.27 宿主契约：`scripts/host-contract.mjs --check` 在真实 `@deepseek-ai/dsh-tools` 上复验 8 个工具 schema、7 个应拒绝写法和 8 个代表性输出；本地 `assertSupportedOutputSchema`/`validateOutput` 与夹具逐项一致；`publicSendResult` 不再输出 null 断言字段。
149. 0.14.27 证据：`docs/e2e/0.14.27.json` 可解析，checks 32 项全为 true，bundle 269861 bytes / sha256 `c37abf8b…`；契约 25 个，全量 212 用例（自动发现 213）；Windows/Linux 工作流见 `.github/workflows/ci.yml`。

150. 0.14.28 宿主夹具：`npm run test:fixture` 在无 DSH 环境逐字复验 8 个 accepted schema、19 个 rejected 写法与 15 个 values；`npm run test:host` 在真实 `@deepseek-ai/dsh-tools` 0.2.2-rc.5 上复验同一夹具；注册期 `assertSupportedOutputSchema`、`publicRunRequest`/`publicRun` 的 null 抑制由契约用例覆盖。
151. 0.14.28 证据：`docs/e2e/0.14.28.json` 可解析，checks 46 项全为 true，bundle 269861 bytes / sha256 `b640141d…`；契约 25 个，全量 212 用例（自动发现 213）；`scripts/e2e.mjs` 可重跑并生成同一结构的证据 JSON。

152. 0.14.29 投影与镜像边界：请求/历史/流程/运行/用例/套件投影在断言缺失时不再输出 `assertions:null`；契约测试用稀疏数组、跨 realm 对象与抛错 getter 校验本地镜像和宿主文案一致。

153. 0.14.29 证据：`docs/e2e/0.14.29.json` 可解析，checks 48 项全为 true，bundle 269861 bytes / sha256 `c8c1c2cf…`；契约 27 个，全量 214 用例（自动发现 215）；`scripts/e2e.mjs` 使用 repo-local 工作目录，递归扫描 store 中不存在 null 断言字段。

154. 0.14.30 断言失败投影：seed 一条 `error.assertionFailures:null` 的历史并构造 `publicHistoryError`，再检查 `publicHistory`、`publicFlow`、`publicRun`、`publicCase`、`publicSuite` 的顶层与步骤级输出，均不得出现 `assertionFailures:null`；非枚举键、symbol 键与抛错 getter 在严格/修复模式的行为由 `test/contract.test.mjs` 覆盖。

155. 0.14.30 证据：`docs/e2e/0.14.30.json` 可解析，checks 55 项全为 true，bundle 269861 bytes / sha256 `0d44cee5…`；契约 27 个，全量 214 用例（自动发现 215）；`npm run test:fixture` 复验 8/19/18，`npm run e2e` 使用隔离 profile 生成同结构证据。

156. 0.14.31 数组与 E2E 安全：额外/非枚举/symbol 键、索引 getter 与 null 原型数组在 `sanitizeOutput`/assertLossless 中按对象同款规则处理；`scripts/e2e-safety.mjs` 拒绝未标记非空目录、根目录、home 与仓库，继承的 `DSH_HOME` 不再被使用或清理。

157. 0.14.31 证据：`docs/e2e/0.14.31.json` 由 runner 原样生成，checks 64 项全为 true，bundle 269861 bytes / sha256 `4097e820…`；契约 28 个，全量 215 用例（自动发现 216）；`npm run test:fixture` 复验 8/19/23，真实宿主同。

158. 0.14.32 证据：`docs/e2e/0.14.32.json` 由 runner 原样生成，checks 64 项全为 true，bundle 269861 bytes / sha256 `d0db0db6…`；契约 28 个，全量 215 用例（自动发现 216）；`npm run test:fixture` 复验 8/19/30，真实宿主同；自定义 flatMap 函数按宿主帧展开，畸形帧 node 按宿主规则上抛到数组帧，严格模式接受跨 realm 普通数组，Proxy 的 length/getPrototypeOf/flatMap 与对象 ownKeys trap 都不再泄漏原始 Error。
