# 接口台 · DSH 插件市场文案

> 给 agent 用的 HTTP 接口台：保存、发送、断言、流程串联，并把 agent 的每次调用实时投到 DSH 右侧栏，作为可核对的执行证据。

![接口台图标](marketplace-icon.png)

## 一句话

Agent 调过的接口，留下来了、看得见、能复跑。

## 它解决什么问题

Agent 用 curl 调接口，结果只留在对话里：看不到请求长什么样、断言有没有过、失败是哪一步，也没法把这次调用变成下一次还能用的资产。接口台把接口测试变成 agent 和开发者共用的一层工作区：

- **保存**：请求、环境变量、断言和提取规则都落到项目里，不是一次性命令。
- **验证**：每次发送都带状态码、耗时、响应体和断言结果；失败会明确停在哪一步。
- **串联**：把多个请求编成流程，上一步提取的变量自动回填下一步，支持 Cookie 自动传递、步骤超时/重试/失败停止和运行历史。
- **看见**：agent 每次调用时，DSH 右侧栏自动打开「实时接口」，按时间线显示请求、流程和运行状态。这是 agent 实际工作的证据，不是事后截图。

## 截图

### 右侧栏：agent 调用的实时证据

![0.14 证据历史、脱敏详情与正文样本](marketplace-live-0140.png)

截图为 0.14.0 的面板：历史页签切到「全部会话」，详情抽屉里的 X-Trace 与 Authorization 已显示为 ***，页脚标明正文样本与脱敏；它把「看见了什么」继续推到「能再跑一次」：历史筛选由服务端按关键词、`callId`、`requestId` 和会话执行，点行打开详情抽屉，查看请求/响应头与正文、断言 expected/actual、错误和证据 id；抽屉里的「复跑这条请求」优先复用已保存请求；请求被删且快照不含打码值时用快照复跑，快照含 `***` 时直接返回 409 并提示改用已保存请求，不再静默发出占位凭据。0.12.1 起状态与耗时断言分别校验自己的操作符，5xx 只有在存在通过的状态断言时才算预期失败。0.12.2 起详情还会显示本次使用的环境、变量与「快照含脱敏值」；「保存为请求」会把这条历史链到新请求，之后再点复跑就走已保存请求；环境被删除或变更（且用过密钥）时复跑返回 409 并说明原因。复制证据或一键导出 JSON 仍在抽屉与标题栏里。实时页签仍把「正在发生什么」和「结果是否可信」放在一起：live pill 显示连接中/实时连接/重连/轮询/离线；有调用时「当前」条显示第几步、方法、名称和逐秒耗时。成功请求为绿色，失败请求为红色并直接显示原因（例如 `connect ECONNREFUSED 127.0.0.1:18099`、`断言未通过 (0/1)`）。预期内的 4xx（例如用 404 断言「不存在」）显示 amber「404 · 预期失败」，不再和真正的失败混在一起。直连请求节点带短 `callId` 与 `historyId`，可以和工具返回、历史条目对上同一次调用；流程运行在写入失败时标「未落库」；断言显示通过数/总数，失败原因最多两行并可复制。面板默认只看当前会话，也可以切到「全部会话」核对子智能体的调用；「清空」会同时清理宿主内存里的实时事件，并在 8 秒内可撤销。

![当前调用条：正在跑的慢接口](marketplace-live-0130-active.png)

「当前」条显示正在执行的步骤和逐秒耗时；上例是运行中的 10 秒慢接口（截图时 422 ms），完成后节点记录约 10.0 s。

第一张截图截于 0.14.0 面板的「全部会话」历史与脱敏详情（`docs/marketplace-live-0140.png`，863×851，101810 bytes，sha256 `eb903c6d48b2d6ad98dcff9a6b23b8236d8b7017ac6014fdd4b04a1830ff4702`）；第二张「当前」条沿用 0.13.0 的实时页视觉（`docs/marketplace-live-0130-active.png`，863×851，25914 bytes，sha256 `216271558674a7d67f85a2c663a54a700df039c3e76f5cab2b090db85e34c9fd`），0.14.0 的实时页与 0.13.0 相同。当前发布包内的 client.js 为 269861 bytes / sha256 `d0db0db6001468fe43713318f6cdeffb9852100f0b6a2a41362981f76972bd89`。0.14.23 起 release 在锁被移走或误移他人锁时写 `.released.<token>` 标记，restore 在 link 前后都拒绝已释放 token，延迟 restore 不再留下永久活锁；`saveStore` 在锁已丢失时直接 409，不再重取锁覆盖新 revision；已提交的写入不再因锁被接管误报失败。0.14.24 起 assert 与最终 rename 由 `.lock.commit` 提交保护锁串行化，旧 writer 被 stale takeover 接管后不能再用旧 draft 覆盖新 revision；guard 自身 stale 可回收，2 秒超时返回 409 `store_busy`；restore 在 link 后复核 inode/dev，不再误删另一进程新建的活锁。0.14.25 起 send 的默认输出与 dryRun 不再返回显式的 `request.assertions: undefined`，工具输出在注册边界统一做无损序列化检查；dryRun 的 `callId`/`historyId` 与 history 的 `projectId`/`next` 允许 null，默认发送、`select=body`/`headers` 与 dryRun 都恢复可用。0.14.26 起 8 个工具 schema 进一步限制在 DSH 支持的单 type + 精确匹配 oneOf 子集内，可空字段不再用 type 数组；sanitizeOutput 拒绝顶层 undefined，__proto__ 作为普通自有键保留，生产模式的修复按路径去重后打印一条告警。0.14.27 起本地 schema 镜像与真实 DSH 宿主对齐：拒绝 type+oneOf、单分支 oneOf、错位 properties/items 与缺 type/oneOf 的约束节点，`const` 按 JSON 深比较校验；`test/fixtures/dsh-schema-contract.json` 记录 8 个可接受 schema、7 个应拒绝写法与 8 个代表性输出，`npm run test:host` 在真实宿主上复验，`publicSendResult` 也不再输出 null 断言字段。0.14.28 起本地 schema 镜像与宿主逐字一致：required、enum、const、description/title/default/examples 注解、循环引用与错位 properties/items 均按真实规则和文案拒绝，注册期真正执行 assertSupportedOutputSchema，publicRunRequest/publicRun 抑制 null 断言；夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表值，npm run test:fixture 无需 DSH 并在双平台 CI 执行，scripts/ 与夹具随包发布，scripts/e2e.mjs（46 项检查）可重跑。0.14.29 起七个公开投影在断言缺失时删除 `assertions`，store 与工具结果不再出现 null 断言；本地镜像补齐跨 realm 对象、稀疏数组与抛错 getter 边界；提交的 `scripts/e2e.mjs` 去掉作者路径，支持 `DSH_BIN`/`DSH_TOOLS_ENTRY`、`--keep` 与 repo-local 工作目录，递归扫描 raw store 并新增 flow save/step 检查（48 项）；`test/` 与 `build.mjs` 随包发布，安装包内可运行 `npm test`。0.14.30 起 `assertionFailures` 也纳入公开投影清理（含 history error 与 details），不再输出 null；本地镜像把非枚举键与 symbol 键判为有损，抛错 getter 包装为 `invalid_tool_output`，校验兜底文案按 object/array/普通值对齐宿主；宿主夹具扩到 8 accepted / 19 rejected / 18 values，`scripts/e2e.mjs` 改用工作目录内隔离 profile 并新增 host 计数 0→1、plain-object 与 finalStoreBytes 检查（55 项）。0.14.31 起数组分支补齐额外/非枚举/symbol 键、索引 getter 与 null 原型的 lossless 处理；E2E 只使用工作目录内隔离的 `DSH_HOME`，新增工作目录安全守卫与 host/tool store 字节和计数断言，`--evidence` 让提交的 manifest 成为 runner 原样输出（64 项）。0.14.32 起数组严格模式接受跨 realm 原生数组、仍拒绝 null/外来原型，抛错 length getter 与对象 `ownKeys` trap 包装为 `invalid_tool_output`；数组 items 改用 `value.flatMap` 展开以对齐宿主，`getPrototypeOf`/`flatMap` trap 与宿主同文案；帧 node 畸形的自定义 flatMap 输出按宿主规则上抛到数组帧（原始值 node 报 dense、非法 type node 报通用 lossless）；夹具与契约分别扩到 30 values / 28 个，新增自定义 flatMap 函数与畸形帧 node 用例。0.14.22 起 release 的清理扫描最多 4 轮，主路径与隔离副本都按本进程 token 删除，restore 回主路径的锁也会被清掉；writeAtomic 的 rename 与锁归属检查在同一同步 turn，rename 后再次确认；heartbeat 从偏移 0 写回。0.14.1/0.14.2/0.14.3 在 0.14.0 的同一面板上补了导出/报告/运行的隐私与限域：正文敏感键、数组/嵌套值、camelCase 私钥、JSON 中的 Bearer、带属性与 CDATA 的 XML 密码标签、裸 token 打码，binary 省略；项目 retention 即时生效，套件项目归属校验，环境轮换后的幂等冲突，0.14.0 的 `v2:` 指纹继续兼容。0.14.3 起报告与导出按项目 `sensitiveHeaders` 打码自定义头断言，`assets` 与 `history get` 无明确项目时不再跨项目读写。0.14.4 起 URL 路径凭据（Slack webhook、bot token）、XML 属性与自闭合密码标签也在 `/state`、报告与导出中打码，历史断言的 expected/actual 同样按项目敏感名打码。0.14.5 起路径脱敏只命中真实凭据段：`/services/healthcheck`、`/v1/projects/<id>` 等普通资源路径保持可读；URL 用户名/密码与 `#access_token=` 片段也打码，路径打码的历史会标记 `masked=true` 并拒绝复跑，更新请求时仍可还原原始 URL。0.14.6 起路径 token 只按整段匹配，`task-management`/`sk-learn` 这类普通单词不再误伤；请求 `rev` 读回后保持，`send requestId` 校验项目归属，掩码 URL 无法还原返回 409 `masked_url_unresolved`，最终请求 URL、失败 URL、重定向与 `dryRun` URL 都在引擎层打码。0.14.7 起 `send` 带 `requestId` 或 `dryRun` 必须解析到明确项目，项目外请求返回 404 `request_project_mismatch`；最终 URL、失败 URL、重定向 `from`/`to`、未跟随的 `Location` 与响应头统一打码，历史 params/variables 与 redirects 同步投影。请求/用例/套件的 `rev` 在 reload 后保持，删用例会 bump 套件 `rev`，陈旧 `baseRev` 返回 409；URL 或参数掩码无法精确还原时分别返回 `masked_url_unresolved`/`masked_value_unresolved`。同一构建上真实跑过工具与导出链路：`send` 的 `dryRun` 不发送、同一 `idempotencyKey` 第二次返回 `idempotent: true` 且不重复请求、`http_visual_history get` 返回 `bodySha256`/`requestFingerprint`、`send historyId` 复跑受 `select:summary` 预算约束、`assets save historyId` 直接建请求、`/evidence/report` 输出 Markdown/HTML、`/workspace/export` 两次导出字节一致且不含 secret。可重跑的命令与证据清单见 `docs/TESTING.md` 手工清单 92–99 与 `docs/e2e/0.14.2.json`、`docs/e2e/0.14.3.json`、`docs/e2e/0.14.4.json`、`docs/e2e/0.14.5.json`、`docs/e2e/0.14.6.json`、`docs/e2e/0.14.7.json`、`docs/e2e/0.14.8.json`、`docs/e2e/0.14.9.json`、`docs/e2e/0.14.10.json`、`docs/e2e/0.14.11.json`、`docs/e2e/0.14.12.json`、`docs/e2e/0.14.13.json`、`docs/e2e/0.14.14.json`、`docs/e2e/0.14.15.json`、`docs/e2e/0.14.16.json`、`docs/e2e/0.14.17.json`、`docs/e2e/0.14.18.json`、`docs/e2e/0.14.19.json`、`docs/e2e/0.14.20.json`、`docs/e2e/0.14.21.json`、`docs/e2e/0.14.22.json`、`docs/e2e/0.14.23.json`、`docs/e2e/0.14.24.json`、`docs/e2e/0.14.25.json`、`docs/e2e/0.14.26.json`、`docs/e2e/0.14.27.json`、`docs/e2e/0.14.28.json`、`docs/e2e/0.14.29.json`、`docs/e2e/0.14.30.json`、`docs/e2e/0.14.31.json`（更早的清单在 `docs/e2e/0.14.0.json`、`docs/e2e/0.14.1.json`）；手工清单 100–101 对应 0.14.3，102–103 对应 0.14.4，104–105 对应 0.14.5，106–107 对应 0.14.6，108–109 对应 0.14.7，110–111 对应 0.14.8，112–113 对应 0.14.9，114–115 对应 0.14.10，116–117 对应 0.14.11，118–119 对应 0.14.12，120–121 对应 0.14.13，122–123 对应 0.14.14，124–125 对应 0.14.15，126–127 对应 0.14.16，128–129 对应 0.14.17，130–131 对应 0.14.18，132–133 对应 0.14.19，134–135 对应 0.14.20，136–137 对应 0.14.21，138–139 对应 0.14.22，140–141 对应 0.14.23，142–143 对应 0.14.24。0.14.8 起三条请求体预览（`dryRun`/成功/网络失败）都会把解析出的 secret 变量替换为 `***`；幂等复用返回投影后的 request 与打码的 `failure.url`，历史落盘顶层 URL 改用已脱敏的 `historyRequest.url`；请求/运行/用例/套件/流程的断言 expected/actual 统一投影，敏感 query 名改后缀匹配，`bot<id>:{{token}}` 占位符保留，`assets` 的 request 输入会先规范化对象形式的 headers/params/variables。0.14.9 起 `send` 结果、失败断言、`details.failedAssertions` 与 `error.details.failedAssertions` 的 expected/actual 都按项目敏感名打码，内部 `historyRequest` 不再外泄；urlencoded 预览覆盖原始值与 `encodeURIComponent`/`URLSearchParams` 编码变体；分页游标名不再误判为秘密；掩码断言回写可精确还原，无法匹配返回 409 `masked_value_unresolved`。0.14.10 起重复断言按数组位置与 `op` 还原，短 secret 的编码形式也打码，`paginationToken` 保持可读。0.14.11 起删除同目标重复断言中的一条不再把剩余断言恢复成被删条目的值，而是返回 409 `masked_value_unresolved`；发布包与 git HEAD 的 `/events` 修复一致。0.14.12 起等长删除一条重复断言并新增另一条断言时，完整目标序列已变化，不再按旧索引把被删值写进剩余断言；只有唯一 target 能匹配时才还原，否则返回 409 `masked_value_unresolved`。0.14.13 起每条断言带稳定 `id`，按 `id` 优先还原，删除后追加同目标、重排重复目标或 `create*` 路径里的无法还原 `***` 都按 409 处理。0.14.14 起断言 `id` 改为随机生成、不再由 `expected` 派生，公开投影不能用于离线枚举低熵 secret；按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 返回 409 `masked_value_unresolved`，任何带 `id` 的未还原 `***` 与 create 路径都 fail closed，工作区导出保留 `id`。0.14.15 起旧库缺失的断言 `id` 在首次加载时补随机 `id` 并写回存储，后续保存、重启与 CLI 导出使用同一组 `id`。0.14.16 起旧库断言 `id` 的首次写回在跨进程 store 锁内完成：先取锁并在锁内重新读取，仍缺 id 才写回，并发 PATCH 与另一个 CLI 导出不会被覆盖或回退 revision；写回失败返回 503 `assertion_id_persist_failed`。0.14.17 起 v1 legacy store 迁移也在同一把锁内完成，锁内重新检查正式 store，迁移或写盘失败返回 503 `legacy_migration_failed`，不再返回空库；stale lock 无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁按占用处理，异步 mutation 与同步 CLI 都在约 5 秒后 fail closed，不再永久自旋。0.14.19 起锁年龄未知（lstat 失败）不再按 stale 删除，只在有限年龄超过阈值时 unlink；未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核；release 也只删除 token 仍属于自己的锁。0.14.21 起 release 清理被 takeover 移走的自身隔离副本，保存前重新确认锁归属，锁被接管时返回 409。

![右侧栏在 DSH 会话中的位置](marketplace-live.png)

上图是面板在 DSH 原生右侧栏中的位置；会话标题栏的「实时接口」按钮可以在收起后重新打开它。

### 请求工作区

![请求工作区](marketplace-requests.png)

请求、参数、请求头、正文、认证、变量和断言都在一个页面；发送后即时看到状态码、耗时、大小与断言通过数。

### 流程编排

![流程编排](marketplace-flow.png)

每一步引用一个已保存请求，可设置间隔、超时、TLS/重定向、固定次数重试、变量提取、断言和失败停止；一次运行共享内存 Cookie jar，登录步骤的 Cookie 会自动带到后续请求。流程运行历史保留每一步的状态、尝试次数和耗时，便于回放问题。

### 运行报告

![运行报告](marketplace-report.png)

按流程/用例/套件查看最近运行，和基线对比通过数、新增失败、已修复、耗时变化；取消和未运行的步骤不会被误算成失败。

## Agent 工具

插件向 agent 提供八个共用同一条发送链路的工具：

| 工具 | 用途 |
| --- | --- |
| `http_visual_context` | 读取项目摘要、资产计数、命名约定、最近变更与失败 |
| `http_visual_list` | 按项目/关键词/标签列出已保存接口 |
| `http_visual_save` | 保存或更新接口（请求、断言、用途、预期） |
| `http_visual_send` | 发送请求，支持环境变量、断言、保存 |
| `http_visual_flow` | 保存/运行多步骤流程，支持提取变量与失败停止 |
| `http_visual_test` | 运行用例/套件并读取报告；资产增删改查见 `http_visual_assets` |
| `http_visual_history` | 只读证据：get/list/session，带响应指纹、字节数与工具溯源；不发送、不写库、不发 live |
| `http_visual_assets` | 请求/用例/套件的 list/get/save/update/delete/promote；删除需要 confirm |

流程步骤支持 `requestId` 或内联 `request` 对象：内联对象会按 key、名称或 method+url 复用已有请求，没有则自动保存，不会静默丢步骤。

## 安装

在 DSH 内置市场 dshmarket 安装「接口台」，或：

```bash
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.32.tgz
```

安装后重启 DSH。插件页面在左侧「接口台」，实时面板在会话右侧栏，也会在 agent 调用时自动打开。0.8.1 起，首次在新工作区调用 `http_visual_context` 会自动登记项目。0.8.2 起，断言失败会同时反映在工具返回值（`ok=false` / `assertion_failed`）与右侧栏红色节点；环境 secret 读取打码，敏感响应头仍可用于流程变量。0.9.0 起，流程跨步骤共享 Cookie，步骤可设超时/重试/TLS/重定向；`send` 只返回一份结果，`flow` 默认不返回正文；右侧栏显示连接状态、当前调用耗时，清空后可撤销。0.10.0 起，工具返回与历史都带 `callId`/`historyId`，`verdict` 与 HTTP 状态分开：断言 404 的用例算通过并显示 amber「404 · 预期失败」；`send` 支持对象 body；写路由要求插件请求头且默认只接受本机 Host。0.11.0 起，右侧栏可切「历史」并按 `callId`/`requestId`/会话筛选，点行打开证据详情抽屉，或导出当前范围的 JSON；全页与右侧栏共用一条 SSE，断线指数退避重连；store 改为异步原子写，8MB 软上限裁剪最旧证据，16MB 硬上限拒绝写入。0.12.0 起，打开插件页会按当前会话工作区自动登记并选中项目，不需要先手填路径；历史支持服务端关键词搜索与「复跑这条请求」（已保存请求优先，缺失时用快照）；未知断言操作符、非法 bodyType 等直接返回 `invalid_arguments`，`send` 顶层补 `verdict`/`httpOk`/`expectedHttpFailure`/`details`；store 读失败或 schema 过高返回 503 并保留原文件，锁带 token 与心跳，硬上限可下探证据地板。0.12.1 起，status/time 断言按类型校验操作符，非 2xx 只有在存在通过的状态断言时才算预期失败；含打码值的快照复跑返回 409，不再静默发送 `***`；`send` 摘要正文 2000、store 配额按实际写盘字节计算。0.12.2 起，调用失败时 `send` 摘要直接给出失败码、HTTP 状态与正文预览，面板失败节点同样直接显示状态和错误；历史记录环境/变量/脱敏标记，复跑沿用记录环境，环境删除或变更返回 409；「保存为请求」会把历史链到新请求；body wrapper 支持 form/urlencoded/formdata/binaryBase64；`http_visual_test` 可创建与维护用例/套件；SSE 支持 Last-Event-ID 重放与 resync。0.12.3 起，原始模板仍含打码值的历史「保存为请求」会返回 409 `promote_masked_snapshot`，不再生成会复跑 `***` 的请求；环境变更后的复跑可用 `confirm` 显式继续；`http_visual_test` 可列 history/cases/suites，删除资产必须 `confirm: true`，`save_case` 必须有 requestId；未知 type 的对象按普通 JSON，urlencoded 字符串会解析成表单行。0.12.4 起，历史快照在写入时就会打码字面 Authorization/query/auth 且保留 `{{var}}`，已保存请求模板仍保留原值以便复跑；跨项目 requestId 建用例返回 400，禁用步骤不再占运行计数。0.13.0 起，agent 可以只读 `http_visual_history` 回查证据再用 `http_visual_assets promote` 变成可复用请求；`send` 支持 dryRun、select/fields 投影与幂等键，重复调用不会重复发送；证据抽屉可复制 bug 报告，链到请求的历史可直接建用例。0.14.0 起，会话证据可导出 Markdown/自包含 HTML 报告（含失败断言、基线对比与复现命令），项目可导出确定性 JSON 工作区包供 git 与 CI 使用；agent 可用 `send historyId` 复跑证据、用 `assets save historyId` 从证据建请求；项目 `settings` 可 PATCH 并真正控制正文捕获与敏感头，套件步骤必须有唯一目标，删除被引用请求返回 409。0.14.1 起，工作区导出打码正文敏感键、脱敏表单行并省略 binary，报告打码响应正文与断言值，项目 retention 立即生效，套件保存/运行都会校验请求与用例的项目归属，删除项目会级联清理用例与套件。0.14.2 起脱敏覆盖 camelCase 私钥键、JSON 字符串中的 Bearer、XML 密码标签与裸 token，`assets` 的读写删提升校验项目归属，删用例禁用所有受影响步骤，`v2:` 幂等指纹继续兼容，项目 `maxHistory` 不再被 200 截断。0.14.3 起脱敏覆盖数组/嵌套对象、带属性与 CDATA 的 XML 密码标签与短 token，报告与工作区导出按项目 `sensitiveHeaders` 打码断言 expected/actual；`assets` 的读写删与证据提升在无明确项目时返回 400 `project_required`，`history get` 校验项目归属，0.14.0 `v2:` 指纹在环境 rev 变化后返回 409。0.14.4 起 URL 路径凭据（Slack webhook、bot token）、XML 属性与自闭合密码标签在 `/state`、报告与导出中打码，历史断言的 expected/actual 与失败详情也按项目敏感名打码；`send historyId` 跨项目返回 404，旧 `http_visual_test` action 不再执行。0.14.5 起路径脱敏只命中真实凭据段，普通资源路径、URL 用户名/密码与 fragment 各有明确规则；路径打码历史会拒绝复跑，flow/test 也必须解析到明确项目。0.14.6 起路径 token 只按整段匹配，普通单词不再误伤；请求 rev 读回后保持，`send requestId` 校验项目归属，掩码 URL 无法还原返回 409 `masked_url_unresolved`，最终请求 URL、失败 URL、重定向与 `dryRun` URL 都在返回前打码。0.14.7 起 `send requestId`/`dryRun` 也要求明确项目，最终/失败/重定向/`Location`/`dryRun` URL 与响应头统一打码，历史 params/variables 与 redirects 同步投影；请求/用例/套件 `rev` 持久化，删用例 bump 套件 rev，陈旧 `baseRev` 返回 409；掩码 URL/参数无法还原时分别返回 `masked_url_unresolved`/`masked_value_unresolved`。0.14.8 起请求体预览不再泄漏解析后的 secret 变量（`dryRun`/成功/网络失败三条路径），幂等复用与历史落盘 URL、断言 expected/actual、敏感 query 名与 `bot<id>:{{token}}` 占位符都按同一套脱敏规则处理，`assets` 的对象形式输入不再被静默丢弃。0.14.9 起 `send` 结果、失败断言、资产与运行投影的 expected/actual 都按项目敏感名打码，`error.details.failedAssertions` 与内部 `historyRequest` 不再外泄；urlencoded 预览同时覆盖原始值与 `encodeURIComponent`/`URLSearchParams` 编码变体；分页游标名不再误判为秘密；掩码断言回写可精确还原，无法匹配返回 409 `masked_value_unresolved`。0.14.10 起重复断言按数组位置与 `op` 还原，短 secret 编码也打码，`paginationToken` 保持可读；0.14.11 起删除重复目标断言返回 409，不再串值，发布包与 HEAD 一致。0.14.12 起等长的「删除一条 + 新增一条」也按完整目标序列判断，重复目标保留 `***` 并返回 409，不再把被删值写回。0.14.13 起断言带稳定 `id`，按 `id` 还原，删除后追加同目标、重排与 create 路径都采用同一套规则。0.14.14 起断言 `id` 改为随机生成、不再由 `expected` 派生，公开投影不能用于离线枚举低熵 secret；按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 返回 409 `masked_value_unresolved`，任何带 `id` 的未还原 `***` 与 create 路径都 fail closed，工作区导出保留 `id`。0.14.15 起旧库缺失断言 `id` 在首次加载时补随机 `id` 并写回，后续保存、重启与 CLI 导出稳定。0.14.16 起旧库缺失断言 `id` 的首次写回在跨进程 store 锁内完成，锁内重新读取后再写，写回失败返回 503 `assertion_id_persist_failed`，不再返回只存在于内存的随机 id。0.14.17 起 v1 legacy store 迁移也走同一把锁，锁内重新检查正式 store；迁移或写盘失败返回 503 `legacy_migration_failed`，不再返回空库；stale lock 无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁按占用处理，异步 mutation 与同步 CLI 都在约 5 秒后 fail closed，不再永久自旋。0.14.19 起锁年龄未知（lstat 失败）不再按 stale 删除，只在有限年龄超过阈值时 unlink；未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核；release 也只删除 token 仍属于自己的锁。0.14.21 起 release 清理被 takeover 移走的自身隔离副本，保存前重新确认锁归属，锁被接管时返回 409。

## 安全与隐私

- **网络默认只允许回环**：127.0.0.0/8、localhost、::1 可直接访问，方便本地联调。
- **默认拒绝内网与元数据地址**：RFC1918、169.254.169.254、CGNAT、IPv6 ULA/link-local 以及 IPv4 映射的 IPv6（如 `::ffff:169.254.169.254`）默认返回 `private_network_blocked`。确需访问时宿主需设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1`，请求再显式传 `allowPrivateNetwork: true`；仅传 true 而宿主未开时仍只允许回环，设为 `false` 连回环也会拒绝。策略解析出的地址固定用于连接以防 DNS 重绑定，重定向的每一跳都会重新校验。
- **实时面板只发元数据**：方法、脱敏后的 URL、状态码、耗时、断言通过数/总数和失败原因；不发送请求/响应正文。URL query 中疑似密钥的值会脱敏。
- **写接口只对本机开放**：POST/PATCH/DELETE 需要 `x-dsh-http-visual: 1` 请求头，Host 默认只接受 `127.0.0.1` / `localhost` / `::1`；局域网访问需宿主显式设置 `DSH_HTTP_VISUAL_ALLOWED_HOSTS`。
- **数据留在本机**：项目、历史、报告和流程运行都写入本机 DSH profile 的数据目录，不上传云端。
- **不替代鉴权**：环境变量和 secret 变量由本机保存；插件不会替你刷新 OAuth token。

## 适用与不适用

适合：REST/JSON 接口的保存与回归、agent 端到端调用留证、多步骤业务链路、失败定位。

暂不覆盖：GraphQL 专用编辑器、WebSocket/SSE 长连接、gRPC、完整的 OAuth2 授权码流程、浏览器级 UI 测试。

## English blurb

**API Bench for DSH** — an HTTP request workbench built for agents. Save requests, environments, assertions and reusable flows; let agents call them; watch every call appear in the DSH right sidebar as live execution evidence. Metadata only in the live feed, loopback-only network by default, and no request bodies in the activity panel.

---

版本 0.14.32 · 测试 215 项 · 客户端 bundle 269861 bytes
