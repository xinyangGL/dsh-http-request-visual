## 0.15.0 - 2026-12-25

### 破坏性变更：Agent 工具面从 8 个收敛为 4 个

本次不再保留旧工具别名，旧提示词、技能与脚本需要按表迁移。这是 0.x 阶段的单次收口，旧版本可继续固定 0.14.32。

| 旧调用 | 新调用 |
| --- | --- |
| `http_visual_context { project }` | `http_visual_assets { action: "overview", project }`（省略 project 时仍自动登记当前工作区） |
| `http_visual_save { project, name, ...fields }` | `http_visual_assets { kind: "request", action: "save", project, input: { name, ...fields } }`；`mode` 移入 `input.mode` |
| `http_visual_list { project, query, tag, status, stale, limit }` | `http_visual_assets { kind: "request", action: "list", project, q, tag, status, stale, limit }`（长 `contract` 只在 `get` 返回） |
| `http_visual_assets kind=flow save/update` | 现在直接支持；`input: { name, description, stopOnFailure, steps }`，`action: "update"` 需 `id`（id/key/名称） |
| `http_visual_flow { action: "save" \| "list" "\|" "run", steps, flow }` | 定义与列表走 `http_visual_assets kind=flow`；运行走 `http_visual_run { target: "flow", ref: <id\|key\|名称> }` |
| `http_visual_test { suite, case, select, tag, caseId, runId }` | `http_visual_run { target: "suite" \| "case", ref: <id\|key\|名称>, select, tag, caseId, runId }`；`action=report` 不变 |
| `http_visual_flow { verbosity: "steps" \| "full" }` / `http_visual_test { verbosity: "failures" \| "full" }` | `http_visual_run` 统一 `verbosity: "summary" \| "steps" \| "full"` |

### Agent 工具与行为

- 四个工具职责唯一：`http_visual_send`（发送/复跑/保存）、`http_visual_assets`（资产与项目概览）、`http_visual_run`（运行与报告）、`http_visual_history`（只读证据）；描述与参数文本合计控制在约 1 万字符以内，单个描述不超过 220 字符，移除版本历史说明。
- 通用 `overview` 返回单一 `summary`（≤2000 字符）并删除重复的 `text`；资产列表支持 `tag`/`status`/`stale` 过滤；请求 `save` 保留 `input.mode=create/update/upsert` 与按补丁更新；`flow` 的 get/update/delete 支持 id、key 或名称。
- 项目范围统一：只有 `overview` 省略项目时自动登记当前工作区；其他资产动作与 `http_visual_run` 的 run/report 必须先解析到明确项目；仅 list 允许 `project=all`，不再有「找不到就列全部项目」的隐式回退。
- 未知的显式 `action`/`kind` 返回 400 `invalid_arguments`，不再回落到默认动作。
- 流程/用例/套件的 `dryRun` 真正零副作用：不写运行记录、不更新 `lastRun`/`lastVerifiedAt`、不发 live 事件，`revision` 为 `null`。
- `http_visual_run` 支持 `maxRunMs`（1000–600000，默认 180000）：到点中止在途请求与重试、后续步骤标 `notRun` 且 `reason=deadline_exceeded`，运行以 `cancelled` 保存并返回 `run_deadline_exceeded`；正常取消仍为 `cancelled`。

### 引擎与正确性修复

- 301/302 现在仅把 POST 改写为 GET；PUT/PATCH/DELETE 保留原方法与正文；303 仍将非 HEAD 改为 GET并移除正文；307/308 保持原方法。
- 有请求体的请求统一补 `Content-Length`，避免依赖 chunked 传输导致部分服务（含 Node HTTP 对 DELETE 的分块请求）返回 400。
- 修复 `flows.startRun` 在 dry-run 后仍写最终运行记录并更新验证时间的问题。
- `store.js` 头部 schema 注释与常量统一为 schemaVersion 6。

### 结构、文档与非商业清理

- 宿主工具代码拆入 `src/host/tools/{shared,send,assets,run,history}.js`，`src/host/index.js` 只负责注册 4 个工具与 Web 路由。
- 删除旧的市场提交草稿（`MARKETPLACE.md`、`awesome-plugin-entry.yml`、`awesome-plugin-submission.md`）与逐版本兼容长文（`COMPATIBILITY*.md`、`ROADMAP.md`）；README 只保留安装、上手、四工具速查、能力、安全与文档索引；历史版本记录仅保留在本文件。
- 删除旧版本 E2E 清单与多余的市场截图，仅保留两张核心界面截图；`screenshots.json` 指向仓库内现有的 `docs/screenshot-live.png` 与 `docs/screenshot-requests.png`，供社区插件市场收录使用。
- 发布与安装说明：README、README.en 与 `docs/USAGE.md` 补充从 GitHub 直接安装和从 GitHub Releases 下载 `dsh-http-request-visual-0.15.0.tgz` 安装的方式，保留本地源码构建与 `link:` 开发方式。
- 验证：`npm test` 251/251、`npm run test:fixture`、`npm run smoke`、`npm run build` 均通过；真实宿主 E2E 在 DSH 0.4.0-alpha.1 上 99/99 项检查通过，真实宿主契约检查 4 schemas / 19 invalid schemas / 30 values 通过。
- 新增 `test/docs.test.mjs`（链接、工具名白名单、版本一致性、数字漂移守卫）、`test/optimization.test.mjs`（预算、scope、dry-run、deadline、flow CRUD）与重定向/文档迁移测试。

## 0.14.32 - 2026-12-01

- 数组输出契约的原生原型判断改为 realm 无关：`hasPlainArrayPrototype` 与宿主 `json-schema.js` 同语义，严格模式接受 `vm.runInNewContext` 等跨 realm 的普通数组，仍拒绝 null/外来原型；Proxy 的抛错 `length` getter 在修复模式也包装为 `OutputContractError`（`invalid_tool_output`，path `$`），不再泄漏原始 Error；对象 `ownKeys` trap 的抛错也在严格/修复/assertLossless 三条路径包成同一 `OutputContractError`（path `$`）。
- `validateOutput` 的异常兜底统一使用宿主通用文案 `must be a lossless JSON value`，对象/数组专用文案只保留给最终密度检查；`isJsonValue` 改为 total，getter/Proxy 失败按宿主 `safelyIsJsonValue` 归为 lossless 失败；数组 items 与宿主一样通过 `value.flatMap` 展开，`getPrototypeOf` trap 落到 dense 文案，`flatMap` getter 抛错落到通用文案；帧 node 不是普通 schema 记录时不再单独兜底，而是按宿主规则上抛到数组帧（原始值 node 报 dense，非法 type node 报通用 lossless）。
- 宿主夹具新增跨 realm 数组、抛错 length getter、抛错 getPrototypeOf trap、抛错 flatMap getter、自定义 flatMap 函数、原始值帧 node 与非法 type 帧 node 七类边界，总计 8 accepted / 19 rejected / 30 values；契约仍 28 个，全量 215（自动 216）。
- 验证：契约 28/28；夹具 8/19/30；全量 215/215（13525.0394ms，自动 216/216）；smoke 8/1；bundle 269861 bytes / sha256 `d0db0db6001468fe43713318f6cdeffb9852100f0b6a2a41362981f76972bd89`；`docs/e2e/0.14.32.json` 64 项检查全 true。

## 0.14.31 - 2026-12-01

- 数组输出契约与对象分支对齐：`sanitizeOutput` 检查数组原型、非索引自有键与索引 getter，严格模式抛 `invalid_tool_output`、修复模式删除额外键并告警，null 原型数组与非法 getter 归为无损校验错误；`validateOutput` 对稀疏/额外键报宿主同款 `dense lossless JSON array`，对 null 原型或 getter 报 `lossless JSON value`。
- 宿主夹具新增 5 类数组边界（额外键、非枚举键、symbol 键、索引 getter、null 原型），总计 8 个 accepted schema、19 个 rejected 写法与 23 个代表值；契约用例增至 28 个，真实宿主与 `npm run test:fixture` 逐字一致。
- `scripts/e2e.mjs` 只使用工作目录内隔离的 `DSH_HOME`，不再删除调用方传入的 `DSH_HOME` 或未标记目录；新增 `scripts/e2e-safety.mjs`：拒绝根目录、home、仓库和非空且无标记的工作目录，每次删除前校验目标位于工作目录内，只清理带 `.dsh-http-request-visual-e2e-work` 标记的工作目录。
- E2E 新增 host store 字节数与文件大小相等、final store 字节数、tool store 的 revision/projects/history/requests/flows/flowRuns 计数检查；`--evidence` 把测试与 smoke 摘要写入结果，提交的 manifest 就是 runner 原样输出（64 项检查，相对路径，含 `allTrue`）。
- 验证：契约 28 个、全量 215 用例（自动发现 216）；`npm run test:fixture` 8/19/23，真实宿主同；bundle 269861 bytes / sha256 `4097e820bde329b9a49295d5d0dadeff4be1c2a3742b970533224b18947f0742`；`docs/e2e/0.14.31.json` 含 64 项检查。

## 0.14.30 - 2026-12-01

- 公开投影的 null 清理补到 `assertionFailures`：`publicHistory`、`publicHistoryError`（含 `details`）、`publicRun`、`publicFlow`、`publicSuite` 与 `publicCase` 在断言失败列表缺失时删除该字段，不再把 schema 未声明的 null 交给调用方。
- 本地输出契约镜像补齐宿主对自有键的要求：非枚举键与 symbol 键按有损处理，`isJsonValue` 不再误判为无损，`sanitizeOutput` 在修复模式删除键并告警、严格模式抛错；抛错 getter 包装为 `OutputContractError`，校验失败按 object/array/普通值分别返回宿主同款 `must be a lossless JSON object` / `dense lossless JSON array` / `lossless JSON value`。
- 宿主夹具扩到 18 个代表值，新增非枚举键、symbol 键与抛错 getter，本地镜像和真实 `@deepseek-ai/dsh-tools` 0.2.2-rc.5 逐字一致（8 accepted / 19 rejected / 18 values）。
- `scripts/e2e.mjs` 使用工作目录内的隔离 DSH profile（`work/dsh-home`、junction 到仓库），不再复用或创建真实 `~/.dsh`；host 计数显式校验初始 0、最终 1，新增 `finalStoreBytes`、request 必须为普通对象、tool 默认 request 必须是普通对象，`allTrue` 参与 PASS，复现命令改用 `DSH_BIN`/`DSH_TOOLS_ENTRY`，并新增 `npm run e2e`。
- 真实 E2E 55 项全通过；契约 27 个、全量 214 用例（自动发现 215）；bundle 269861 bytes / sha256 `0d44cee5f0de1d48e9f6a0d17ca392e05fc5273732e7cd3811e42d5138cae122`；`docs/e2e/0.14.30.json` 含 55 项检查。
## 0.14.29 - 2026-12-01

- 公开投影统一清理 null 断言：`publicRequest`、`publicHistory`、`publicFlow`、`publicRunRequest`、`publicRun`、`publicCase`、`publicSuite` 在断言不存在时删除 `assertions`，store 与工具结果不再出现 `assertions:null`（`assertionFailures` 的清理在 0.14.30 补上）。
- 本地输出契约镜像补齐宿主边界：跨 realm 普通对象按 object 处理；稀疏数组先跳过空洞再按宿主文案报 `must be a dense lossless JSON array`；抛错 getter 归为 `must be a lossless JSON value`，不再误抛内部异常。
- `scripts/e2e.mjs` 可移植：`DSH_BIN` 或参数覆盖（`DSH_TOOLS_ENTRY` 从 0.14.30 起支持），默认 repo-local 工作目录，`--keep` 生效，host 计数改读 `health.store`，递归扫描 raw store 的 null 断言，并新增 flow save/step 检查（48 项）。
- 安装包内可运行测试：`test/` 与 `build.mjs` 随包发布；宿主夹具脚本改用 repo-local 临时目录，不再依赖可写的 OS temp；CI 两个平台都执行 `test:fixture`，配置 `DSH_TOOLS_ENTRY` 后额外跑真实宿主校验。
- 契约测试 27 个（新增稀疏数组、跨 realm、抛错 getter、公开投影 null），全量 214 用例（自动发现 215）；bundle 269861 bytes / sha256 `c8c1c2cf16cb40bb7c59ec7146d98242e904fc7dff1d171b22e3b5d79ae53708`；`docs/e2e/0.14.29.json` 48 项检查。
## 0.14.28 - 2026-12-01

- 本地输出契约镜像重写为与 `@deepseek-ai/dsh-tools` 0.2.2-rc.5 逐字一致：`required`、`enum`、`const`、`description`/`title`/`default`/`examples` 注解、循环引用与错位 `properties`/`items` 全部按宿主规则和文案拒绝。
- 八个工具注册时真正执行 `assertSupportedOutputSchema`，文档与实现一致；`publicRunRequest` 与 `publicRun` 的步骤断言同时抑制 `null`，schema 声明 object 时不会再收到 null。
- 宿主夹具扩到 8 个可接受 schema、19 个应拒绝写法与 15 个代表性输出；新增 `npm run test:fixture`，不依赖 DSH 即可在 Windows/Linux 复验，两个 CI job 都会执行。
- `scripts/` 与夹具进入发布包；新增可提交、可重跑的 `scripts/e2e.mjs`（46 项检查），真实启动 0.14.28 宿主并覆盖 HTTP 发送/dryRun、8 个工具、flow 保存/运行与真实宿主 schema/value 校验。
- 契约测试 25 个，全量 212 用例（自动发现 213）；bundle 269861 bytes / sha256 `b640141dea6362fa08730d204e072ab8a108efd4b9bd101f5f938c537c563326`；`docs/e2e/0.14.28.json`。
## 0.14.27 - 2026-11-30

- 本地 schema 镜像与真实 DSH 宿主对齐：拒绝 type 与 oneOf 并存、单分支 oneOf、缺 type/oneOf 的约束节点，以及错位的 properties/items；`const` 按 JSON 深比较校验。
- `publicSendResult` 的 `assertions`、`request.assertions` 与 `failure.assertionFailures` 同时抑制 `null`，避免 schema 声明 object 却收到 null。
- 新增真实宿主夹具 `test/fixtures/dsh-schema-contract.json`（@deepseek-ai/dsh-tools 0.2.2-rc.5）：8 个可接受 schema、7 个应拒绝 schema、8 个代表性输出；`scripts/host-contract.mjs --write/--check` 可重新生成与复验，并新增 `npm run test:host`。
- 契约测试从 22 增至 25 个：本地镜像拒绝宿主持有的写法、`const` 深比较、本地与宿主夹具逐项一致；全量 212 用例（自动发现 213）。
- 新增 `.github/workflows/ci.yml`：Windows 跑单测/冒烟/构建并检查 client.js 无漂移，Linux 跑契约测试。真实 E2E 32 项通过；bundle 269861 bytes / sha256 `c37abf8b36a939972a65a8827ed291926dcea8466faeb7957e2b914c3827cd6d`；`docs/e2e/0.14.27.json`。

## 0.14.26 - 2026-11-30

- 收紧工具输出契约 schema：发送的 `callId`/`historyId`、history 的 `projectId`/`next` 改用 DSH 宿主支持的精确匹配 `oneOf` 可空写法，不再使用宿主会拒绝的 type 数组。
- `sanitizeOutput` 在严格与生产模式都拒绝顶层 `undefined`；`__proto__` 作为普通自有键保留，不再污染原型；生产模式的修复通过 `onRepair` 按 path+kind 去重后打印一条 `output repaired` 告警。
- 新增 `assertSupportedOutputSchema` 与 8 个工具 schema 子集校验，防止以后再次引入宿主持有的 JSON Schema 关键字。
- `test/contract.test.mjs` 从 17 增至 22 个用例：顶层 undefined、`__proto__` 自有键、`onRepair` 路径、nullable `oneOf` 精确匹配与 8 个工具 schema 子集；全量 209 用例（自动发现 210）。
- 真实 E2E 22 项通过；bundle 269861 bytes / sha256 `e87f1ae358c2e3a2ce3302d5c318207dc16f2b8b3e435c9f756e421a56a3b134`；`docs/e2e/0.14.26.json`。

# Changelog

## 0.14.25 - 2026-11-30

- 修复 `http_visual_send` 默认返回（`select=all|body|headers`）与 `dryRun` 的 `invalid output: value is not lossless JSON`：`publicSendResult` 不再把 `request.assertions`、`failure.assertionFailures` 写成显式 `undefined`，只有实际存在时才写入并保留自有属性。
- 新增 `src/host/output-contract.js`：在 8 个工具注册边界统一做无损序列化检查；生产模式删除 undefined 对象键、数组洞转 null、NaN/Infinity 转 null，`DSH_HTTP_VISUAL_STRICT_OUTPUT=1` 时直接抛出带 JSON path 的 `invalid_tool_output`。
- `http_visual_send` 的 `callId`/`historyId` 与 `http_visual_history` 的 `projectId`/`next` schema 允许 `null`（dryRun、project=all、无下一页），不再与运行值冲突。
- 新增 `test/contract.test.mjs` 17 个契约用例，覆盖 send 默认/select/fields/失败/网络错误/dryRun/幂等、history 全项目与分页、list/context、save/assets、flow save/run、flow/test list，并用 `assertLossless` + `validateOutput` 直接校验工具输出；204 用例（自动发现 205）。
- 真实 E2E 47 项全通过；bundle 269861 bytes / sha256 `79eca2987bfd1dc470572b278759445ed7f9bfbd2d5d7659d09c5b9bfcf61c98`；`docs/e2e/0.14.25.json`。

## 0.14.24 - 2026-11-30

- 修复 0.14.23 仍存在的 assert 与 rename 窗口：新增跨进程 `.lock.commit` 提交保护锁，`writeAtomic`/`writeAtomicSync` 在 guard 内完成锁归属检查与最终 rename，旧 draft 不能在被 stale takeover 后静默覆盖新 revision；guard 自身是 stale 时按锁记录回收，2 秒超时返回 409 `store_busy`。
- `restoreQuarantine` 在 link 后记录 inode/dev，并在清理前重新 `lstat`；只有仍是自己 link 的副本才删除，另一进程在此期间新建的活锁不会被误删。
- `releaseStoreLock` 的 rename、隔离、标记与清理都放进同一 guard；释放流程不再与 stale takeover 交错。
- 新增 3 个 store 回归（提交前锁被移走返回 409、stale guard 回收、restore 期间新建的锁存活）；187 用例（自动发现 188）、真实 E2E 27 项；bundle 269861 / sha256 `d604ef2f41147680e8be1eb371b359c7086982ba318a46734bc0d42a170d235e`；`docs/e2e/0.14.24.json`。

## 0.14.23 - 2026-11-30

- 修复 0.14.22 release 清理后 restore 仍可能复活已完成 writer 的锁：release 在锁被移走、rename 失败或误移他人锁时写 `<lock>.released.<token>` 标记；`restoreQuarantine` 在 `linkSync` 前后都检查 token 与标记，token 为空或已 released 的副本直接删除，不再留下带活 pid/token、永久 409 的锁。
- `saveStore` 在 `activeLock` 非空但已不属于本进程时立即返回 409 `store_busy`，不再重新取锁用旧 draft 覆盖新 revision；`withStoreLockSync` 同样 fail closed。
- 撤销 0.14.22 rename 后的第二次 `assertActiveLockOwned()`：锁已被接管但文件已提交时不再误报失败；提交前仍在同一同步 turn 校验并 rename，rename 失败清理 `.tmp-*`。
- 新增 4 个 store 回归（丢失锁不重取、提交后不误报失败、release 标记、延迟 restore 不复活）；185 用例（自动发现 186）、真实 E2E 25 项；bundle 269861 / sha256 `87222e1317b1c9486d931d15470e0f9e80db0f5e1efa0dae030ff1699afb57e0`；`docs/e2e/0.14.23.json`。

## 0.14.22 - 2026-11-30

- 修复 0.14.21 的 release 清理竞态：`removeOwnLockArtifacts` 不再只读一次主锁，而是最多 4 轮扫描主路径与 `.stale.*`/`.release.*` 隔离副本，删除仍带本进程 token 的锁；即使 restore 在清理期间把副本 link 回主路径，也会在下一轮清掉，不再留下永久活锁。
- `writeAtomic`/`writeAtomicSync` 把最终 `renameSync` 与 `assertActiveLockOwned()` 放在同一个同步 turn，rename 后再次确认；锁被旧 stale snapshot 接管时返回 409 `store_busy`，不再双写丢 revision，rename 失败会清理临时文件。
- `restoreQuarantine` 不再用 existsSync+rename fallback 覆盖新锁，只 `linkSync` 恢复隔离副本；`takeOverStaleLock` 在 rename 前复核 snapshot；`touchStoreLock` 从偏移 0 写回并 ftruncate；`saveStore`/`saveStoreSync` 在无 `activeLock` 时自行取锁；`persistAssertionIds` 保留 `StoreError` 的 409/503。
- 新增 store 回归 `release removes a lock restored during its cleanup sweep`；181 用例（自动发现 182）、真实 E2E 23 项；bundle 269861 / sha256 `31cd6d0415c01e79af3b915203bb5873a862572a81d20716c11b59e1194858d9`；`docs/e2e/0.14.22.json`。

## 0.14.21 - 2026-11-27

- 修复 0.14.20 stale takeover 的恢复/释放竞态：release 在 ownership 检查后发现锁已被移走时，按 token 清理主路径与 `.stale.*`/`.release.*` 隔离副本，不再让已结束 writer 的副本被恢复成活锁。
- 新增 `assertActiveLockOwned()`：异步与同步 `writeAtomic*` 在最终 rename 前确认当前进程仍持有锁；锁被接管时旧 writer 返回 409，不再继续写回旧 revision。
- `withStoreLockSync` 在锁内设置 `activeLock`，同步迁移写回也受同一 guard 保护；`touchStoreLock` 打开 fd 后再次解析并比较 token。
- 新增 4 个 store 回归：原地写入 live token 的锁被恢复、不可读锁不按 stale 处理、release 清理被 stale takeover 移走的自己的锁、release 清理 owner 写入期间被移走的锁；180 用例（自动发现 181）、真实 E2E 35 项；bundle 269861 / sha256 `859413f109eef4206b9a7b97eb6e6d62bfaa1d09846e71c7d38582c1e8a51e42`；`docs/e2e/0.14.21.json`。

## 0.14.20 - 2026-11-27

- stale lock 接管改为原子 rename + inode/token 复核：只接管 owner 进程已不存活（或没有 pid）且年龄超过阈值的锁；rename 到隔离路径后再次核对 inode/dev/token，发现已被其他进程替换就放回并继续等待，不再按路径 unlink 别人的新锁。
- `releaseStoreLock` 同样先 rename 再核对 token，只有确实是自己的锁才删除；`touchStoreLock` 通过已打开的 fd 复核 token，避免心跳把旧 token 写进新锁。
- 新增 4 个 store 回归：活但老的锁不被抢占、无主 stale 锁可接管、takeover 期间被替换的锁会恢复、release 的 ownership 检查后替换不会删除新锁；176 用例（自动发现 177）、真实 E2E 22 项；bundle 269861 / sha256 `4ac0a79018280e84e76914fa71d7e144683dfd2bda44380afd86907afc32a115`；`docs/e2e/0.14.20.json`。

## 0.14.19 - 2026-11-27

- 未知年龄的锁不再按 stale 删除：`lstatSync` 失败时 `age` 保持非有限值，`stale` 只在 `Number.isFinite(age) && age > LOCK_STALE_MS` 时为 true；此时不会 `unlinkSync` 一个可能仍被其他进程持有的锁，而是等待到 deadline 返回 409 `store_busy`。
- 新增测试钩子 `setLockLstatForTests` 模拟锁元数据不可读，断言 async mutation 保持锁文件并快速 409；悬空 symlink/junction 与 `EISDIR`/`EEXIST` 占用的 0.14.18 行为保留。
- 回归与证据：172 个测试（自动发现 173）、真实 E2E 16 项；bundle 269861 bytes / sha256 `a234be6d19d4c14df109f03c272b1d886629c8c9ce024ebed6c2209f18211212`；`docs/e2e/0.14.19.json`。

## 0.14.18 - 2026-11-27

- stale lock 的探测改用 `lstatSync`，悬空 symlink/junction 现在被视为锁占用而不是读取失败：异步与同步两条获取锁路径都不再在 `stat` 异常时 `continue`，而是按 `age=Infinity` 继续走 stale unlink 或 deadline，最终返回 409 `store_busy`，不再永久自旋或冻结事件循环。
- `openSync` 除 `EEXIST` 外也把 `EISDIR` 当作锁占用（Windows junction），悬空锁路径保持原样供排查；CLI 导出约 5 秒后 exit 2，宿主 mutation 返回 409。
- 回归与证据：171 个测试（自动发现 172）、真实 E2E 16 项；bundle 269861 bytes / sha256 `dbca588080650ec1be5aa0d9daff3a869ff3a408000d06cd8d0129fffca90e89`；`docs/e2e/0.14.18.json`。

## 0.14.17 - 2026-11-27

- v1 legacy store 迁移现在也在跨进程 store 锁内完成：锁内重新检查正式 store，迁移、备份、写回与 id 回填串行执行；两个并发 CLI 导出只迁移一次，不再用空库覆盖 revision。
- v1 迁移失败不再吞错返回空库：写盘失败返回 503 `legacy_migration_failed`（details 含 path/reason），锁竞争仍为 409 `store_busy`；stale lock 无法 unlink 时不再无限 `continue`，而是继续等待到 deadline 后返回 `store_busy`。
- 回归与证据：170 个测试（自动发现 171）、真实 E2E 17 项；bundle 269861 bytes / sha256 `c56dcab6186414639fa116a8d205ab8b3dc4dd069ece29a318d3c27694c7f7a4`；`docs/e2e/0.14.17.json`。

## 0.14.16 - 2026-11-27

- 旧库断言 `id` 的首次写回不再绕过 store 锁：`loadStore()` 发现可编辑资产缺 `id` 时先获取跨进程锁，在锁内重新读取并确认仍缺才写回；并发 PATCH 与另一个 CLI 导出不会在迁移时被整份覆盖或回退 revision。
- 同一进程已持有锁时直接写回，mutation 结束后清空 `activeLock`；写回失败返回 503 `assertion_id_persist_failed`，不再静默返回只存在于内存的随机 `id`；锁等待超时沿用 409 `store_busy`。
- 回归与证据：167 个测试（自动发现 168）、真实 E2E 28 项；bundle 269861 bytes / sha256 `d4c42f00dc7316fd6202837cd30349c6bb052679efbe38138a0ba4ba538fdc92`；`docs/e2e/0.14.16.json`。

## 0.14.15 - 2026-11-27

- 旧库（0.14.12 及更早）的断言没有 `id`：首次加载时为 `requests`/`cases`/`flows`/`suites` 的缺失断言补随机 `a_` id，并立即写回 `store.json`；后续 reload、mutation、重启与 CLI 导出使用同一组 id，旧库请求可以原样保存并还原 secret，不再因为每次读取重新生成 id 而返回 409 `masked_value_unresolved`。
- 扫描只覆盖可编辑资产，历史与流程运行快照不补 id、不触发重写，避免旧证据导致每次读取都写盘。
- 回归与证据：166 个测试（自动发现 167）、真实 E2E 22 项；bundle 269861 bytes / sha256 `c02fa4ee65e1919193e072ae9c4d9f8db1e293da94380ae49da2da52cf820529`；`docs/e2e/0.14.15.json`。

## 0.14.14 - 2026-11-27

- 断言 `id` 改为随机生成（`a_` + 16 位随机 hex），不再由 `expected` 派生；公开投影中的 `id` 不能用于离线校验低熵 secret，内容相同的请求也不会再碰撞同一 `id`。
- 按 `id` 还原时同时要求 `type`/`op`/`path`/`header` 未变化；修改断言 target 后仍提交 `***` 返回 409 `masked_value_unresolved`，不会把旧 secret 还原到 `X-Public`/status 等非敏感断言，也不会进入 `/state`、报告或导出。
- 带非空 `id` 的任何未还原 `***` 都 fail closed（包括 create 路径的 status 断言）；工作区导出保留断言 `id`，与 `docs/DATA-MODEL.md` 的实现说明一致。
- 回归与证据：163 个测试（自动发现 164）、真实 E2E 31 项；bundle 269861 bytes / sha256 `eaeaf16efb8cf3e32a41831529629a0d46e5e59e01625388f1c2d33fb63d3857`；`docs/e2e/0.14.14.json`。

## 0.14.13 - 2026-11-27

- 每条断言在归一化时获得稳定 `id`（由 `type`/`op`/`expected`/`path`/`header`/`enabled` 的存储原值生成 16 位指纹，不含 secret）；掩码回写优先按 `id` 匹配，其次才回退到旧库的“完整目标序列 + 位置”，删除同目标一条再新增同目标一条、或重排同目标断言时不会再把被删条目的 secret 写进剩余断言。
- 新增但仍为 `***` 的同目标断言无法继承旧 secret，保留 `***` 并返回 409 `masked_value_unresolved`（`details.field` 指向断言或套件/流程步骤）；`createRequest`/`createCase`/`createSuite`/`createFlow` 也拒绝持久化无法还原的 `***`。
- 回归与证据：161 个测试（自动发现 162）、真实 E2E 21 项；bundle 269861 bytes / sha256 `bf861db6d1f77efdd6d24b8a5186bb94289c88acac8c5b6ece1bb477e633c997`；`docs/e2e/0.14.13.json`。

## 0.14.12 - 2026-11-27

- 掩码断言回写的位置判断改为要求整段 `type`/`op`/`path`/`header` 目标序列一致：等长的“删除一条 + 新增一条”不再沿用旧索引，重复目标保留 `***` 并返回 409 `masked_value_unresolved`，不会把被删条目的 secret 写进剩余断言。
- 同长度的原地更新仍按位置还原；纯删除、重排或目标序列变化时只允许唯一目标匹配，无法唯一匹配则 fail closed；仅追加第三条同目标断言也会 409，需要重新填写该值。
- 回归与证据：156 个测试（自动发现 157）、真实 E2E 12 项；bundle 269861 bytes / sha256 `cc9d4c4410722addc2c18587e5b28824c1cdf2b6665831c8b7600d957c7cc716`；`docs/e2e/0.14.12.json`。

## 0.14.11 - 2026-11-26

- 掩码断言回写的数组长度变化时不再按旧位置匹配：删除同目标两条断言中的一条会保留 `***` 并返回 409 `masked_value_unresolved`，不再把剩余断言恢复成被删条目的值；同长度仍按位置与 `type`/`op`/`path`/`header` 精确还原。
- 发布一致性：补齐此前只在工作区存在的 `/events` 修复（在写 SSE 头前加载 store），确保 git HEAD、工作树与 tarball 的 `src/host/routes.js` 一致。
- 回归与证据：155 个测试（自动发现 156）、真实 E2E 29 项；bundle 269861 bytes / sha256 `41475356bfa1dedca09dc01d817446993ecf4845b7a04728b84b989a489b4964`；`docs/e2e/0.14.11.json`。

## 0.14.10 - 2026-11-26

- 掩码断言回写先按数组位置匹配，并要求 `type`/`op`/`path`/`header` 一致；同一目标的多条断言不再把后一条恢复成第一条，无法唯一匹配仍返回 409 `masked_value_unresolved`。
- 编码表单预览不再跳过短 secret：`a/b` 这类 3 字符变量也会同时替换原值与 `a%2Fb`，`dryRun`、成功与网络失败三条路径一致。
- `paginationToken` 与 `pageToken`/`nextPageToken`/`continuationToken`/`syncToken` 一样视为分页游标，URL、历史与导出保持可读；显式 `sensitiveHeaders` 仍优先。
- 回归与证据：154 个测试（自动发现 155）、真实 E2E 27 项；bundle 269861 bytes / sha256 `879378ce68800794851d44524562612c8c0bea3e43d4ff7802f6a8c75d91f244`；`docs/e2e/0.14.10.json`。

## 0.14.9 - 2026-11-26

- `http_visual_send` 的 `result.assertions`、`failure.assertionFailures`、`details.failedAssertions` 与 `error.details.failedAssertions` 统一按项目敏感名打码 expected/actual；内部 `historyRequest` 不再进入工具返回或客户端结果。
- urlencoded 请求体预览同时替换原始值、`encodeURIComponent` 与 `URLSearchParams` 编码变体；secret 含 `+`、`/`、`=`、`&` 时不会以百分号编码漏出。
- `publicStore`、`listCases`/`listSuites`、flow list/run/save 与幂等复用投影统一带项目上下文，`/state`、`formatTestRun`/`formatFlowRun` 的断言值不再遗漏；自定义 `sensitiveHeaders` 覆盖所有公开投影。
- `pageToken`/`nextPageToken`/`continuationToken`/`syncToken` 视为分页游标而非秘密；显式 `sensitiveHeaders` 仍优先。普通游标在 URL、历史、导出与状态中保持可读。
- 掩码断言 expected/actual 回写时按索引与断言来源精确还原原始值；无法匹配的敏感 `***` 返回 409 `masked_value_unresolved`（`details.field=assertions`），不再把占位符写回 store。
- 回归与证据：153 个测试（自动发现 154）、真实 E2E 67 项；bundle 269859 bytes / sha256 `82cf8da1333b9053741f91c458c41b3620a285a994541e7c8bd2a9ea90f18c01`。

## 0.14.8 - 2026-11-26

- 请求体预览统一走 `maskBodyPreview`：`dryRun`、成功响应与网络失败三处的 `request.bodyPreview` 都会把本次解析出的 secret 变量替换为 `***`，不再只截断原文。
- 幂等复用返回投影后的历史：复用命中时 `request` 走 `publicHistory` 与正文脱敏、`failure.url` 打码；历史落盘的顶层 `url` 改用已脱敏的 `historyRequest.url`，不再保存解析后的 raw URL。
- 断言投影补齐：`publicRequest`、`publicRun`、`publicCase`、`publicSuite` 与流程步骤的 `assertions` 按项目 `sensitiveHeaders` 与内置敏感名打码 expected/actual。
- 敏感 query 名改为后缀匹配：`accessToken`、`clientSecret`、`session_token`、`X-Amz-Signature`、`X-Amz-Credential` 等无需逐个登记即打码；`bot123456:{{token}}` 这类占位符不再被提前打码。
- `http_visual_assets` 的 request 保存/更新先规范化输入：对象形式的 `headers`/`params`/`variables`、body wrapper 与 assertions 不再被静默丢弃；报告与导出正文脱敏会带上项目 `sensitiveHeaders`。
- 150 tests（`node --test` 自动发现 151），bundle 269859 bytes / sha256 `33fc20fc37f903a396663d3e685fb016c928746bf3fd46829d2839727f091d67`。

## 0.14.7 - 2026-11-26

- 发送与记录投影补齐隐私缺口：`send` 的最终请求 URL、失败 `failure.url`、重定向 `from`/`to`、未跟随的 `Location`、`dryRun` URL 与响应头都在返回前按项目 `sensitiveHeaders` 打码；历史与 `/state` 的 `response.redirects`、params/variables 同步投影。
- `send requestId` 与 `dryRun` 都要求可解析的项目：跨项目 404 `request_project_mismatch`，无项目 400 `project_required`。请求、用例与套件的 `rev` 现在持久化，`deleteCase` 禁用步骤并 bump 套件 `rev`，陈旧 `baseRev` 返回 409。
- 掩码回写更严格：URL 与参数精确匹配时还原原值，参数无法还原返回 409 `masked_value_unresolved`（URL 仍为 `masked_url_unresolved`）；`publicRequest` 保留 `{{var}}`，`publicHistory` 同时打码 params/variables。
- 路径 token 只按整段匹配（`sk-learn`、`task-management` 不误伤，`sk-live-body-42` 仍打码）；`http_visual_test` 同时给 case+suite 返回 400 `invalid_arguments`，资产按全量 store 查找。
- 150 tests（`node --test` 自动发现 151），bundle 269859 bytes / sha256 `3776bca9ef9998e4d72f07b1d78999a16fa4cdbc21824b64d466dacc1f2ec5c3`。

## 0.14.6 - 2026-11-26

- URL 路径凭据识别改为整段匹配：`task-management`、`risk-assessment`、`sk-learn` 等普通单词不再被当成 `sk-`/`rk-` token 打码；Slack webhook、`/bot<id>:<token>`、userinfo 与敏感 fragment 仍按凭据处理。
- 请求 `rev` 现在真正持久化：`normalizeRequest` 不再把它重置为 1，读回后带原 `baseRev` 的第二次更新可以继续，而不是误报 409。
- `http_visual_send` 带 `requestId` 时校验项目归属，跨项目返回 404 `request_project_mismatch`；更新/发送时提交服务端生成的掩码 URL 会精确还原原值，无法还原返回 409 `masked_url_unresolved`，不再把 `***` 持久化。
- 读取投影保留 URL 模板 `{{var}}`；成功/失败/`dryRun` 的最终请求 URL、`failure.url` 与重定向 `from`/`to` 都在引擎层打码，历史与 `/state` 的 `response.redirects` 同步脱敏。`http_visual_test` 同时给 `case` 与 `suite` 返回 400 `invalid_arguments`，资产按全量 store 查找，不受 200 条列表上限影响。
- 147 tests（`node --test` 自动发现 148），bundle 269800 bytes / sha256 `b6351d0cda8d8b702b308d251717a48d478a847b7f098db1346f2f37892ec8f7`。

## 0.14.5 - 2026-11-26

- URL 脱敏改为只命中真实凭据：普通资源路径（如 `/services/healthcheck`、`/v1/projects/<id>`、40 位 commit id）保持可读；Slack webhook、`/bot<id>:<token>`、URL 用户名/密码与 `#access_token=` 片段仍打码，模板变量 `{{var}}` 保留。
- 历史 `masked` 现在覆盖路径/用户名/片段打码：这类快照复跑返回 409 `replay_needs_saved_request`，不再静默使用 `***`；更新请求时若提交的是服务端生成的掩码 URL，会还原原始 URL。
- `http_visual_flow` 的 run/save 必须解析到一个项目，跨项目 requestId 返回 400 `request_project_mismatch`；旧流程里的跨项目步骤在发送前直接失败。`http_visual_test` 的 list 可用 all，run/report 必须有明确项目，report 校验 run 的项目归属（404 `run_project_mismatch`），项目名写错返回 404 而不是静默全局。
- 旧 `http_visual_test` action 的死代码分支删除；工具层 `{type:"urlencoded",raw:"a=1&b=2"}` 能解析成表单行发送，不再得到空 body。
- 144 tests（`node --test` 自动发现 145），bundle 269800 bytes / sha256 `175a329c6171227b5d4ac58e573571762b5867ec19097717bd411cd218bd9f12`。

## 0.14.4 - 2026-11-26

- URL 路径凭据也进入脱敏：/services/<workspace>/<channel>/<token> 这类 Slack webhook、/bot<id>:<token>/...、长随机段在 /state、证据报告与工作区导出中保留主机但打码路径；项目 sensitiveHeaders 之外的自定义敏感 query 名也参与导出打码。
- XML 脱敏补齐属性与自闭合标签：<password value="..."> 的属性值、<password value="..."/> 都输出 ***，不再出现 bodyRedacted:false 但正文仍带明文。
- /state 与历史投影按项目敏感名打码断言的 expected/actual 和 failedAssertions（按 index 关联原断言），与报告、导出一致；自定义敏感头也应用到 /state。
- 作用域收紧：http_visual_history get 与 http_visual_send historyId 必须解析到明确项目，跨项目返回 404 history_project_mismatch；assets 的 get/update/delete/promote 与 save historyId 缺项目时 400 project_required；0.14.0 v2: 指纹缺环境 rev 时不再静默复用。
- http_visual_test 的旧 14 个 action 不再执行，直接返回 400 deprecated_action 并指向 history/assets/send；/events 先加载 store 再写 200；删除用例后界面提示受影响的套件并禁用步骤显示锁定说明。
- 141 tests（node --test 自动发现 142），bundle 269800 bytes / sha256 822a307f4c21514eef4bd95ba56746412a2825464e6b2f8a420e86afd5a5695d。

## 0.14.3 - 2026-11-26

- 脱敏补齐复审缺口：数组元素、嵌套对象值、带属性/CDATA 的 XML 密码标签、`tok-3` 这类短前缀 token，以及 `privateKey`/`signingKey`/`accessToken` 断言 path；`Authorization: Bearer ...` 只保留 scheme。
- 证据报告与工作区导出按项目 `sensitiveHeaders` 判定敏感断言：`x-trace` 等自定义头的 expected/actual 输出 `***`，导出同样打码 `assertions[].expected`。
- `http_visual_assets` 在 `project=all` 或未解析到项目时，对 get/update/delete/promote 与 `kind=request action=save historyId` 返回 400 `project_required`，不再跨项目读写；`http_visual_history get` 显式指定项目时校验条目归属。
- 0.14.0 的 `v2:` 幂等指纹只在同一环境 rev 下复用，环境 secret 轮换后同 key 返回 409；`/evidence/report` 缺少 projectId/sessionId 返回 400；导出 CLI 无项目时 exit 2，`--help` 仍为 0。
- 141 tests（`node --test` 自动发现 142），bundle 268789 bytes / sha256 `fd585eabdde026a30ccbdbf862dbfe29e78557e85647d74f06408f2f951d6d4a`。

## 0.14.2 - 2026-11-26

- 脱敏覆盖扩展：工作区导出与证据报告识别 camelCase 私钥键（`privateKey`/`signingKey`/`apiKey`）、JSON 字符串里的 `Bearer ...`、XML 密码标签、裸 `tok-`/`sk-`/JWT/AWS 凭证；`{{var}}` 占位符始终保留。断言 path/header 命中敏感名时 expected/actual 一律输出 `***`。
- `assets` 的 get/update/delete/promote 校验资产与历史所属项目，跨项目返回 404 `asset_project_mismatch`；`deleteCase` 会禁用所有引用步骤（包括仍带 `requestId` 的步骤），避免套件静默失去断言。
- 0.14.0 写入的 `v2:` 幂等指纹继续兼容，升级后同键同请求仍复用证据；项目 `retention.maxHistory` 高于 200 时不再被全局默认截断。
- 工作区导出 `formatVersion` 升到 2（步骤字段统一为 `enabled`）；新增 schema v5 → v6 迁移测试；140 tests（`node --test` 自动发现 141），bundle 268789 bytes / sha256 `e66a08379f48be4e9920a7ac565a9267f060f592a0783caa96944818ec65f4df`。

## 0.14.1 - 2026-11-26

- Privacy hardening after the 0.14.0 review: workspace exports redact
  sensitive keys inside JSON bodies, sanitize urlencoded/formdata rows and
  omit binary payloads; session reports redact response bodies and assertion
  actual/expected values; HTML keeps tables and fenced code blocks.
- Project retention is enforced: `historyDays` / `maxHistory` now prune on
  every write and immediately after a settings PATCH; `captureBodyBytes: 0`
  stays 0, and workspace exports no longer embed the local project path.
- Flow and suite runs honor project `sensitiveHeaders` and
  `captureBodyBytes`; `publicRun` applies project headers to legacy runs too.
- Suites validate request/case project ownership on save and at run time
  (`case_project_mismatch` / `request_project_mismatch`); deleting a project
  cascades its cases and suites.
- Idempotency fingerprints (`v3`) include the resolved environment revision
  and variable hash, so rotating an environment secret cannot silently reuse
  stale evidence.
- `--out -` writes the export to stdout; unknown project report requests
  return 404; the `http_visual_flow` docs now point to `http_visual_assets`.
- 139 tests (140 when `node --test` also picks up `test/smoke.mjs`),
  bundle 268789 bytes / sha256
  `598f8ff93f33941ca602e73fb0d5b9a1d92252d49d942e26198cd28b1dcebb7e`, 0.14.1
  docs and release package.

## 0.14.0 - 2026-11-26

- Evidence reports: `GET /evidence/report` renders the current project or
  session as Markdown or a self-contained HTML report, including failed
  assertions, response previews, run baselines/comparisons and reproduction
  commands. It is read-only and never writes history.
- Workspace export: `GET /workspace/export` and the new
  `dsh-http-visual-export-workspace` CLI produce a deterministic, git-friendly
  JSON pack (sorted ids, no timestamps or run status, secrets blanked,
  sensitive values masked, `{{var}}` preserved) with a SHA-256 digest.
- Agent replay: `http_visual_send` accepts `historyId` to replay recorded
  evidence through the same output budget; missing `fields` paths are
  reported in `fieldsMissing`. `http_visual_assets kind=request action=save
  historyId=...` promotes evidence directly.
- Trust fixes: project `settings` are PATCHable and actually drive body
  capture and sensitive-header masking; idempotency fingerprints include the
  environment and call overrides and are serialized per key; suite steps must
  target exactly one request or case; deleting a referenced request returns
  409 `request_in_use`; masked templates cannot be saved as requests;
  `updateCase` enforces project ownership; history no longer silently spans
  projects and its cursor survives same-millisecond rows.
- `http_visual_test` exposes only `run/list/report`; legacy actions still
  execute but return a `deprecated` pointer and are removed in 0.15.0.
- 136 tests (137 when `node --test` also picks up `test/smoke.mjs`),
  0.14.0 docs and release package.

## 0.13.0 - 2026-11-26

- Evidence read path: new read-only `http_visual_history` with `get`,
  `list` and `session`; it never sends a request, writes the store or
  publishes a live event. `get` returns the request fingerprint, response
  `bodySha256` / `bodyBytes` / `bodyTruncated` / `contentType`, tool and
  parent history, and clips bodies with `maxBodyChars` / `fields`.
- Send controls: `http_visual_send` accepts `select` (`summary` / `body` /
  `headers` / `all`), `fields`, `maxBodyChars`, `dryRun` and
  `idempotencyKey`. A dry run resolves variables, checks the network policy
  and returns the prepared request without sending or writing history. The
  same idempotency key reuses the original evidence without another network
  call; a different request under that key returns 409
  `idempotency_conflict`. `next` points an agent at history and promote.
- Asset management: new `http_visual_assets` covers requests, cases and
  suites with `list/get/save/update/delete/promote`; deletes require
  `confirm: true`, and promote turns a history row into a reusable request.
  `http_visual_test` is narrowed to `run/list/report`; its old case/suite and
  replay/promote actions remain as deprecated aliases.
- History provenance: entries now record `tool`, `runId`,
  `parentHistoryId`, idempotency key, request fingerprint, response body hash
  and byte count, body truncation state, content type and timings.
- Store schema v6 adds project `settings.captureBodyBytes`,
  `settings.sensitiveHeaders`, `settings.retention`, case
  `sourceHistoryId` and suite `baselineRunId`; v5 stores are backed up as
  `.v5.bak` before migration.
- Evidence drawer: copy a bug report from any history row; a row linked to a
  saved request can create a case directly.
- Tests: 131 cases across 12 files. Bundle: 268712 bytes, sha256
  de61170d861fbea96962a884a7527f0f55854abfdd750cfd465e0768b7aa5e33.

## 0.12.4 - 2026-11-26

- History masking at write time: literal Authorization/Cookie/x-api-key
  headers, sensitive query values and auth fields are replaced with `***`
  before the snapshot is stored, while `{{var}}` placeholders survive so
  variable-based templates stay promotable. Saved request templates keep
  their values for faithful replay; read projections still mask them.
- Case guard: `createCase` rejects a `requestId` from another project with
  400 `request_project_mismatch`.
- Honest empty replays: a history without a request template returns 409
  `replay_snapshot_unavailable` (or `promote_snapshot_unavailable` on
  promote) instead of pretending to replay.
- Suite selectors: `select=failed` without any run returns 400
  `no_failed_history`, and a last run with no failures returns 400
  `no_failed_steps`.
- Run counts: disabled steps are reported separately and no longer inflate
  `stepCount` or `skippedSteps`.
- Tests: 127 cases across 12 files. Bundle: 266261 bytes, sha256
  991c08e4596ecb568fbaa849c82b82acdef10f57b7f638e78618abe76b254225.

## 0.12.3 - 2026-11-26

- Promote guard: a history snapshot whose raw template still contains masked
  values is refused with 409 `promote_masked_snapshot` (with `secretKeys`)
  instead of saving a request that would replay `***`. Variable-based
  snapshots such as `Bearer {{token}}` remain promotable.
- Replay override: a changed environment with secret keys still returns 409
  `replay_environment_changed`, but an explicit `confirm: true` can proceed
  when the caller accepts the current values.
- Agent assets: `http_visual_test` now has `history`, `cases` and `suites`
  read actions; `history` returns metadata only (no request/response bodies),
  so discovery cannot flood a model context. `delete_case`/`delete_suite`
  require `confirm: true`; a case delete reports the suites whose steps were
  stripped, disables steps that have no `requestId` left, and keeps
  request-backed steps enabled with a warning. `save_case` requires a real `requestId` and returns
  `request_id_required` otherwise.
- Body edge cases: `{type:"message", body:"hi"}` is ordinary JSON rather than a
  malformed wrapper; `bodyType:"urlencoded"` with a raw `a=1&b=2` string now
  parses into form rows instead of sending an empty body.
- Short secrets: values shorter than four characters are now masked when they
  stand alone as a field or query value, instead of being stored verbatim.
- Tests: 127 cases across 12 files. Bundle: 266261 bytes, sha256
  cef38e66d64b96c0ba51e0bae61b12674b43073418e1f6069bc30271c9e90fc8.

## 0.12.2 - 2026-11-26

- Failure is actionable: when a call fails, `send` prints the failure code and
  message, the HTTP status and a 2000-character response preview in its
  `summary`; the tool result also carries a top-level `failure` object
  (`code`, `message`, `status`, `statusText`, `url`, `bodyPreview`,
  `bodyBase64`, `assertionFailures`). Successful summaries no longer repeat
  response headers and bodies.
- Assertion truth: `time` no longer accepts `eq` (0.12.1 silently treated it
  as `lte`); only `neq|gt|gte|lt|lte` are valid and anything else is rejected
  at write time and fails with a clear error at run time. Non-2xx responses
  still require a passing `status` assertion to count as expected.
- Replay provenance: history records the environment id/name/rev, non-secret
  variables, secret keys and a `masked` flag. Replay uses the recorded
  environment and variables; a deleted environment returns 409
  `replay_environment_missing`, and a changed environment with secrets returns
  409 `replay_environment_changed`. Saving a snapshot as a request now links
  the history row to that request, so the next replay uses the saved request.
- Body contract: wrappers may carry `raw`, `form`, `urlencoded`, `formdata`,
  `binaryBase64` or `body`, so `{type:"urlencoded",form:{...}}` is encoded as
  a form instead of JSON; binary bodies must be valid base64 and invalid input
  returns 400 `invalid_arguments`.
- Agent assets: `http_visual_test` adds `replay`, `promote`,
  `save_case|update_case|delete_case` and `save_suite|update_suite|delete_suite`,
  so agents can create and maintain cases/suites instead of only running them.
- SSE: events carry `id:` and the host keeps a bounded 500-event log used to
  detect gaps after `Last-Event-ID`; a gap sends `event: resync` and the panel
  refreshes its snapshots (individual events are not replayed). First open now warns when the workspace lookup fails even if
  projects already exist.
- Store accounting: the 8MB soft cap now measures the pretty-printed JSON
  bytes that are actually written (about 4.5% more than the old compact
  estimate), so trimming starts slightly earlier and the reported `bytes` match
  the file on disk. The 16MB hard cap still drops the evidence floor before it
  returns 413.
- Tests: 127 cases across 12 files. Bundle: 266261 bytes, sha256
  8e29253d72f977cab67b6ca3a026a7fa08a42f0901fc3d850c3ee135fdd5e886.

## 0.12.1 - 2026-11-25

- Assertion correctness: status and time assertions now validate and honor
  their own operators. `status` supports `eq|neq|in`; `time` supports
  `eq|neq|gt|gte|lt|lte`. Unknown combinations are rejected by send/save/flow
  save with 400 `invalid_arguments`, and legacy rows fail with a clear error
  instead of silently passing.
- Verdicts no longer turn a 500 into success on a body-only assertion: for
  non-2xx responses `verdict=passed` (and `expectedHttpFailure=true`) requires
  all assertions to pass and at least one passing `status` assertion;
  otherwise `verdict=failed`, `code=http_error`, and the message explains the
  missing status assertion.
- Replay is honest: a snapshot whose request still contains masked `***`
  values returns 409 `replay_needs_saved_request` without sending or writing
  history. The response reports `replay.snapshot` (replacing the tautological
  `redacted`), and the panel labels it "snapshot replay".
- First open: when DSH session/list lookup fails and no project exists, the
  panel shows an explicit warning instead of an unexplained empty picker.
- `send` caps summary bodies at 2000 characters while `result.response` keeps
  the 20000-character budget; `/projects` returns 405 for unsupported methods.
- Store: quota accounting uses the same pretty JSON bytes that are written
  (no ~4.5% underestimate), and a zero-byte lock window is judged by mtime so
  another process cannot delete a live lock.
- Tests: 120 cases across 12 files. Bundle: 264159 bytes, sha256
  784ce8b6ddb58b81d6ebcabf82637d0d0ccfea8b3126ee5ffc45e15687453232.

## 0.12.0 - 2026-11-25

- First open no longer asks for a workspace path. The client reads the
  current conversation directory through DSH's session/list gateway RPC and
  calls `GET /bootstrap?cwd=...&ensure=1`; the host returns the matching
  project, creating it once when absent. The selector lands on it and the
  panel reports the automatic creation. Hosts without the RPC still fall
  back to the manual picker.
- History search is server-side: `GET /history?q=` matches URL, method,
  name, id, callId, requestId, status, session and source. `POST
  /history/:id/replay` sends the saved request when `requestId` still
  resolves, otherwise the redacted history snapshot, with optional variables
  and environment; the response reports `replay.from` and `redacted`. The
  detail drawer adds "Replay this call" and reports the new status, and
  structured assertion/error objects render as readable text.
- Contract hardening: an object is a body wrapper only when it has both
  `type` and `raw`; a plain object is JSON. Unknown assertion operators are
  rejected with 400 `invalid_arguments` in send/save/flow save instead of
  falling back to `eq`. `send` exposes top-level `verdict`, `httpOk`,
  `expectedHttpFailure` and `details`; `list` returns `total` and
  `truncated`; `test` requires `caseId` for `select=case` and `tag` for
  `select=tag`, and points agents at `http_visual_flow` when a case/suite
  does not exist.
- Store resilience: unreadable files and newer schema versions return 503
  (`store_unreadable` / `store_schema_unsupported`) and keep the original
  file instead of renaming it and starting empty. Reads refresh on mtime, the
  cross-process lock carries a token with a 10s heartbeat and only releases
  its own lock, and the 16MB hard cap can trim below the 50/20 evidence
  floors before rejecting, avoiding a permanently stuck store.
- Tests: 117 cases across 12 files. Bundle: 263783 bytes, sha256
  11c57a6d46170f582ad91d468b1af2b63a2e06fac4de3252ca8a6bc4745a92db.

## 0.11.0 - 2026-11-25

- The live panel now has a **History** tab next to **Live**. It loads the
  current project's history, filters by session, `callId` and `requestId`,
  debounces the query, and keeps the live scope independent. Rows open a
  detail drawer with request/response headers and bodies, assertion
  expected/actual, errors and the evidence ids; live nodes open the same
  drawer for metadata only.
- `GET /evidence` exports the current project/session as one JSON document
  (`{ version, exportedAt, project, sessionId, counts, history, runs }`,
  `cache-control: no-store`). The panel downloads it as
  `api-console-evidence-<project>-<session>.json`. The projection masks
  secret query values, headers and auth, including the top-level `url` that
  previously bypassed `publicHistory` redaction.
- The full page and the right sidebar share one EventSource
  (`src/client/eventStream.js`): typed fan-out, one connection for every
  surface, exponential reconnect from 1s to 10s, and the last unsubscribe
  closes it. The host writes SSE through a bounded queue (64KB) and closes a
  connection whose consumer falls behind instead of growing memory.
- Store writes are asynchronous atomic writes. The 8MB soft cap trims the
  oldest history (minimum 50) and flow runs (minimum 20); a 16MB hard cap
  rejects the write with 413 `store_too_large`. `GET /history` now returns
  `total` and `hasMore` and accepts `sessionId`, `callId`, `requestId`,
  `source`, `ok` and `since` filters; `/health` reports the SSE client count.
- Tests: 110 cases across 12 files. Bundle: 260768 bytes, sha256
  b57edbe9908ed83dcabdda2f48dd6f7a13f11673a759349963a47b73f0052b9a.

## 0.10.0 - 2026-11-25

- Every send now has an evidence identity. The host mints a `callId`
  (`c_` + 16 hex) and records it in history, the live feed and the tool
  response; `historyId` is attached only after the history entry is written.
  A write failure publishes `persisted: false` with `history_write_failed`
  instead of claiming a stored call, and the panel marks it "not recorded".
  Flow `run.end` events carry `persisted` too.
- HTTP outcome and test verdict are separate. `httpOk` only says whether the
  status was 2xx/3xx; `verdict` follows assertions when present, so a test
  that asserts a 404 passes with `expectedHttpFailure: true`. `ok` follows
  `verdict`, and the panel renders expected 4xx results as amber instead of
  red. A response without assertions and a 4xx/5xx status still fails with
  `http_error`.
- `http_visual_send` and `http_visual_save` accept object bodies: a plain
  JSON object is serialized, `{ type, raw }` wrappers and `form` rows still
  work, and unknown `bodyType` values fail fast with `invalid_arguments`.
- The live panel shows `callId`, assertion passed/total, absolute time and
  two-line copyable failures. A stale running event (no update for 15s) is
  labelled unknown instead of staying green.
- The store now takes a cross-process lock (`store.json.lock`, 50ms retry,
  5s timeout, 30s stale) and reloads inside the lock, so the CLI and a running
  host no longer overwrite each other. Lock contention returns `store_busy`.
- Web writes require `x-dsh-http-visual: 1` and a loopback `Host` by default;
  `DSH_HTTP_VISUAL_ALLOWED_HOSTS` opts into LAN hosts. `/health` no longer
  exposes the store path, and `POST /live/undo` refuses to restore a scope
  different from the clear it would undo.
- Flow steps forward `timeoutMs`, `followRedirects`, `verifyTls`,
  `retries` and `retryDelayMs`, but never `allowPrivateNetwork`: an agent
  cannot widen the host network policy from a flow.
- Tests: 102 cases across 10 files. Bundle: 231553 bytes, sha256
  a0c53606ed1e896c5bcbab39d4668c29ff6e2db1bdcd476fd564c47fcbb762cc.

## 0.9.0 - 2026-11-25

- The live panel now exposes its connection state (`connecting`, `live`,
  `reconnecting`, `polling`, `offline`) and a current-call bar with a
  one-second elapsed counter. Runs start collapsed once finished, retried
  steps show an `xN` badge, and an empty current scope points at the number of
  events in other sessions with a one-click switch.
- Clearing the live feed is undoable for eight seconds. `DELETE /live` keeps
  the removed events on the host and `POST /live/undo` restores them without
  replaying duplicates.
- The host, not the agent, owns the private-network switch:
  `allowPrivateNetwork: true` only widens the policy when the host exports
  `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1`. A plain `true` stays
  loopback-only, and the policy lookup result is pinned for the connection to
  close the DNS-rebinding gap.
- Flow runs own an in-memory RFC 6265 cookie jar, so a login step can set a
  session cookie and later steps send it. Cookies are never persisted.
- Flow steps accept `timeoutMs`, `followRedirects`, `verifyTls`, `retries` and
  `retryDelayMs`. Retries stop on 4xx, assertion failures, aborts, invalid
  URLs, blocked addresses, missing variables and TLS errors; a step records
  `attempts`. A `required` extractor now honors `defaultValue`.
- JSON paths support `*` wildcards and recursive `..` descent, capped at 1000
  matches and depth 32. Regex assertions cap pattern length at 512 and input
  at 20000 characters.
- `http_visual_send` returns one compact result instead of duplicating the
  request and response: text bodies stop at 20000 characters, binary base64 at
  2000, with `bodyClipped: true`.
- `http_visual_flow` adds `verbosity = summary | steps | full`; the default
  summary drops per-step request and response bodies, `steps` keeps metadata,
  and `full` keeps the previous complete run.
- `publicRequest` and `publicHistory` now redact secret-looking URL query
  values with the same rules as the live feed.
- Tests: 96 cases across 10 files. Bundle: 224964 bytes, sha256
  `d23d5a45d1ec6055780a9fbeeda196c6e7cbbe406d8aaba6afab6e64f2f756e2`.

## 0.8.2 - 2026-11-24

- `http_visual_send` now derives `ok` from both the HTTP status and the
  assertions: a failed assertion returns `ok: false` with
  `code: assertion_failed` and `error.message` `断言未通过 (passed/total)`.
  HTTP 4xx/5xx still returns `http_error`; a 3xx counts as HTTP success.
- `GET /environments` now returns `publicEnvironment`, so secret variables are
  `value: ''` with `masked: true` instead of plaintext.
- Flow header extraction reads the raw response headers kept outside the
  serializable result. A redacted `set-cookie`/`x-auth`/`x-token` header is
  still available to the next step, while the run projection keeps masking it.
- Redirects to a different origin strip `Authorization`, `Cookie`,
  `Host` and `Proxy-Authorization` before the next hop and add a warning.
- The live panel auto-opens only once per session: repeated agent calls update
  the existing nodes instead of stealing focus again; a new session still gets
  one reveal.
- Tests: 87 cases across 10 files. Bundle: 213859 bytes, sha256
  `0c7a4e569f6ceff0b776f8abad1ac2eb5dd0ce4e08a6f29d7fea204f0b7c23ee`.

## 0.8.1 - 2026-11-24

- `http_visual_context` now registers a new workspace on first use instead of
  returning `project_required`; an explicit unknown project name still returns
  `project_not_found`.
- The plugin page prefers the project of the live agent activity when it
  boots, then falls back to the remembered project and the most recently seen
  one.
- Tests: 84 cases across 10 files. Bundle: 213793 bytes, sha256
  `b198f293cc26756ebe422a6be306a695ffefd3ffbee91e6ba02f30eb5c199e44`.

## 0.8.0 - 2026-11-24

- Add a resident **Live requests** action to the DSH session header, so the
  right sidebar can be reopened after it is collapsed. The panel gains a
  **This session / All sessions** scope switch; Clear follows that scope and
  deletes only the matching in-memory events on the host.
- Flow steps accept inline request objects and request names, not just ids.
  An inline request is reused by key, name or method+URL, or saved once with
  `source=agent`; a missing URL returns `request_url_required` instead of
  silently creating a null step.
- Flow runs started by an agent now publish `run.start`/`run.step`/`run.end`
  live events, so the sidebar shows the run group and each step as it happens.
  The events keep metadata only and never include bodies.
- `GET/DELETE /history` accept `project` as an alias for `projectId`, so a
  workspace path resolves to the same project as the tools.
- Default network policy is loopback-only: `127.0.0.0/8`, `localhost` and
  `::1` work, while RFC1918, link-local/metadata (`169.254.169.254`), CGNAT and
  IPv6 ULA, site-local and IPv4-mapped IPv6 are rejected unless
  `allowPrivateNetwork: true` is passed. Every redirect hop is re-checked
  against the same policy, so a public URL cannot 302 into an internal
  address. Explicit `false` still rejects loopback and private addresses.
- A single-request assertion failure is now visible in the live feed: the
  end event carries `assertions: {passed,total}`, sets `ok:false` and
  `code=assertion_failed`, and the panel shows `200 · 失败` with the reason
  instead of a green 200.
- Tests: 82 cases across 10 files. Bundle: 213736 bytes, sha256
  `8ed5a5f8b2b70077110d933c61b31f06076f05220d84bf9e6b53c9476666b9b9`.

## 0.7.0 - 2026-11-24

- Remove the React Flow business-graph canvas. The flow page, the run timeline
  and "Run history" now cover the workflow: edit ordered steps, watch a live
  run, and reopen any of the latest 20 snapshots without resending requests.
  Deleted `GraphWorkspace`, `GraphView`, `Inspector`, `RunDrawer`,
  `src/client/graph/`, `timeline.js`, `runHistory.js`, `src/host/graph.js`
  and `test/graph.test.mjs`.
- Remove the `http_visual_graph` agent tool and all five `/graph` web routes.
  The plugin now registers six tools. A legacy `graphs` object in an existing
  `store.json` is ignored and left untouched; no migration or data loss.
- Fix empty states and selection: the panel auto-selects the first request and
  flow on project change, an unselected request shows a clear empty state
  instead of a blank editor, and "no flows" is distinct from "no flow selected".
- Reports: remove the duplicated hint in the report sidebar, align the tab badge
  with the 50-row list, and split skipped / not-run / cancelled / queued counts
  instead of reporting them all as skipped. Cancelled and not-run steps are
  labelled by state instead of showing `failed`.
- Keyboard: request rows with `role="button"` now activate on Enter and Space.
  Send is disabled while the URL is empty and explains why instead of doing
  nothing.
- Cleanup: drop `@xyflow/react` and `@dagrejs/dagre` (lockfile now 31
  packages), remove dead graph CSS/i18n keys, and stop deleting a nonexistent
  `graphs` field when a space is removed.
- Tests: 76 cases across 10 files (graph tests removed); smoke verifies six
  tools. Bundle: 210057 bytes, sha256
  `db25fa5e80a24a10c98926e8ff52e30a4f0598b9e4143b51fd9c82913d615a86`
  (down from 581780 bytes).

## 0.6.1 - 2026-11-24

- Visual refactor of the native right-sidebar panel. It now inherits the DSH
  theme through `--dsw-alias-*` tokens instead of `prefers-color-scheme`, so a
  dark DSH gets a dark panel with native borders, cards and text. The duplicate
  toolbar title and the oversized header are gone; activity is a single
  timeline with a method chip, request name, path, duration and status.
- Run groups render as a compact node sequence: a colored left rail, step
  index/method/name/path and a per-step status pill. Failed runs and steps use
  the failure tone, and a failed step with HTTP 200 reads `200 · 失败` instead
  of an unexplained red dot.
- Clear moved into the header (trash icon), so the footer is only the metadata
  note and no longer collides with the DSH mascot. Relative times follow the
  locale (`刚刚` / `1 分钟前` / `1 小时前` instead of `1 h`).
- The feed no longer yanks you to the bottom while you are reading older
  entries; it auto-follows only when you are already at the bottom.
- Tests: 94 cases across 11 files (styling is covered by build/load and the
  existing live-store/bridge tests). Bundle: 581780 bytes, sha256
  `fcbb13b9c525ad967d3acd99eda83e4ca2a49cec5a76afdf8eb13d1bc14c20ed`.

## 0.6.0 - 2026-11-24

- Native DSH right-sidebar live activity: agent calls to `http_visual_send`,
  `http_visual_flow` runs and `http_visual_test` runs publish metadata-only
  events. The client bridge opens the `http-request-visual-live` tab through
  `ctx.sidebarRight`, which expands the native right sidebar, instead of
  requiring the plugin page to be open.
- The live tab shows direct agent request cards (method, name, path, status,
  duration, relative time, error) and run groups (flow/suite name, total,
  status, per-step method/name/status/duration). Request and response bodies,
  headers, query values and secrets are never published; URLs are redacted
  before they enter the feed, so a query such as `?token=secret` renders as
  `?token=***`.
- `GET /live?projectId=` returns the in-memory snapshot (latest 80 events,
  120 total) and `GET /events` now sends a `live` frame on connect and on every
  new event. The feed is intentionally ephemeral: restarting the host clears it.
- Live updates are scoped to the DSH session that owns the sidebar pane, so two
  sessions do not see each other's traffic. "Clear" removes only the current
  session's nodes. Older events without a session id remain visible for
  compatibility.
- First-load robustness: the sidebar can report a mounted session slightly
  before its pane surface is ready. The bridge retries `openTab` every 400ms
  (at most 10 times) instead of dropping the first agent call, and stops
  retrying once the tab opens.
- Live store hardening: replayed `run.start` snapshots are idempotent,
  `run.end` preserves each step's original start time, and queued / not-run /
  skipped / cancelled phases are classified consistently during live updates.
- Hardening after review: live request nodes are keyed by session + project +
  request id, so two sessions calling the same saved request no longer
  overwrite each other; the bridge opens the tab only for a request start or an
  agent run start in the current session, and step/end frames update the store
  without stealing focus. Run start/step/end SSE frames redact URL query
  values, `/live` and `/events` share the same `projectId` filter, failed runs
  use the failure tone, and opening retries while the session surface is not
  yet mounted.
- Tests: 94 cases across 11 files, adding eight live-feed cases, three bridge
  cases, flow event URL/assertion redaction cases and an agent live-feed route
  case (request start/end, project filter, session-scoped clear, run replay,
  mount retry).

## 0.5.0 - 2026-11-24

- Canvas run history: the graph toolbar now lists the latest 20 runs of the
  current flow (`GET /runs?flowId=`) next to `Latest / live`. Selecting a run
  loads its full snapshot (`GET /runs/:id`) and feeds it through the same
  timeline cursor as live runs, so playback, scrubbing, node state, extracted
  values and the run drawer all work on historical runs without rerunning them.
  Pressing **Run** clears the historical selection and follows the new live run.
- Headless HTML reports: `dsh-http-visual-run-suite --format html --out
  report.html` writes one self-contained file with inline CSS and no scripts or
  external assets. It renders the summary, baseline/comparison, flake history,
  per-step row names and outcomes, failed assertions and errors, and variable
  names; every dynamic field is HTML-escaped. The layout supports dark mode,
  print and narrow screens, so CI can archive or publish it directly.
- The HTML summary keeps `not run`, `cancelled`, `queued`, `running` and
  `pending` as distinct metrics (only rendered when non-zero) instead of
  folding them into an "other" bucket, so a stop-on-failure report shows the
  steps that never ran. In-flight phases (`sending`, `delaying`, `running`)
  map to "running", not "pending".
- `--format` now accepts `json | junit | html`; the exit codes are unchanged
  (0 passed, 1 failed/cancelled/interrupted, 2 usage or runtime error).
- Compatibility verified against the installed DeepSeek Harness desktop
  `0.2.2-rc.5` (the plugin still requires `>=0.2.2-rc.5`).
- The run-history dropdown formatting and live/snapshot selection live in
  `src/client/runHistory.js` and are covered by pure tests; `GET /flows/:id/runs`
  now delegates to the same `listRuns` filter as `GET /runs?flowId=`.
- Tests: 80 cases across 9 files, adding three HTML-report cases (self-contained
  output and escaping, summary/comparison/flake rendering, empty report), an
  end-to-end CLI HTML file case, and two run-history cases.

## 0.4.0 - 2026-11-23

- Canvas v2: the graph toolbar switches between one-node-per-step and an
  aggregated requests view; repeated steps collapse into one node with
  `#1–3 ×2` (or `#1, #3 ×2` when the steps are not contiguous); sequence
  and variable edges merge by node pair, and unplanned requests stay in their
  own lane.
- Live runs and replay now share one timeline model (`src/client/timeline.js`):
  the graph, inspector and run drawer all render the same cursor-limited run
  view. Live runs can be paused and resumed, completed runs can be scrubbed or
  played back, and step extraction values, their source, and consuming later
  steps are shown in the drawer.
- Switching view or flow refits the canvas, and the toolbar reports live/replay
  progress.
- Narrow layouts (≤980px) hide the inspector and turn the run drawer into a
  bottom sheet.
- Memory suggestions: `GET /suggestions` proposes missing stable keys and tags
  for requests/cases/suites based on method, path and name; the panel's
  "Suggestions" dialog applies one proposal at a time through
  `POST /suggestions/apply` and never writes automatically.
- Aggregate replay keeps every occurrence of a repeated request in the count:
  at replay 1/3 a request used at steps 1 and 3 reports `1/2`, not `1/1`.
  Cancelled, not-run and skipped steps render as warning states instead of
  failures, and skipped steps render without throwing.
- Tests: 74 cases across 8 files, adding shared-timeline, requests-view
  aggregation, cancelled/not-run classification and suggestions propose/apply
  coverage.

## 0.3.1 - 2026-11-23

- Case data rows: `case.rows` holds up to 50 named rows of up to 30 variables
  each. A case run expands one step per row, and a suite that references the
  case expands one step per row too; step ids stay stable as
  `<base>__<rowId>` and runs/reports carry `rowId` / `rowName`. Rows without
  variables are ignored, secret values are masked on read, and a PATCH with a
  masked value keeps the stored secret. Cases without rows keep the previous
  single-step behavior.
- Failed-only suite runs now always read the latest `all` / `failed`
  baseline for step selection, so a partial `case` / `tag` failure cannot hide
  the other failing steps. The report baseline follows the same rule.
- Run reports gain a baseline and history: each report returns `baseline`
  (previous comparable run), `comparison` (newFailures / fixed / stillFailing /
  newSteps / removedSteps / durationDeltaMs), and per-step `baseline` plus
  `flake` (new / stable / failing / flaky over the last 10 runs). A failed-only
  rerun compares against the last all/failed run, not a partial case/tag run.
- New headless runner `bin/run-suite.mjs` (bin name
  `dsh-http-visual-run-suite`): runs a suite from the store with
  `--select all|failed|tag|case`, `--format json|junit`, optional `--out`,
  and exits 0 passed / 1 failed, cancelled or interrupted / 2 usage or runtime
  error.
- Panel: a new Reports view lists recent runs and shows the baseline,
  comparison, flake badges and per-row step labels; the case editor gains a data
  rows editor, and the run panel shows row names.
- Run records now keep up to 500 steps (previously 100) so row-expanded suites
  fit.
- Tests: 70 cases across 8 files, adding data-row normalization/expansion,
  row-level report baseline/flake, and CLI JSON/JUnit/exit-code coverage.

## 0.3.0 - 2026-11-23

- Schema v5 adds reusable cases and suites next to flows. Case = one request
  with its own assertions, extract, variables and memory; Suite = ordered steps
  that reference a case or a request. A v4 store is backed up as
  `store.json.v4.bak` before the upgrade.
- One run engine for `flow | suite | case`: runs stay in the single `flowRuns`
  collection with `targetKind`, `suiteId` / `suiteName`, and per-step `caseId`.
  Suite runs support `select=all | failed | tag | case`; failed-only reruns reuse
  the previous run's failing steps.
- Memory primitives live on requests, cases and suites: stable `key` (project
  unique), `tags`, `status`, bounded `notes`, and `lastVerifiedAt` written only by
  a successful suite/case/flow run. `GET /requests/:id` now returns request stats
  aggregated from history and run steps.
- New project context summary: `GET /context?projectId=` returns counts, tags,
  environments, recent changes/failures, stale assets and recommended next
  actions in a ≤2KB text block.
- New routes: `/cases` CRUD + `POST /cases/:id/run`, `/suites` CRUD +
  `POST /suites/:id/run`, `GET /runs?projectId=&flowId=&suiteId=&targetKind=&status=`,
  `GET /runs/:id/report?format=json`, and `GET /requests/:id`.
- Agent tools grow from five to seven: `http_visual_context` reads project memory
  before a task, and `http_visual_test` runs/lists/reports suites and cases with
  a `summary | failures | full` budget. `http_visual_save` gains
  `mode/key/tags/status/notes` upsert semantics; `http_visual_list` gains
  `tag/status/stale/detail`.
- Panel: cases and suites lists/editors, run-all / failed-only / by-tag / specific-case
  runs, request memory fields (key, tags, status, notes, verification stats),
  project context bar and recent test runs.
- Acceptance fixes: `select=case` now requires and honors `caseId` in the route,
  tool and panel; suite runs record `suiteSelection` (`all | failed | tag | case`)
  and failed-only uses the latest `all` / `failed` baseline, so a partial case
  pass cannot erase failures; reruns match stable suite step ids so a disabled
  prefix no longer returns `suite_empty`; partial suite runs update `lastRun`
  but not suite-level `lastVerifiedAt`; `GET /runs` honors `flowId`; the panel
  polls active runs when SSE drops and a late 202 cannot overwrite a finished run.
- Tests: 65 cases across 7 files, adding case/suite routes, `select=case` and
  failed-only regressions, report schema, tool budgets, schema v5 migration, run
  metadata and verification timestamps.

## 0.2.2 - 2026-11-23

- Runs are now jobs: `POST /flows/:id/runs` persists a `running` record with the
  full queued plan and returns 202 with `runId`, while `POST /flows/:id/run`
  keeps the synchronous response for compatibility.
- Run events (`run.start`, `run.step.start`, `run.step`, `run.cancel`, `run.end`)
  stream over SSE and drive graph nodes, the run drawer and live counters without
  waiting for the final response.
- `POST /runs/:id/cancel` aborts the in-flight request, marks the current step
  `cancelled`, and marks the remaining steps `notRun` with reason `cancelled`.
- New live routes: `GET /runs/active`, `GET /runs/:id/events?after=`,
  `GET /runs/:id` (live snapshot first) and `POST /runs/:id/cancel`; a second
  run for the same flow returns 409 `run_in_progress`.
- Reopening the panel or reloading the page recovers the active run, selects its
  flow and restores the live overlay instead of clearing it; switching to the
  graph keeps an unsaved flow draft, and interrupted records read as interrupted
  rather than failed.
- Records left `running` by a restart are marked `interrupted` on the next host
  start; primitive extract values are masked as well.
- Tests: 59 cases across 6 files, including live event ordering, cancellation,
  409, active-run routes, interrupted recovery and graph recovery preference.

## 0.2.1 - 2026-11-23

- Business graph nodes are one per flow step (`stepId`), so a request that
  appears twice keeps two nodes, two run states and two extract sets; layout and
  manual edges accept step ids as well as legacy request ids.
- A shared `extractEntries` adapter renders the object-shaped run extract in the
  graph, inspector, run drawer and flow run panel; sensitive extracted values are
  masked in `publicRun`.
- Failed and cancelled runs persist every planned step: later steps become
  `notRun` with a `reason` (`stop_on_failure` / `cancelled`), and summaries report
  `notRunSteps` and `cancelledSteps` instead of counting only executed steps.
- Aborting a request that is already in flight records that step as `cancelled`
  (not failed) and stops the remaining steps for both stop-on-failure modes.
- Flow step ids are deduplicated on write, so a hand-crafted duplicate id cannot
  merge two graph nodes.
- Assertions expose all 14 operators plus an enabled toggle in the request editor.
- Running a flow saves the current draft first and sends `baseRev`; a stale
  revision returns `flow_rev_conflict`.
- `publicRun` masks sensitive values in `run.variables`, request URLs, extracted
  values and sensitive request/response headers (`authorization`, `cookie`,
  `x-auth`, `x-token`, ...); the same names are masked in URLs, variables and
  extract, and `{{var}}` templates inside masked headers stay visible so graph
  dependency detection still works. Saving a masked template back restores the
  original value instead of storing `***{{var}}`.
- Tests: 54 cases across 6 files, including step-node graph derivation, duplicate
  steps, notRun accounting, in-flight cancellation, masked template round-trip and
  extract normalization.

## 0.2.0 - 2026-11-20

- Flows: ordered steps over saved requests with step-level variables, extra
  assertions, delay, enabled flag and stop-on-failure.
- Cross-step variable extraction from JSON paths, response headers, status code
  and body regex; extracted values feed `{{var}}` in later steps.
- Sequential flow runner with persisted run records and a panel timeline showing
  each step's request, response, assertions, extracted values and errors.
- Fourth agent tool: `http_visual_flow` (list / save / run).
- Fifth agent tool: `http_visual_graph`, a read-only view of step order,
  variable dependencies, unplanned requests, annotations and muted edges.
- Store schema v3 with v2 auto-migration (`flows`, `flowRuns`).
- New flow routes: `/flows`, `/flows/:id`, `/flows/:id/run`, `/flows/:id/runs`, `/runs/:id`.
- Flow tests (12 cases), schema v2→v3 migration tests and docs for flows.
- Spaces: projects now carry `kind` (workspace/imported/manual) and `status`
  (active/unbound/missing/conflict); legacy imports stay unbound instead of being
  silently attached to a directory.
- Business graph: React Flow + dagre canvas with request nodes, flow sequence
  edges, extracted-variable edges, an unplanned lane and run overlay.
- Graph editing stays visual: drag layout, drag requests in to append steps,
  manual annotation edges and muted edges never change execution semantics.
- Store schema v4 (`graphs`) with a `.v3.bak` backup and v3→v4 migration;
  deleting a space now cascades requests, flows, runs, history and graph.
- New graph routes (`/graph`, `/graph/layout`, `/graph/annotations`,
  `/graph/mutes`) with `layoutRev` optimistic locking.
- Graph tests, replay coverage and a v3→v4 migration test (49 cases total).
- Fixed flow editor labels/defaults, kept agent flow saves scoped to the given
  project path, and record a cancelled step when aborted during its delay.
- Fixed the run timeline so expanded step cards keep their full height and the
  timeline scrolls, instead of clipping request/response details.
- Fixed graph node selection highlight, defaulted the canvas to the space's first
  flow, and serialized layout saves so rapid drags no longer conflict.
- Added a toolbar action to restore muted graph edges.
- The panel now calls project buckets "spaces" and marks unbound or conflicting
  spaces in the space switcher.
- Flow runs replay on the business graph one step at a time, with a replay button
  and a progress counter in the toolbar.
- The space switcher now has a delete action with a confirmation dialog; deleting a
  space cascades its requests, flows, runs, history and graph.

## 0.1.0

First release.

- Visual HTTP workbench panel with projects, collections, requests, environments,
  history and response inspection.
- Three agent tools: `http_visual_send`, `http_visual_save`, `http_visual_list`.
- Project dimension derived from the DSH workspace of the calling session.
- Atomic JSON store with revision-based conflict detection and v1 data import.
- Declarative assertions for status, JSON paths, headers, body and latency.
- cURL import/export and Postman v2.1 collection import.
- Same-origin route guard, secret masking, sensitive-header redaction, no telemetry.
