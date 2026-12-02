# 接口台 · dsh-http-request-visual

DeepSeek Harness 的可视化 HTTP 接口测试台。把「每轮对话里重写的 curl」变成磁盘上带名字的接口：按工作区分空间、按环境取变量、结果可视化、多接口按顺序串成流程跑；每次运行都有逐步时间线，可回看最近运行。agent 与人共用同一条发送链路。

> 不是 Postman 的替代品，而是 agent 开发期的接口工作台：人看得到 agent 调了什么，agent 用得上人存好的接口。

> 仓库：[`xinyangGL/dsh-http-request-visual`](https://github.com/xinyangGL/dsh-http-request-visual) · 使用指南：[docs/USAGE.md](docs/USAGE.md) · 更新日志：[CHANGELOG.md](CHANGELOG.md) · 反馈：[Issues](https://github.com/xinyangGL/dsh-http-request-visual/issues)
>
> 适配 DSH **>= 0.2.2-rc.5**（桌面版 **0.2.2-rc.5** 实测） · Windows 全量验证，Linux CI 覆盖夹具与契约 · [环境要求](#环境要求与兼容性)

## 界面

![实时接口：脱敏证据与正文样本](docs/marketplace-live-0140.png)

![请求工作区](docs/marketplace-requests.png)

完整市场文案、截图与安全边界见 [docs/MARKETPLACE.md](docs/MARKETPLACE.md)。

## 环境要求与兼容性

| 项目 | 要求 |
| --- | --- |
| DSH | **>= 0.2.2-rc.5**（`package.json` 的 `engines.dsh`）；当前在桌面版 **0.2.2-rc.5**（内置 `@deepseek-ai/dsh` 0.2.2-rc.5）通过全量验证 |
| 开发 / CI | Node.js 22；宿主半只用 Node 内置模块，无运行时依赖 |
| 平台 | Windows 11 跑单测与 E2E；Linux CI 跑夹具与契约 |
| 网络 | 仅 `http(s)`；默认只放行回环地址，内网需宿主设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` 且请求带 `allowPrivateNetwork` |
| 写入 | 面板写操作要求插件请求头并默认只接受本机 Host；secret 在界面、工具输出、历史与导出中显示为 `***` |

> 低于 0.2.2-rc.5 的 DSH 缺少本插件依赖的插件加载与工具契约，不保证可用。升级 DSH 后如遇注册或返回结构问题，请附 DSH 版本与复现步骤开 [Issue](https://github.com/xinyangGL/dsh-http-request-visual/issues)。

## 安装

### 方式一：DSH 内置市场（dshmarket）

条目上架后，在 DSH 内置市场（dshmarket）搜索「接口台」或 `dsh-http-request-visual` 一键安装；装完重启应用。

### 方式二：GitHub Release 包（无需 clone）

从 [Releases](https://github.com/xinyangGL/dsh-http-request-visual/releases) 下载 `dsh-http-request-visual-0.14.32.tgz`，再以绝对路径安装：

```bash
# dsh-http-request-visual-0.14.32.tgz 已下载到本地
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.32.tgz
```

### 方式三：clone 后 link（开发）

```bash
git clone https://github.com/xinyangGL/dsh-http-request-visual.git
dsh plugin --profile desktop add link:/absolute/path/to/dsh-http-request-visual
```

### 方式四：本地打包

```bash
npm pack
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.32.tgz
```

安装后重启 DeepSeek Harness，侧边栏出现「接口台」。

<details>
<summary>0.14.x 版本兼容性要点（完整变更见 CHANGELOG）</summary>

0.14.25 起工具输出在注册边界统一做无损序列化检查：send 默认/`select=body`/`select=headers` 与 `dryRun` 不再返回显式 undefined，`dryRun` 的 `callId`/`historyId` 与 history 的 `projectId`/`next` 允许 null。0.14.26 起契约进一步收紧：8 个工具 schema 限制在 DSH 支持的单 type + 精确匹配 oneOf 子集内，顶层 undefined 直接拒绝，`__proto__` 作为普通自有键保留，生产模式的修复按路径去重后打印告警；新增 22 个契约用例（209/210）。0.14.27 起本地 schema 镜像与真实 DSH 宿主对齐：拒绝 type+oneOf、单分支 oneOf、错位 properties/items 与无 type/oneOf 的约束节点，`const` 按深比较校验；新增宿主夹具与 `npm run test:host`；Windows CI 校验测试、夹具、冒烟与 client.js 无漂移，Linux CI 校验夹具与契约测试，配置仓库变量 `DSH_TOOLS_ENTRY` 后还会跑真实宿主校验。0.14.28 起本地 schema 镜像与宿主逐字对齐：required/enum/const/注解/循环引用与错位约束都按真实规则和文案拒绝，注册期真正执行 `assertSupportedOutputSchema`，publicRunRequest/publicRun 抑制 null 断言；宿主夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表值，`npm run test:fixture` 无需 DSH 并在 Windows/Linux CI 执行，`scripts/` 与夹具随包发布，`scripts/e2e.mjs`（46 项检查）可重跑。0.14.29 起七个公开投影在断言缺失时不再输出 `assertions:null`；本地镜像补齐跨 realm 对象、稀疏数组与抛错 getter 边界；`scripts/e2e.mjs` 支持 `DSH_BIN`/`DSH_TOOLS_ENTRY` 与 `--keep`，默认 repo-local 工作目录并递归扫描 store（48 项检查）；`test/` 与 `build.mjs` 随包发布，安装包内可运行 `npm test`。0.14.30 起 `assertionFailures` 也随公开投影清理（含 history error/details），不再出现 null；本地镜像把非枚举键与 symbol 键判为有损，抛错 getter 包装为 `invalid_tool_output`，校验兜底文案按 object/array 对齐宿主；宿主夹具扩到 18 个代表值。`scripts/e2e.mjs` 默认使用工作目录内的隔离 DSH profile，host 计数 0→1 显式校验，新增 finalStoreBytes 与 plain-object 检查（55 项）。0.14.31 起数组输出契约与对象分支对齐：额外/非枚举/symbol 键、索引 getter 与 null 原型按宿主 lossless 规则处理；E2E 只使用工作目录内隔离的 `DSH_HOME`，新增安全守卫拒绝未标记非空目录，host/tool store 字节与计数显式断言，`--evidence` 让提交的 manifest 成为 runner 原样输出（64 项）。0.14.32 起数组严格模式接受跨 realm 原生数组、仍拒绝 null/外来原型，抛错 length getter 与对象 `ownKeys` trap 包装为 `invalid_tool_output`；数组 items 改用 `value.flatMap` 展开以对齐宿主，`getPrototypeOf`/`flatMap` trap 与宿主同文案；帧 node 畸形的自定义 flatMap 输出按宿主规则上抛到数组帧（原始值 node 报 dense、非法 type node 报通用 lossless）；夹具与契约分别扩到 30 values / 28 个，新增自定义 flatMap 函数与畸形帧 node 用例。0.14.23 起 release 在锁被移走或误移他人锁时写 `.released.<token>` 标记，restore 在 link 前后都拒绝已释放 token，延迟 restore 不再留下永久活锁；`saveStore` 在锁已丢失时直接返回 409，不再重取锁覆盖新 revision；已提交的写入不再因锁被接管误报失败。0.14.22 起 release 的清理扫描最多 4 轮，主路径与隔离副本都按本进程 token 删除，restore 回主路径的锁也会被清掉；writeAtomic 的 rename 与锁归属检查在同一同步 turn，rename 后再次确认。0.6.0 起，agent 调用接口台工具时还会自动展开 DSH 原生右侧栏的「实时接口」页签；0.6.1 起面板跟随 DSH 深浅主题，清空入口在标题栏。0.7.0 起移除 React Flow 业务图画布，流程编辑、运行时间线与运行历史保留。0.8.0 起会话标题栏有常驻「实时接口」入口，面板可在「本会话 / 全部会话」间切换；agent 保存流程时步骤可直接传内联 request，运行过程也会实时出现在面板。0.8.1 起，首次在新工作区调用 `http_visual_context` 会自动登记项目，插件页会优先选中 agent 最近使用的项目。0.8.2 起，`send` 在断言失败时返回 `ok=false` 与 `assertion_failed`；环境 secret 读取打码；流程可从已打码的敏感响应头提取变量；跨源重定向会剥离认证、Cookie 与 Host；每个会话只在首次 agent 调用时自动展开右侧栏。0.9.0 起，右侧栏顶部显示实时通道状态（连接中/实时连接/重连/轮询），有调用时出现「当前」条显示方法、名称与秒级耗时，清空后 8 秒内可撤销；流程跨步骤共享 Cookie，步骤可设超时、TLS、重定向与固定次数重试；JSON 路径支持 `*` 与递归 `..`，`send` 只返回一份结果，`flow` 默认不返回请求/响应正文。0.10.0 起，每次发送都有可核对的 `callId` 与 `historyId`，live 事件在历史落库成功后才发布并带 `persisted` 标记；面板显示断言通过数、绝对时间与「未落库」，预期内的 4xx 标为 amber；`send` 支持对象 body；写操作要求插件请求头并默认只接受本机 Host；store 增加跨进程锁。0.11.0 起，右侧栏新增「历史」页签：按 `callId`、`requestId` 或会话筛选历史，点节点打开详情抽屉查看请求/响应/断言并复制证据，也可一键导出证据 JSON；全页与右侧栏共用一条 SSE，断线指数退避重连；store 改为异步原子写，8MB 软上限按最旧历史与运行裁剪，16MB 硬上限拒绝写入，并新增 `GET /evidence`。0.12.0 起，首次打开插件页会读取当前会话的工作区并自动登记、选中对应项目；历史筛选改由服务端执行并新增「复跑这条请求」（已保存请求直接复用，缺失时用脱敏快照）；未知断言操作符、非法 bodyType 与 `select=case` 缺 caseId 会直接返回 `invalid_arguments`；store 读失败返回 503 并保留原文件，锁带 token 与心跳，16MB 硬上限会继续下探证据地板以免永久拒绝；`send` 顶层补 `verdict`/`httpOk`/`expectedHttpFailure`/`details`，`list` 返回 `total`/`truncated`。0.12.1 起，状态与耗时断言分别校验自己的操作符（status 支持 eq/neq/in，time 支持 eq/neq/gt/gte/lt/lte），非 2xx 响应只有存在通过的状态断言才算预期失败；历史快照含打码值时复跑直接返回 409 `replay_needs_saved_request`，不再静默发送 `***`；`send` 的 `summary` 正文上限 2000 字符（`result.response` 仍到 20000），store 配额按实际写盘的 pretty JSON 字节计算，`/projects` 的非法方法返回 405。0.12.2 起，调用失败时 `send` 摘要直接给出失败码、HTTP 状态和 2000 字正文预览，返回顶层新增 `failure`；`time` 断言不再接受 `eq`（此前会静默按 `lte`），只允许 `neq/gt/gte/lt/lte`；历史记录环境、非密变量与 `masked`，复跑沿用记录环境，环境删除或变更返回 409 `replay_environment_missing` / `replay_environment_changed`，「保存为请求」会把历史链到新请求；body wrapper 支持 `form`/`urlencoded`/`formdata`/`binaryBase64`，binary 会校验 base64；`http_visual_test` 新增 replay/promote 与 case/suite 的保存、更新、删除；SSE 事件带 `id`，服务端用 `Last-Event-ID` 判断缺口并发 `resync` 刷新快照（不逐条重放）。0.12.3 起，历史模板仍含打码值时「保存为请求」返回 409 `promote_masked_snapshot`，不再保存会复跑 `***` 的请求；环境变更后的复跑可用 `confirm` 继续；`http_visual_test` 新增 `history`/`cases`/`suites` 读取，删除资产必须 `confirm: true`，`save_case` 必须有 `requestId`；未知 type 的对象按普通 JSON，urlencoded 原始字符串会解析为表单行。0.12.4 起，历史快照在写入前就会打码明文 Authorization/query/auth（保留 `{{var}}` 占位符），已保存请求模板仍保留原值以便复跑，所有读取接口继续打码；跨项目 `requestId` 建用例返回 400 `request_project_mismatch`，禁用步骤不再占运行计数。0.13.0 起，agent 新增只读的 `http_visual_history`（get/list/session，不发送网络、不写 store、不发 live）和 `http_visual_assets`（请求/用例/套件的 list/get/save/update/delete/promote）；`send` 支持 `select`、`fields`、`maxBodyChars`、`dryRun`、`idempotencyKey` 与 `next`；`http_visual_test` 收缩为 run/list/report，旧 action 保留为兼容别名；历史记录 `tool`、`runId`、`parentHistoryId`、幂等键、请求指纹、响应 `bodySha256`/`bodyBytes`/`bodyTruncated`/`contentType` 与耗时；store 升级到 schema v6（新增项目 `settings.captureBodyBytes`/`sensitiveHeaders`/`retention`、用例 `sourceHistoryId`、套件 `baselineRunId`）。0.14.0 起，新增 `GET /evidence/report`（会话级 Markdown/HTML 证据报告，含失败详情与运行基线对比）与 `GET /workspace/export`（确定性、git 友好的工作区导出，secret 不入包，同库重复导出字节一致）；`send` 可传 `historyId` 复跑证据并沿用 `select`/`maxBodyChars` 预算，缺失字段通过 `fieldsMissing` 显式返回；`http_visual_test` 只再暴露 run/list/report；用例步骤必须恰好引用请求或用例；删除被引用的请求返回 409 `request_in_use`；历史复跑可用 `tool` 标记来源；项目 `settings` 可通过 `PATCH /projects/:id` 修改并真正用于脱敏与正文采样。0.14.1 起工作区导出会打码正文敏感键与表单行、省略 binary，报告会打码响应正文与断言值，项目 retention 立即生效，套件保存/运行都校验请求与用例的项目归属。0.14.2 起脱敏再覆盖 camelCase 私钥键、JSON 字符串里的 Bearer、XML 密码标签与裸 token 且保留 `{{var}}`；`assets` 的读写删提升校验项目归属，删用例会禁用仍带 `requestId` 的套件步骤，0.14.0 的 `v2:` 幂等指纹继续兼容，项目 `maxHistory` 不再被 200 截断。0.14.3 起脱敏再覆盖数组与嵌套值、带属性/CDATA 的 XML 密码标签与短 token；报告与工作区导出按项目 `sensitiveHeaders` 打码断言 expected/actual；`assets` 与 `history get` 在无明确项目时返回 400 `project_required`，不再跨项目读写；0.14.0 `v2:` 指纹在环境 rev 变化后同键返回 409。0.14.4 起 URL 路径凭据（Slack webhook、bot token）与 XML 属性/自闭合密码标签在 `/state`、报告和导出中打码，历史断言的 expected/actual 也按项目敏感名打码；`send historyId` 与 `history get` 强制项目归属，跨项目 404 `history_project_mismatch`；旧 `http_visual_test` action 不再执行，返回 400 `deprecated_action`。0.14.5 起路径脱敏只命中真实凭据段，普通 `/services/healthcheck`、`/v1/projects/<id>` 保持可读，URL 用户名/密码与敏感 fragment 打码；路径打码的历史 `masked=true` 并拒绝复跑，flow/test 运行与报告必须解析到明确项目。0.14.6 起请求 `rev` 在 reload 后仍保留，URL 模板读取继续保留 `{{var}}`，跨项目 `send requestId` 返回 404 `request_project_mismatch`，提交无法还原的掩码 URL 返回 409 `masked_url_unresolved`，成功/失败/`dryRun` 的最终 URL 与重定向 from/to 都在返回前打码；`task-management`/`sk-learn` 这类普通单词不再被误伤。0.14.7 起 `send requestId` 与 `dryRun` 也要求解析到明确项目；最终/失败/未跟随重定向/`Location`/`dryRun` URL 与响应头统一打码，历史 params/variables 与 redirects 同步投影；请求、用例与套件 `rev` 跨 reload 保持，删用例 bump 套件 rev，掩码 URL/参数无法还原时分别返回 409 `masked_url_unresolved`/`masked_value_unresolved`。0.14.8 起请求体预览（`dryRun`/成功/网络失败）会打码本次解析出的 secret 变量；幂等复用返回投影后的 request 与打码的 `failure.url`，历史落盘顶层 URL 使用已脱敏的 `historyRequest.url`；请求/运行/用例/套件/流程断言 expected/actual、敏感 query 后缀名与 `bot<id>:{{token}}` 占位符按同一套规则处理，`assets` 的对象形式输入不再丢失。0.14.9 起 `send`、失败断言与资产/运行/流程投影的 expected/actual 都按项目敏感名打码，`error.details.failedAssertions` 与内部 `historyRequest` 不再外泄；urlencoded 预览同时覆盖原始值和 `encodeURIComponent`/`URLSearchParams` 编码；`pageToken`/`syncToken` 等分页游标保持可读；掩码断言回写可精确还原，无法匹配返回 409 `masked_value_unresolved`。 0.14.10 起重复断言按数组位置与 `op` 还原，短 secret 的编码形式也打码，`paginationToken` 保持可读。0.14.11 起删除同目标重复断言中的一条会返回 409 `masked_value_unresolved`，不再把剩余断言恢复成被删条目的值；发布包与 git HEAD 的 `/events` 修复一致。0.14.12 起等长删除一条重复断言并新增另一条断言时，完整目标序列已变化，不再按旧索引把被删值写进剩余断言；仅唯一 target 可还原，否则返回 409 `masked_value_unresolved`。0.14.13 起每条断言带稳定 `id`，删除一条同目标断言后再追加同目标断言、或重排重复目标断言都按 `id` 还原，不再串值；新增仍为 `***` 的断言与 create 路径无法还原时返回 409 `masked_value_unresolved`。0.14.14 起断言 `id` 改为随机生成、不再由 `expected` 派生，公开投影不能用于离线枚举低熵 secret；按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 返回 409 `masked_value_unresolved`，任何带 `id` 的未还原 `***` 与 create 路径都 fail closed，工作区导出保留 `id`。0.14.15 起旧库缺失的断言 `id` 在首次加载时补随机 `id` 并写回存储，后续保存、重启与 CLI 导出保持同一组 `id`。0.14.16 起旧库 `id` 的首次写回在跨进程 store 锁内完成，锁内重新读取后再写；写回失败返回 503 `assertion_id_persist_failed`，不再返回内存随机 id。0.14.17 起 v1 legacy store 迁移也走同一把锁，锁内重新检查正式 store，迁移或写盘失败返回 503 `legacy_migration_failed`，不再返回空库；stale lock 无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁也按占用处理，异步与同步路径都在 deadline 后 fail closed，不再无限自旋。0.14.19 起锁年龄未知（lstat 失败）不再按 stale 删除，只在有限年龄超过阈值时 unlink；未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核；release 也只删除自己的 token。0.14.21 起 release 清理被 takeover 移走的自身隔离副本，保存前重新确认锁归属，锁被接管时返回 409 而不是写回旧 revision。

</details>

如果安装后侧边栏没有出现，检查 `~/.dsh/profiles/desktop/package.json` 的依赖与 `dsh.profile.bundles` 是否包含 `dsh-http-request-visual`，然后重启应用。

## 第一个请求

1. 首次打开「接口台」会自动登记并选中当前会话工作目录对应的项目，无需手填路径；项目下拉仍可切换。
2. 粘贴 URL（如 `https://httpbin.org/get`），按 `Ctrl/Cmd + Enter`。
3. 响应状态、耗时、大小、头与正文出现在右侧；这次调用同时进入底部历史。
4. 点历史行的「保存为请求」，命名后即可复跑。

没有环境变量也能发；需要 `{{baseUrl}}` 时到「环境」页新建环境并添加变量。

## 第一个流程

1. 侧边栏切到「流程」→ **新建流程**，命名后保存。
2. **添加步骤**，每步选一个已保存请求；可覆盖步骤变量、追加断言、设置间隔与启用状态。
3. 在步骤里加「提取变量」：从 JSON 路径、响应头、状态码或正文正则取值，写入本次运行变量。
4. 后续步骤用 `{{token}}` 引用提取结果，点 **运行**。
5. 右侧时间线按执行顺序展示每步入参、出参、断言与提取值；失败步骤标红，开启「失败后停止」时后续步骤标记为「未执行」而不是被省略。

## 第一个用例与套件

1. 侧边栏切到「用例」→ **新建用例**：选一个已保存请求，加断言、提取与 key/tags/notes，保存后可直接运行；成功运行会写 lastVerifiedAt。
2. 切到「套件」→ **新建套件**，添加用例步骤（也可以直接加请求步骤），设置失败后停止与环境。
3. **运行套件** 得到逐步通过/失败；**只跑失败** 只重跑上次失败的用例，**按标签** 只跑带指定 tag 的用例。
4. 请求编辑器的「说明」面板可维护 key/tags/status/notes；顶栏项目记忆条显示接口、用例、套件计数、最近失败与待验证资产。

用例和套件复用与流程相同的运行引擎和运行记录，agent 可以用 http_visual_test 运行、列出或取 JSON 报告。

## 数据行、报告与 CLI

1. 用例的「数据行」为同一请求准备多组变量（如 alice / bob）；运行时每行展开为一个独立步骤，报告按行名区分。套件引用该用例时同样按行展开。
2. 侧边栏「报告」列出最近运行，选中后显示基线、对比（新增失败 / 已修复 / 仍失败 / 耗时变化）与步骤级 flake 标记。
3. headless 运行同一套件：`dsh-http-visual-run-suite --suite <id|key|name> --format junit --out report.xml`，或用 `--format html --out report.html` 生成可直接归档的自包含报告（内联 CSS、无脚本/外链）；退出码 0 通过、1 失败/取消/中断、2 用法或运行错误。

## 流程运行时间线、运行历史与记忆建议

1. 运行流程后，右侧时间线按执行顺序展示每步入参、出参、断言和提取变量；失败步骤标红，开启「失败后停止」时后续步骤标记为「未执行」。
2. 运行结束后点「运行历史」列出当前流程最近 20 次运行；选中任一条即可载入该次完整快照，不会重跑请求。
3. 点时间线步骤可展开请求头/正文、响应头/正文、断言 actual 与提取值。
4. 顶栏「记忆建议」逐条列出缺少稳定 key 或 tags 的资产，确认后才写入；不会自动改数据。
5. 窄窗口（≤980px）下侧栏收窄；运行面板仍是同一套时间线。

## 右侧栏实时接口

1. 不需要打开「接口台」页面：agent 调用 `http_visual_send`、`http_visual_flow` 或 `http_visual_test` 时，DSH 原生右侧栏自动展开「实时接口」页签。
2. 直连请求显示方法、名称、路径、状态码、耗时与相对时间；流程/套件运行显示名称、步数与每一步的方法、名称、状态和耗时。
3. 实时 feed 只展示元数据；历史证据会保存正文样本（项目 `captureBodyBytes`，默认 4096 字节）与脱敏后的请求头、query，`token`/`key`/`password` 等敏感值在写入与展示前打码。
4. 面板默认只看当前 DSH 会话，标题栏可切到「全部会话」查看其他会话（含子智能体）的调用；「清空」按当前范围调用宿主 `DELETE /live`，不会误删别的会话。事件只保存在内存（最近 120 条），宿主重启即清空。
5. 0.9.0 起标题栏的 live pill 会区分连接中、实时连接、重连、轮询与离线；有活动时下方出现「当前」条，显示正在跑的方法、名称与逐秒耗时；清空后 8 秒内可点「撤销」恢复宿主内存里的事件。
6. 0.10.0 起，直连请求节点带短 `callId` 与 `historyId`，可据此在历史里找到同一次调用；流程运行在写入失败时标「未落库」。断言显示通过数/总数，失败原因最多两行并可复制；历史写入失败时节点标为「未落库」。预期内的 4xx（如用 404 断言「不存在」）显示 amber「404 · 预期失败」，不再一律标红。
7. 0.11.0 起，标题栏可在「实时 / 历史」间切换。历史页签支持按 `callId`、`requestId` 与会话筛选，点行打开详情抽屉（请求头/正文、响应头/正文、断言 expected/actual、错误），可复制证据或导出当前范围的 JSON；实时节点也能打开同一抽屉查看元数据。0.12.0 起，历史筛选中的普通关键词由服务端按 URL、方法、名称、`callId` 与 `requestId` 搜索；详情抽屉新增「复跑这条请求」，优先复用已保存请求；请求被删且快照中没有打码值时用快照复跑，快照含 `***` 时返回 409 并提示改用已保存请求，不再静默发出打码凭据。0.12.1 起，面板把快照复跑标为「快照复跑」，状态/耗时断言按各自操作符校验，5xx 只有在存在通过的状态断言时才算预期失败。0.12.2 起，历史详情显示本次使用的环境、变量与脱敏标记；「保存为请求」会把该历史链到新请求，之后复跑直接走已保存请求；环境已删除或已变更（且用过密钥）时复跑返回 409 并说明原因。失败节点与工具摘要都会直接给出状态码、错误和响应预览。

## 空间与流程

1. 侧边栏切到「流程」，选一个流程；没有流程时点 **新建流程**。步骤按顺序复用已保存请求。
2. 每步可覆盖变量、追加断言、设置间隔与启用状态；提取变量写入本次运行变量，后续步骤用 `{{var}}` 引用。
3. 点「运行」后运行面板实时追加步骤；已完成的运行可从「运行历史」载入快照回看。
4. 删除空间会二次确认，并级联清理其请求、流程、运行记录与请求历史。

流程不是低代码工作流平台：不支持条件/分支/并行/循环，也不能从界面改执行顺序；步骤级 `retries` 只是固定次数的失败重试，不是分支或循环控制。导入的旧空间标记为「未绑定」，不会自动挂到某个目录。

## 功能

- **空间 = DSH 工作区**：按会话 cwd 自动派生，路径归一化后 1:1 对应；可重命名，不随目录删除而丢失；导入空间保留资产但默认未绑定。
- **集合与命名请求**：方法、URL、Params、Headers、Body、Auth、变量、断言可保存；key 是项目内稳定唯一标识，name 可重复。
- **环境变量**：全局 < 项目 < 选中环境 < 请求级 < 调用级，逐层覆盖；secret 变量在界面、工具输出、历史、导出中始终掩码。
- **响应查看**：状态/耗时/大小/重定向链、响应头、正文（JSON 格式化、二进制识别、4MB 截断）、请求快照。
- **历史与可视化**：人工与 agent 调用统一时间线，带来源徽标、会话 ID、状态、耗时；面板实时刷新（全页共用一条 SSE，断线指数退避重连）。
- **断言**：状态码、JSON 路径、响应头、正文、耗时；结果逐条 pass/fail，历史保留摘要。
- **流程编排**：项目内有序步骤复用已保存请求；步骤级变量、附加断言、间隔、超时、TLS/重定向、失败重试与失败后停止；一次运行共享内存 Cookie jar；跨步骤提取变量并用 `{{var}}` 串联；每次运行持久化完整时间线（入参/出参/断言/提取/错误），可回看历史运行。
- **用例与套件**：用例 = 一个请求 + 断言/提取/变量；套件 = 有序用例或请求步骤，支持运行全部、只跑失败、按标签运行与失败后停止；三种目标共用同一运行引擎。
- **数据行**：一个用例可带多行变量，运行与套件引用都按行展开为稳定步骤，报告带 `rowId` / `rowName`；最多 50 行、每行 30 个变量。
- **报告与基线**：报告页与 JSON 报告提供基线对比（新增失败/已修复/仍失败/耗时变化）和最近 10 次运行的 flake 标记。
- **headless CLI**：`dsh-http-visual-run-suite` 读同一 store，支持 `all|failed|tag|case`、JSON/JUnit/HTML 与退出码；HTML 为自包含单文件，便于 CI 归档。0.14.0 起新增 `dsh-http-visual-export-workspace`，可把项目导出成稳定、可提交的 JSON（secret 不落包）；`--help` exit 0，无项目时 exit 2 并返回 `project_required`。
- **会话证据报告与工作区导出**：`GET /evidence/report` 可把当前会话导出为 Markdown 或自包含 HTML 报告（`format=md|html`），内含失败详情、断言、运行结果与基线对比；项目可导出确定性工作区 JSON（按 id 排序、去时间戳、敏感值打码、secret 变量置空、带 sha256 digest），适合 code review 与回归对比。
- **接口记忆**：请求/用例/套件可带 key、tags、status、notes 与 lastVerifiedAt；成功的运行才写验证时间，项目记忆摘要汇总最近变更、失败与待验证资产。
- **记忆建议**：扫描缺少稳定 key/tags 的请求、用例与套件，给出基于方法/路径/名称的候选，逐条人工确认后应用；不自动改数据。
- **流程运行时间线**：每次运行持久化每步入参/出参/断言/提取与错误，运行中实时追加；结束后可在「运行历史」载入最近 20 次快照回看，不重跑请求。
- **互操作**：cURL 导入/导出（保留 `{{var}}`）、Postman v2.1 collection 导入。
- **右侧栏实时接口与历史**：DSH 原生 sidebar 伴随面板，agent 调用接口台工具时自动展开；请求与运行步骤实时出现，标题栏显示连接状态与「当前」调用耗时；直连请求带 `callId`/`historyId`，流程运行在未落库时明确标记，并显示断言计数，预期 4xx 用 amber 标为「404 · 预期失败」；可切全部会话、清空后撤销，实时 feed 只含元数据并在进入前脱敏，按会话隔离、不持久化。0.11.0 起同一面板可切到历史页签，按 `callId`/`requestId`/会话筛选，打开详情抽屉并导出证据 JSON；全页共用一条 SSE。0.12.0 起历史支持服务端关键词与「复跑这条请求」，详情中的断言对象与错误对象都能正常展示。0.12.1 起复跑会拒绝含打码值的快照，断言操作符按类型校验，`send` 摘要正文上限 2000。0.12.2 起历史详情展示环境/变量/脱敏信息并可「保存为请求」，保存后复跑走已保存请求；失败调用在工具摘要和面板里直接显示状态码、错误与响应预览；SSE 用 `Last-Event-ID` 判断缺口并发 `resync` 刷新快照（不逐条重放）。0.13.0 起详情抽屉还可以「复制 bug 报告」；历史关联到已保存请求时可直接「创建用例」。0.14.0 起会话证据可导出 Markdown/自包含 HTML 报告，项目可导出确定性工作区 JSON 供 CI 与 review；0.14.1 起工作区导出会打码正文里的敏感键并省略 binary，session 报告会打码响应正文与断言值，项目 retention 与套件项目归属校验也真正生效。0.14.2 起脱敏进一步覆盖 camelCase 私钥键、JSON 字符串中的 Bearer 与 XML 密码标签，`assets` 项目归属校验和 `v2:` 幂等兼容让升级与跨项目操作更可预期。0.14.3 起脱敏覆盖数组/嵌套值与 XML 属性/CDATA，报告与导出按项目敏感头打码断言；0.14.4 起 URL 路径凭据、XML 自闭合标签与 `/state` 历史断言也打码，`history get`/`send historyId` 跨项目返回 404，旧 `http_visual_test` action 不再执行。0.14.5 起 URL 脱敏不再误伤普通资源路径，路径/用户名/片段打码会标记 `masked` 并拒绝复跑；flow 与 test 的 run/report 也强制项目范围。0.14.6 起请求 `rev` 读回后保持，URL 模板与重定向展示继续脱敏，跨项目 `send requestId` 与无法还原的掩码 URL 分别返回 404/409。0.14.7 起最终/失败/未跟随重定向/`Location`/`dryRun` URL 与响应头统一打码，历史 params/variables 与 redirects 同步投影；请求/用例/套件 `rev` 持久化，删用例 bump 套件 rev，掩码参数无法还原返回 409 `masked_value_unresolved`。0.14.8 起三条请求体预览都会打码解析后的 secret 变量，幂等复用与历史落盘 URL 走投影；断言、敏感 query 后缀名与 `bot<id>:{{token}}` 占位符按同一规则处理。0.14.9 起失败断言详情与资产/运行/流程投影也统一打码，`historyRequest` 不再进入结果；分页游标名不误判；掩码断言回写可还原，无法匹配返回 409。
- **零遥测**：除你显式发送的请求外，不向外发任何数据。

## Agent 工具

| 工具 | 作用 |
|---|---|
| `http_visual_send` | 发送请求（临时 URL、已保存 requestId 或 `historyId` 复跑），返回单一 `result`（状态、头、正文与断言结果；正文上限 20000，摘要正文 2000）以及 `callId`、`historyId`、`verdict`、`httpOk`、`expectedHttpFailure` 与 `details`；自动进入历史；可用 `select`/`fields`/`maxBodyChars` 控制返回体积，`dryRun` 预演、`idempotencyKey` 复用同一证据。 |
| `http_visual_save` | 保存请求，支持 key / tags / status / notes 与 create / update / upsert；同名或同 key 冲突返回 409。 |
| `http_visual_list` | 列出已保存请求，可按 tag / status / stale 过滤，默认只返回决策所需字段；返回 `total` 与 `truncated`。 |
| `http_visual_flow` | 列出 / 保存 / 运行流程；`verbosity` 默认 summary 不返回正文，运行返回逐步结果、提取变量与失败原因（0.3 起新资产优先用例/套件）。 |
| `http_visual_context` | 读取项目记忆摘要：资产计数、tag、最近变更/失败、待验证与建议（≤2KB）。 |
| `http_visual_test` | 运行 / 列出 / 报告用例与套件；默认 summary 只回计数和首个失败，报告为 JSON；请求/用例/套件的增删改请用 `http_visual_assets`，旧 action 在 0.14.4 起不再执行（400 `deprecated_action`）。 |
| `http_visual_history` | 只读历史证据：get 单条（响应指纹、字节数、工具与父证据）、list 按项目/会话/结论/关键词过滤、session 看一次会话的全部证据；不发送网络、不写 store；未指定项目时不会静默跨项目（用 `project=all` 显式查看全部）；跨项目 `get` 返回 404 `history_project_mismatch`。 |
| `http_visual_assets` | 请求、用例、套件的 list/get/save/update/delete/promote；删除必须 `confirm: true`，promote 把历史证据保存为可复用请求；无明确项目时返回 400 `project_required`。 |

典型用法：agent 先 `http_visual_context` 读项目记忆与命名约定，`http_visual_list` 找已有接口；没有就 `http_visual_send` 调通；值得复跑时 `http_visual_save`，多步骤链路用 `http_visual_flow` 保存并运行。用例与套件可在界面创建，agent 也可用 `http_visual_assets` 保存、更新、删除，用 `http_visual_test` 运行；历史证据用 `http_visual_history` 读取；复跑用 `http_visual_send historyId=...`（历史模板不可复跑时可用 `promote` 先保存为请求），会话报告用 `GET /evidence/report`，工作区快照用 `GET /workspace/export`。项目由调用会话的工作区自动决定，无需传 `project`。

断言示例：

```json
[
  { "type": "status", "op": "eq", "expected": "200" },
  { "type": "json", "path": "$.data.id", "op": "exists" },
  { "type": "header", "header": "content-type", "op": "contains", "expected": "application/json" },
  { "type": "time", "op": "lt", "expected": "800" }
]
```

支持 `eq | neq | contains | not_contains | matches | not_matches | gt | gte | lt | lte | exists | type | length | in`；未知操作符直接返回 `invalid_arguments`，不会静默按 `eq` 执行。

## 数据与隐私

- 数据文件：`~/.dsh/http-request-visual/store.json`（可用 `DSH_HOME` 或 `DSH_HTTP_VISUAL_DIR` 覆盖），权限 0600。
- 历史保存请求模板（`{{var}}` 不展开）与响应样本（默认每项目最多 200 条、正文样本 4KB；项目 `settings.retention` 与 `settings.captureBodyBytes` 可调，写入与 PATCH 后立即执行）。`GET /evidence` 与 `GET /evidence/report` 可按项目/会话查看同一批证据，敏感值在投影与报告渲染时打码。
- 流程、用例、套件与运行记录同样落库；当前 schema 为 v6，v4→v6 与 v5→v6 升级会分别先备份 `store.json.v4.bak` / `store.json.v5.bak`。每次运行最多保留 500 条步骤样本，响应样本 4KB，secret 步骤变量、行变量与敏感提取值在读取时打码。历史条目带 `callId`，可与右侧栏/工具返回对齐。
- store 写入使用跨进程锁 `store.json.lock`（50ms 重试、5s 超时、30s stale，锁带 token 与 10s 心跳），CLI 与宿主不会互相覆盖；写入为异步原子落盘，8MB 软上限会先裁最旧历史（保留至少 50 条）与运行（至少 20 条），16MB 硬上限会继续下探证据地板，仍超限才返回 413 `store_too_large`。store 文件读不出或 schemaVersion 高于当前版本时返回 503 `store_unreadable`/`store_schema_unsupported`，原文件保留，不再改名为 `.corrupt-*` 或以空库启动。
- 历史快照在写入前就会把明文 `authorization`、`cookie`、`x-api-key`、敏感 query 与 `auth` 值替换为 `***`（`Bearer {{token}}` 这类占位符保留）；已保存请求模板为支持复跑保留原值，但 `GET /requests`、`GET /history`、`GET /evidence` 等读取接口与工具结果继续打码。`GET /workspace/export` 与 `dsh-http-visual-export-workspace` 会额外打码正文 JSON 的敏感键、urlencoded/formdata 敏感行，省略 binary 正文，不导出本机 `project.path`；URL 路径中的 webhook/bot 凭据、XML 属性与自闭合密码标签、以及 `/state` 历史里的敏感断言 expected/actual 也打码。0.14.5 起普通资源路径不再被误打码，URL 用户名/密码与敏感 fragment 也进入脱敏范围；路径打码的历史拒绝复跑。0.14.6 起路径 token 只按整段匹配，`task-management`/`sk-learn` 保持可读；请求 `rev` 持久化、URL 模板读取保留，`send requestId` 校验项目归属，无法还原的掩码 URL 返回 409 `masked_url_unresolved`，成功/失败/`dryRun` 的最终 URL 与历史重定向同样打码。0.14.7 起响应头、未跟随的 `Location`、历史 params/variables 与 redirects 也进入投影脱敏；掩码 URL/参数无法精确还原时分别返回 409 `masked_url_unresolved`/`masked_value_unresolved`。0.14.8 起请求体预览与历史落盘 URL 不再保存解析后的 secret；断言 expected/actual、`accessToken`/`clientSecret`/`X-Amz-Signature` 等敏感 query 与 `bot<id>:{{token}}` 占位符都进入同一套脱敏。0.14.9 起失败断言的 `failedAssertions` 与 `historyRequest` 不再从 `send` 返回；urlencoded 预览覆盖百分号编码；`pageToken`/`nextPageToken` 等分页游标不误判，掩码断言回写精确还原。0.14.10 起重复断言按位置与 `op` 还原，短 secret 的编码形式也打码，`paginationToken` 保持可读。0.14.11 起删除同目标重复断言中的一条会返回 409 `masked_value_unresolved`，不再串值；`/events` 修复进入发布包。0.14.12 起等长删除+新增也按完整目标序列判断，重复 target 无法唯一匹配时返回 409 `masked_value_unresolved`。0.14.13 起断言带稳定 `id`，按 `id` 优先还原，删除后追加同目标或重排不再串值。0.14.14 起断言 `id` 改为随机生成、不再由 `expected` 派生，公开投影不能用于离线枚举低熵 secret；按 `id` 还原同时校验 `type`/`op`/`path`/`header`，改 target 后仍为 `***` 返回 409 `masked_value_unresolved`，任何带 `id` 的未还原 `***` 与 create 路径都 fail closed，工作区导出保留 `id`。0.14.15 起旧库缺失的断言 `id` 在首次加载时补随机 `id` 并写回存储，后续保存、重启与 CLI 导出保持同一组 `id`。0.14.16 起旧库 `id` 的首次写回在跨进程 store 锁内完成，锁内重新读取后再写；写回失败返回 503 `assertion_id_persist_failed`，不再返回内存随机 id。0.14.17 起 v1 legacy store 迁移也走同一把锁，锁内重新检查正式 store，迁移或写盘失败返回 503 `legacy_migration_failed`，不再返回空库；stale lock 无法删除时在 deadline 后返回 409 `store_busy`。0.14.18 起悬空 symlink/junction 锁也按占用处理，异步与同步路径都在 deadline 后 fail closed，不再无限自旋。0.14.19 起锁年龄未知（lstat 失败）不再按 stale 删除，只在有限年龄超过阈值时 unlink；未知年龄等待 deadline 返回 409。0.14.20 起只在 owner pid 不存活时接管 stale 锁，并用 rename+inode/dev/token 复核；release 也只删除自己的 token。0.14.21 起 release 清理被 takeover 移走的自身隔离副本，保存前重新确认锁归属，锁被接管时返回 409 而不是写回旧 revision。
- 0.14.22 起 release 的清理扫描最多 4 轮，主路径与 `.stale.*`/`.release.*` 隔离副本都按本进程 token 删除，restore 在清理首轮之后回主路径的锁也会在下一轮被清掉；`writeAtomic`/`writeAtomicSync` 的最终 rename 与锁归属检查在同一同步 turn，rename 后再次确认，失败会清理 `.tmp-*`；`restoreQuarantine` 只用 `linkSync`，不再覆盖新锁；heartbeat 从偏移 0 写回。0.14.23 起 release 写 `.released.<token>` 标记，restore 在 link 前后都拒绝已释放 token；`saveStore`/`withStoreLockSync` 在 activeLock 已丢失时返回 409；rename 后不再二次检查锁归属，已提交写入不误报失败。0.14.24 起锁归属检查与最终 rename 由 `.lock.commit` 提交保护锁串行化，旧 writer 被接管后不能再用旧 draft 覆盖新 revision；guard 自身 stale 可回收，2 秒超时返回 409 `store_busy`；restore 在 link 后复核 inode/dev，不删除另一进程新建的活锁。0.14.25 起 send 默认输出与 dryRun 不再返回显式 `request.assertions: undefined`，工具输出统一做无损序列化检查；0.14.26 起 8 个工具 schema 限制在 DSH 支持的 exact-one oneOf 子集内，顶层 undefined 被拒绝，`__proto__` 作为普通自有键保留。
- 卸载：删除依赖并移除 `bundle` 条目，重启；数据目录可手动删除，插件不会自动清除。

## 安全边界

这是一个能访问任意 URL 的工具，请像对待 curl 一样对待它：

- 路由仅监听本机 DSH Web 服务，并校验同源；写操作（POST/PATCH/DELETE）要求 `x-dsh-http-visual: 1`，且默认只接受 `127.0.0.1` / `localhost` / `::1` 的 Host，局域网访问需宿主设置 `DSH_HTTP_VISUAL_ALLOWED_HOSTS`。
- 默认网络策略只放行回环地址（`127.0.0.0/8`、`localhost`、`::1`），本地开发可直接用；RFC1918、`169.254.169.254` 等链路本地/元数据地址、CGNAT、IPv6 ULA 以及 IPv4 映射的 IPv6 默认拒绝。确需访问内网时，宿主需设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1`，请求再显式传 `allowPrivateNetwork: true` 才放行；仅传 `true` 而宿主未开时仍只允许回环，`false` 则连回环也拒绝。策略解析出的地址会被固定用于连接，避免 DNS 重绑定；重定向的每一跳都会重新校验，避免公网 URL 302 到内网。
- secret 变量不会出现在 GET 状态、工具结构化输出、历史或导出中。
- 不执行导入的 Postman/curl 脚本；遇到脚本只告警。

## 开发

```bash
npm install          # 只装 esbuild（构建期）
npm run build        # src/client/*.jsx -> client.js
npm test             # node:test 单测（215 项）
npm run smoke        # 插件契约冒烟（8 工具 + 1 条路由）
```

Host 半在 `src/host/`，纯 node: 内置模块，无运行时依赖。客户端产物 `client.js` 入库，安装时无需构建；唯一构建依赖是 esbuild；当前 `client.js` 约 269KB。

## 文档

- [使用指南](docs/USAGE.md)：安装、第一个请求、现象定位到排错
- [文档索引](docs/README.md)：所有文档一页导航
- [产品说明](docs/PRODUCT.md)
- [数据模型](docs/DATA-MODEL.md)
- [工具契约](docs/TOOLS.md)
- [路由](docs/ROUTES.md)
- [测试](docs/TESTING.md)
- [CI 集成](docs/CI.md)
- [效率评估](docs/BENCHMARK.md)
- [开源方案调研](docs/INSPIRATION.md)
- [路线图](docs/ROADMAP.md)
- [贡献指南](CONTRIBUTING.md)
- [安全策略](SECURITY.md)
- [更新日志](CHANGELOG.md)
- [GitHub Actions 集成示例](examples/ci/github-actions.yml)

## 许可

MIT。发送引擎语义与插件打包方式参考了 [dsh-postman-desktop](https://github.com/zhounian6688-like/dsh-postman-desktop)（MIT，作者 zhounian6688-like），详见 [NOTICE](NOTICE)。
