## 0.14.32（已发布）

- [x] 数组原生原型判断改为 realm 无关：严格模式接受跨 realm 普通数组，仍拒绝 null/外来原型；Proxy 抛错 length getter 与对象 `ownKeys` trap 包装为 `invalid_tool_output`；数组 items 改用 `value.flatMap` 展开，getPrototypeOf/flatMap trap 与宿主同文案，自定义 flatMap 函数按宿主帧展开，畸形帧 node 按宿主规则上抛到数组帧
- [x] `validateOutput` 异常兜底统一为宿主通用 lossless JSON value 文案，对象/数组专用文案只用于最终密度检查；`isJsonValue` 改为 total
- [x] 宿主夹具新增跨 realm 数组、抛错 length getter、抛错 getPrototypeOf trap 与抛错 flatMap getter、自定义 flatMap 函数与原始值/非法 type 帧 node 七类边界，总计 8 accepted / 19 rejected / 30 values；契约 28 个，真实宿主与无 DSH 复验一致
- [x] 全量 215（自动 216）；bundle `d0db0db6…`；真实 E2E 64 项；`docs/e2e/0.14.32.json`

## 0.14.31（已发布）

- [x] 数组输出契约与对象分支对齐：额外/非枚举/symbol 键、索引 getter 与 null 原型按宿主 lossless 规则处理，严格/修复模式行为与对象一致
- [x] 宿主夹具新增 5 类数组边界，总计 8 accepted / 19 rejected / 23 values；契约 28 个，真实宿主与无 DSH 复验一致
- [x] E2E 工作目录安全：`scripts/e2e-safety.mjs` 拒绝根目录/home/仓库/未标记非空目录，继承的 `DSH_HOME` 不再被使用或删除，只清理带标记的工作目录
- [x] E2E 校验 host 文件字节数、tool store 全部计数与 plain object；`--evidence` 让提交的 manifest 成为 runner 原样输出（64 项，相对路径，含 `allTrue`）
- [x] 全量 215（自动 216）；bundle `4097e820…`；真实 E2E 64 项；`docs/e2e/0.14.31.json`

## 0.14.30（已发布）

- [x] `assertionFailures` 在七个公开投影与 history error/details 中同样抑制 null，schema 不再收到未声明的 null
- [x] 本地镜像补齐非枚举/symbol 键与抛错 getter：有损键在严格模式抛错、修复模式删除并告警；校验文案按 object/array/普通值对齐宿主
- [x] 宿主夹具扩到 8 accepted / 19 rejected / 18 values，新增非枚举键、symbol 键与抛错 getter，真实宿主逐字一致
- [x] `scripts/e2e.mjs` 使用工作目录内隔离 profile，host 计数 0→1 显式校验，新增 plain-object 与 finalStoreBytes 检查，`allTrue` 参与 PASS（55 项）
- [x] 契约 27 个、全量 214（自动 215）；bundle `0d44cee5…`；真实 E2E 55 项；`docs/e2e/0.14.30.json`

## 0.14.29（已发布）

- [x] 七个公开投影统一抑制 null 断言，store 与工具结果不再出现 `assertions:null`/`assertionFailures:null`
- [x] 本地镜像对齐宿主边界：跨 realm 对象、稀疏数组与抛错 getter
- [x] 提交的 `scripts/e2e.mjs` 去掉作者路径，支持 `--keep` 与 repo-local 工作目录，host 计数读 `health.store`，递归扫描 null 断言（48 项）
- [x] 安装包内 `npm test` 可运行；夹具脚本不再依赖 OS temp；双平台 CI 跑 `test:fixture`，仓库变量可启用真实宿主校验
- [x] 契约 27 个、全量 214（自动 215）；bundle `c8c1c2cf…`；真实 E2E 48 项；`docs/e2e/0.14.29.json`

## 0.14.28（已发布）

- [x] 本地 schema 镜像逐字对齐真实宿主：required/enum/const/注解/循环引用与错位约束
- [x] 注册期真正执行 `assertSupportedOutputSchema`，`publicRunRequest`/`publicRun` 抑制 null 断言
- [x] 夹具扩到 8 accepted / 19 rejected / 15 values，`npm run test:fixture` 无需 DSH 且进入双平台 CI
- [x] `scripts/` 与夹具随包发布；提交 `scripts/e2e.mjs`（46 项检查）替代自报 manifest
- [x] 契约 25 个、全量 212（自动 213）；bundle `b640141d…`；真实 E2E 46 项；`docs/e2e/0.14.28.json`
## 0.14.27（已发布）

- [x] 本地 schema 镜像与真实 DSH 宿主对齐（type+oneOf、单分支 oneOf、错位 properties/items、`const` 深比较）
- [x] 新增真实宿主夹具与 `scripts/host-contract.mjs --check`，8 个 schema / 7 个应拒绝写法 / 8 个代表值
- [x] `publicSendResult` 不再输出 `null` 断言字段，schema 与运行值一致
- [x] 契约测试 25 个（212/213），并新增 Windows/Linux GitHub Actions 工作流
- [x] 真实 E2E 32 项；`docs/e2e/0.14.27.json`

## 0.14.26（已发布）

- [x] 8 个工具输出 schema 改用 DSH 支持的精确匹配 `oneOf` 可空写法，并通过 schema 子集校验
- [x] sanitizer 拒绝顶层 undefined，`__proto__` 保留为普通自有键，生产模式修复按 path+kind 去重告警
- [x] 契约测试增至 22 个（209/210），覆盖顶层 undefined、原型键、修复路径与 nullable oneOf
- [x] 真实 E2E 22 项；`docs/e2e/0.14.26.json`

# 路线图

## 0.14.25（已发布）

- [x] `http_visual_send` 默认/`select=body`/`select=headers`/`dryRun` 不再因 `request.assertions: undefined` 被 DSH 判为非法输出
- [x] `publicSendResult` 条件写入 `request.assertions` 与 `failure.assertionFailures`，删除显式 undefined 自有属性
- [x] 8 个工具注册边界统一走输出契约 sanitizer；`DSH_HTTP_VISUAL_STRICT_OUTPUT=1` 时报出 JSON path
- [x] `send.callId`/`send.historyId`/`history.projectId`/`history.next` schema 允许 null，dryRun 与 project=all 不再与 schema 冲突
- [x] 新增 17 个契约用例（204/205），真实 E2E 47 项；`docs/e2e/0.14.25.json`

## 0.14.24（已发布）

- [x] 新增 `.lock.commit` 提交保护锁，assert 与 rename 在同一 guard 内完成，旧 draft 不再覆盖新 revision
- [x] stale commit guard 可按锁记录回收，2 秒超时 fail closed 409 `store_busy`
- [x] restore 在 link 后复核 inode/dev，不再误删另一进程新建的活锁
- [x] release 的 rename/隔离/标记/清理统一在 commit guard 内
- [x] 187 用例（自动发现 188）、真实 E2E 27 项；`docs/e2e/0.14.24.json`

## 0.14.23（已发布）

- [x] release 在锁被移走/误移他人锁时写 `.released.<token>` 标记，restore 前后都拒绝复活已释放 token
- [x] token 为空或已 released 的隔离副本直接删除，延迟 restore 不再留下永久活锁
- [x] `saveStore`/`withStoreLockSync` 在 activeLock 已丢失时 fail closed 409，不再重取锁覆盖新 revision
- [x] 撤销 rename 后的第二次锁归属检查，已提交的写入不再误报失败；rename 失败清理临时文件
- [x] 185 用例（自动发现 186）、真实 E2E 25 项；`docs/e2e/0.14.23.json`

## 0.14.22（已发布）

- [x] release 清理循环最多 4 轮扫描主路径与隔离副本，restore 回主路径的锁不会残留
- [x] writeAtomic 用同步 rename 与锁归属检查在同一 turn 提交，rename 后再次确认
- [x] restore 只 link、不覆盖新锁；takeover rename 前复核 snapshot
- [x] saveStore 无 activeLock 时取锁；heartbeat 从偏移 0 覆写；persist 保留 StoreError
- [x] 181 用例（自动发现 182）、真实 E2E 23 项；`docs/e2e/0.14.22.json`

## 0.14.21（已发布）

- [x] release 发现锁已被 takeover 移走时按 token 清理隔离副本，不再复活活锁
- [x] save 前用 `assertActiveLockOwned()` 拒绝已被接管的旧 writer
- [x] 同步迁移写回持有 `activeLock` 并受同一 guard 保护
- [x] `touchStoreLock` 通过已打开 fd 再校验 token
- [x] 180 用例（自动发现 181）、真实 E2E 35 项；`docs/e2e/0.14.21.json`

## 0.14.20（已发布）

- [x] 锁 owner pid 存活时即使年龄老也不抢占
- [x] stale takeover 使用 rename + inode/dev/token 复核
- [x] release 使用 rename + token 复核，不按路径删别人的锁
- [x] heartbeat 通过 fd 复核 token
- [x] 176 用例（自动发现 177）、真实 E2E 22 项；`docs/e2e/0.14.20.json`

## 0.14.19（已发布）

- [x] `lstatSync` 失败时锁年龄保持未知，不再被当成 stale
- [x] 只有有限年龄超过阈值才允许 unlink 锁
- [x] 未知年龄等待到 deadline 并返回 409 `store_busy`
- [x] 测试钩子覆盖元数据不可读，锁文件保留
- [x] 172 用例（自动发现 173）、真实 E2E 16 项；`docs/e2e/0.14.19.json`

## 0.14.18（已发布）

- [x] stale lock 的 `stat` 异常不再 `continue`，按 `age=Infinity` 走 stale 或 deadline
- [x] `lstatSync` 识别悬空 symlink/junction，`EISDIR` 也按锁占用处理
- [x] 异步 mutation 与同步 CLI 都在约 5 秒后 fail closed，不再永久自旋
- [x] 锁路径在失败后保留，删除后恢复，v1 迁移与并发导出不回归
- [x] 171 用例（自动发现 172）、真实 E2E 16 项；`docs/e2e/0.14.18.json`

## 0.14.17（已发布）

- [x] v1 legacy store 迁移在跨进程 store 锁内完成，并在锁内重新检查正式 store
- [x] 两个并发 CLI 导出只迁移一次且输出字节一致
- [x] 迁移写盘失败 fail closed 为 503 `legacy_migration_failed`，不再返回空库
- [x] stale lock 无法 unlink 时在 deadline 后返回 409 `store_busy`，不再无限自旋
- [x] 170 用例（自动发现 171）、真实 E2E 17 项；`docs/e2e/0.14.17.json`

## 0.14.16（已发布）

- [x] 旧库断言 `id` 写回在跨进程 store 锁内完成
- [x] 锁内重新读取，避免覆盖并发 PATCH 或回退 revision
- [x] 写回失败 fail closed 为 503 `assertion_id_persist_failed`
- [x] 并发 mutation 与两个 CLI 导出保持同一组 `id`
- [x] 167 用例（自动发现 168）、真实 E2E 28 项；`docs/e2e/0.14.16.json`

## 0.14.15（已发布）

- [x] 旧库缺失断言 `id` 在首次加载时补随机 `id` 并写回
- [x] 后续 reload、保存、重启与 CLI 导出保持同一组 `id`
- [x] 历史与流程运行快照不补 `id`，避免只读触写
- [x] 旧库请求原样保存不再 409，secret 正确还原
- [x] 166 用例（自动发现 167）、真实 E2E 22 项；`docs/e2e/0.14.15.json`

## 0.14.14（已发布）

- [x] 断言 `id` 改为随机生成，公开投影不能用于离线枚举 secret
- [x] 按 `id` 还原校验 target，改 target 后仍为 `***` 返回 409，不写入非敏感断言
- [x] create 路径与任何带 `id` 的未还原 `***` 统一 fail closed
- [x] 工作区导出保留断言 `id`
- [x] 163 用例（自动发现 164）、真实 E2E 31 项；`docs/e2e/0.14.14.json`

## 0.14.13（已发布）

- [x] 断言归一化生成稳定 `id`，掩码回写按 `id` 优先还原
- [x] 删除后追加同目标、重排重复目标断言不再串值
- [x] 新增仍为 `***` 的断言与 create 路径无法还原时返回 409 `masked_value_unresolved`
- [x] 旧库无 `id` 时按完整目标序列与位置回退（0.14.15 起改为首次加载写回随机 `id`，不再依赖位置猜测）
- [x] 161 用例（自动发现 162）、真实 E2E 21 项；`docs/e2e/0.14.13.json`

## 0.14.12（已发布）

- [x] 掩码断言回写要求完整 `type`/`op`/`path`/`header` 目标序列一致，等长删除+新增不再串值
- [x] 目标序列变化时仅唯一 target 可还原，重复 target 返回 409 `masked_value_unresolved`
- [x] 156 用例（自动发现 157）；`docs/e2e/0.14.12.json`

## 0.14.11（已发布）

- [x] 掩码断言在数组长度变化时停止按旧位置还原，删除同目标条目返回 409 而不是串值
- [x] 同长度仍按数组位置与 `type/op/path/header` 还原
- [x] 补齐 `/events` 在写 SSE 头前加载 store 的修复，git HEAD、工作树与 tarball 一致
- [x] 155 用例（自动发现 156）；`docs/e2e/0.14.11.json`

## 0.14.10（已发布）

- [x] 掩码断言回写按数组位置与 `type/op/path/header` 还原，同目标多条断言不再交叉覆盖
- [x] 短 secret 的编码形式（如 `a/b` → `a%2Fb`）在 `dryRun`/成功/失败预览中一并打码
- [x] `paginationToken` 与既有分页游标一样保持可读，显式 `sensitiveHeaders` 仍优先
- [x] 无法唯一匹配的掩码断言继续返回 409 `masked_value_unresolved`
- [x] 154 用例（自动发现 155）；`docs/e2e/0.14.10.json`

## 0.14.9（已发布）

- [x] `send` 与资产/运行/流程投影的断言 expected/actual 按项目敏感名打码，`failedAssertions` 与 `historyRequest` 不再泄漏
- [x] urlencoded 预览覆盖原始值及 `encodeURIComponent`/`URLSearchParams` 编码变体
- [x] `/state`、case/suite 列表与 flow list/run/save 统一带项目敏感头上下文
- [x] 分页游标名（`pageToken`/`nextPageToken`/`continuationToken`/`syncToken`）不误判为秘密
- [x] 掩码断言回写精确还原，无法匹配返回 409 `masked_value_unresolved`；153 测试与 `docs/e2e/0.14.9.json`

## 0.14.8（已发布）

- [x] 三条请求体预览路径（`dryRun`/成功/网络失败）按解析出的 secret 变量打码
- [x] 幂等复用返回投影后的 request 与 `failure.url`；历史落盘 URL 改用已脱敏的 `historyRequest.url`
- [x] 请求/运行/用例/套件/流程断言 expected/actual 统一投影脱敏
- [x] 敏感 query 名后缀匹配与 `bot<id>:{{token}}` 占位符保留；assets 对象输入规范化
- [x] 150 用例（自动发现 151）；`docs/e2e/0.14.8.json`

## 0.14.7（已发布）

- [x] 最终请求/失败/重定向/`Location`/`dryRun` URL 与响应头在返回前打码，历史 params/variables 与 redirects 同步投影
- [x] `send requestId` 与 `dryRun` 项目限域；URL/参数掩码精确还原，否则 409 `masked_value_unresolved`
- [x] 请求/用例/套件 `rev` 持久化；`deleteCase` 禁用步骤并 bump 套件 rev，陈旧 `baseRev` 409
- [x] `test` 同时给 case+suite 返回 400，资产按全量 store 查找；路径 token 整段匹配
- [x] 150 用例（自动发现 151）；`docs/e2e/0.14.7.json`

## 0.14.6（已发布）

- [x] URL 路径 token 正则整段锚定，普通 `task-management`/`sk-learn` 不再被误打码
- [x] 请求 `rev` 持久化，reload 后仍可用原 `baseRev` 更新
- [x] `send requestId` 项目限域；掩码 URL 精确还原，无法还原 409 `masked_url_unresolved`
- [x] 最终请求 URL、失败 URL、重定向 from/to 与 dryRun URL 统一打码，模板 `{{var}}` 保留
- [x] test 同时给 case+suite 返回 400；147 用例（自动发现 148）；docs/e2e/0.14.6.json

## 0.14.5（已发布）

- [x] URL 路径脱敏只命中真实凭据，普通 `/services/healthcheck`、`/v1/projects/<id>` 与 commit id 不再被误伤；用户名/密码与敏感 fragment 也打码
- [x] 路径/用户名/片段打码的历史标记 `masked=true`，复跑返回 409；更新时掩码 URL 可还原原值
- [x] flow run/save 与 test run/report 强制项目范围，跨项目 requestId/报告返回 400/404，旧跨项目流程步骤发送前失败
- [x] 旧 `http_visual_test` action 死分支删除；工具层 urlencoded wrapper `raw` 可解析成表单行
- [x] 144 用例（自动发现 145）；docs/e2e/0.14.5.json

## 0.14.4（已发布）

- [x] URL 路径凭据（Slack webhook、bot token、长随机段）在 /state、报告与导出中打码；自定义敏感 query 名参与导出
- [x] XML 属性值与自闭合敏感标签打码；/state 历史断言 expected/actual 与 failedAssertions 按项目敏感名打码
- [x] history get 与 send historyId 强制项目归属，跨项目 404 history_project_mismatch；assets 无项目 400 project_required
- [x] 旧 http_visual_test action 不再执行（400 deprecated_action）；/events 先读 store；删用例 UI 提示受影响套件；v2: 缺 rev 不复用
- [x] 141 用例（自动发现 142）；docs/e2e/0.14.4.json

## 0.14.3（已发布）

- [x] 脱敏覆盖数组/嵌套对象、带属性与 CDATA 的 XML、短 token，以及 `privateKey`/`signingKey`/`accessToken` 断言路径；Bearer 只保留 scheme
- [x] 报告与工作区导出按项目 `sensitiveHeaders` 打码敏感断言的 expected/actual
- [x] `assets` 的 get/update/delete/promote 与 `save historyId` 无项目时 400 `project_required`；`history get` 校验显式项目归属
- [x] 0.14.0 `v2:` 幂等指纹在同一环境 rev 内兼容，环境轮换后 409；报告缺 scope 400；导出 CLI 无项目 exit 2
- [x] 141 用例（自动发现 142）

## 0.14.2（已发布）

- [x] 脱敏覆盖 camelCase 私钥键、JSON 字符串中的 Bearer、XML 密码标签与裸 token，并保留 `{{var}}`；敏感断言值一律 `***`
- [x] `assets` 项目归属校验（跨项目 404 `asset_project_mismatch`）；删除用例禁用所有受影响步骤
- [x] 兼容 0.14.0 `v2:` 幂等指纹；项目 `maxHistory` 不再被 200 截断
- [x] 工作区导出 `formatVersion: 2`、schema v5 → v6 迁移测试；140 用例（自动发现 141）

## 0.14.1（已发布）

- [x] 复审隐私修复：工作区导出对正文 JSON 敏感键、urlencoded/formdata 打码，binary 正文省略；会话报告对响应正文与断言 actual/expected 打码；HTML 用 `<table>`/`<pre>` 渲染
- [x] 项目 retention 真正生效：`historyDays`/`maxHistory` 在写入与 PATCH 后立即裁剪；`captureBodyBytes: 0` 保持 0；工作区导出不再含本机 `project.path`
- [x] 流程/套件运行按项目 `sensitiveHeaders` 与 `captureBodyBytes` 落库；`publicRun` 对旧运行也应用项目敏感头
- [x] 套件步骤在保存与运行时校验请求/用例的项目归属；删除项目级联清理用例与套件
- [x] 幂等指纹升级到 v3，包含环境 rev 与变量哈希；环境 secret 轮换后同 key 返回 409
- [x] `--out -` 写 stdout、未知项目报告 404、`http_visual_flow` 文档指向 `http_visual_assets`；139 用例（自动发现 140）

## 0.14.0（已发布）

- [x] 会话证据报告：`GET /evidence/report` 输出 Markdown / 自包含 HTML，含失败断言、响应预览、运行基线与对比、复现命令；只读，不写历史
- [x] 工作区导出：`GET /workspace/export` 与 `dsh-http-visual-export-workspace` 生成确定性、git 友好的 JSON（按 id 排序、去时间戳/运行状态、secret 置空、敏感值打码、保留 `{{var}}`、带 sha256 digest）
- [x] agent 复跑：`http_visual_send historyId` 走同一输出预算，缺失字段进 `fieldsMissing`；`http_visual_assets kind=request action=save historyId` 直接从证据建请求
- [x] 信任收口：项目 `settings` 可 PATCH 且真正影响正文捕获与敏感头打码；幂等指纹含环境与调用覆盖并按 key 串行；套件步骤唯一目标；删除被引用请求 409 `request_in_use`；含 `***` 的模板不能存为请求；`updateCase` 校验项目归属；history 不再静默跨项目且支持同毫秒续页
- [x] `http_visual_test` 只暴露 run/list/report；旧 action 返回 `deprecated`，0.15.0 移除
- [x] 136 用例（自动发现含 smoke 为 137）、0.14.0 文档与发布包

## 0.13.0（已发布）

- [x] 只读证据工具 `http_visual_history`：get/list/session，不发送网络、不写 store、不发 live；get 带响应指纹、字节数、截断、工具与父证据
- [x] `http_visual_send` 增加 select/fields/maxBodyChars/dryRun/idempotencyKey/next；dryRun 不发网络不写历史，幂等键复用原证据，不同请求 409
- [x] 资产工具 `http_visual_assets`：请求/用例/套件的 list/get/save/update/delete/promote；删除必须 confirm，promote 把历史变成可复用请求
- [x] `http_visual_test` 收缩为 run/list/report，旧 action 保留为 deprecated 别名
- [x] 历史新增 tool/runId/parentHistoryId/幂等键/请求指纹/响应 sha256/字节/截断/耗时；store schema v6 与 v5 备份
- [x] 证据抽屉新增「复制 bug 报告」；历史链到请求后可直接「创建用例」
- [x] 131 用例、0.13.0 文档与发布包

## 0.12.4（已发布）

- [x] 历史快照写入前打码明文 Authorization/query/auth（保留 `{{var}}`），已保存请求模板保留原值，读取接口继续打码；README 区分两者
- [x] 跨项目 `requestId` 建用例返回 400 `request_project_mismatch`
- [x] 无请求模板的历史复跑/保存返回 409 `replay_snapshot_unavailable` / `promote_snapshot_unavailable`
- [x] `select=failed` 无运行记录返回 400 `no_failed_history`，上次无失败返回 400 `no_failed_steps`
- [x] 禁用步骤不再计入 `stepCount`/`skippedSteps`，新增 `disabledSteps`
- [x] 127 用例、0.12.4 文档与发布包

## 0.12.3（已发布）

- [x] promote 防残缺：原始模板仍含打码值时返回 409 `promote_masked_snapshot`（附 secretKeys），不再保存会复跑 `***` 的请求；变量型 `Bearer {{token}}` 仍可保存
- [x] 复跑覆盖：环境 rev 变化且用过 secret 时默认 409，显式 `confirm: true` 可按当前值继续
- [x] agent 资产读写：`http_visual_test` 新增 history/cases/suites 读取；delete_case/delete_suite 需 `confirm: true`，删用例会报告被清理步骤的套件；save_case 缺 requestId 返回 400
- [x] body 边界：未知 type + body 按普通 JSON；urlencoded 原始字符串解析为表单行，不再空 body
- [x] 127 用例、0.12.3 文档与发布包

## 0.12.2（已发布）

- [x] 失败可读：`send` 失败时 `summary` 直接给失败码/消息、HTTP 状态与 2000 字正文预览，返回顶层新增 `failure`（code/message/status/statusText/url/bodyPreview/bodyBase64/assertionFailures）；成功摘要不再重复响应头与正文
- [x] 断言真值：time 移除 `eq`（不再静默当 lte），只允许 `neq|gt|gte|lt|lte`；非法组合写入 400、运行明确失败；非 2xx 仍需通过的状态断言
- [x] 复跑保真：历史记录 environment（id/name/rev）、非密变量、secretKeys 与 masked；复跑沿用记录环境与变量，环境删除/变更分别返回 409 `replay_environment_missing` / `replay_environment_changed`
- [x] 保存为请求会把历史 `requestId` 链到新请求，之后复跑走已保存请求，不再卡在脱敏快照
- [x] body 契约：wrapper 支持 raw/form/urlencoded/formdata/binaryBase64/body；binary 校验 base64，非法值 400 `invalid_arguments`
- [x] agent 资产：`http_visual_test` 新增 replay/promote 与 case/suite 的 save/update/delete
- [x] SSE `id` + 500 条事件日志；`Last-Event-ID` 用于判断缺口，发 `resync` 并刷新快照（不逐条重放）；首启定位失败即使已有项目也提示
- [x] 127 用例、0.12.2 文档、历史/当前条截图与发布包

## 0.12.1（已发布）

- [x] 断言正确性：status 只允许 `eq|neq|in`、time 只允许 `eq|neq|gt|gte|lt|lte`，非法组合在 send/save/flow save 返回 400 `invalid_arguments`；历史遗留未知 op 记为失败
- [x] verdict 收紧：非 2xx 响应只有在全部断言通过且至少一条 status 断言通过时才是 passed/expectedHttpFailure，body-only 断言不再把 500 判成成功
- [x] 复跑诚实：快照仍含 `***` 时返回 409 `replay_needs_saved_request`，不发请求、不写历史；响应用 `replay.snapshot` 取代 `redacted`，面板标为「快照复跑」
- [x] 首启降级提示；`send` 摘要正文 2000（result 正文仍 20000）；`/projects` 非法方法返回 405
- [x] store 配额按实际 pretty JSON 字节计算；锁的零字节窗口按 mtime 判定，避免误删活锁
- [x] 120 用例、0.12.1 文档、截图与发布包

## 0.12.0（已发布）

- [x] 零输入首启：客户端通过 DSH session/list 读取当前会话 cwd，打开插件页即调用 `GET /bootstrap?cwd=...&ensure=1` 自动登记并选中工作区项目；读取失败回退手填
- [x] 历史服务端搜索 `q`（URL/方法/名称/callId/requestId/状态/会话/来源）与 `POST /history/:id/replay`：优先复用已保存请求，缺失时用脱敏快照；详情抽屉一键复跑并提示新状态
- [x] 契约加固：body wrapper 仅 `type`+`raw`，未知断言 op、非法 `bodyType`、`select=case` 缺 caseId、`select=tag` 缺 tag 均返回 `invalid_arguments`；`send` 顶层补 verdict/httpOk/expectedHttpFailure/details，`list` 返回 total/truncated
- [x] store 韧性：读失败或 schemaVersion 过高返回 503 且保留原文件；mtime 跨进程刷新；锁带 token 与 10s 心跳且只释放自己的锁；16MB 硬上限可下探证据地板
- [x] 117 用例、0.12.0 文档、历史/实时截图与发布包

## 0.11.0（已发布）

- [x] 右侧栏新增「历史」页签：按会话、`callId`、`requestId` 筛选，`GET /history` 返回 `total`/`hasMore`
- [x] 证据详情抽屉：请求/响应头与正文、断言 expected/actual、错误与证据 id；实时节点只展示元数据
- [x] `GET /evidence` 按项目/会话导出 JSON，面板一键下载；投影打码包含顶层 URL
- [x] 全页与右侧栏共用一条 EventSource，按事件类型 fan-out，1s→10s 指数退避；宿主 SSE 写入 64KB 有界队列并在溢出时断开
- [x] store 改为异步原子写；8MB 软上限裁最旧历史（至少 50）与运行（至少 20），16MB 硬上限返回 413 `store_too_large`
- [x] 110 用例、0.11.0 文档与发布包

## 0.10.0（已发布）

- [x] 证据身份：每次发送生成 `callId`，历史、live、工具返回三处一致；历史写入成功后才发布 end 并带 `historyId`/`persisted`，失败发 `history_write_failed` 且面板标「未落库」
- [x] 测试结论与 HTTP 结果分离：`httpOk` / `verdict` / `expectedHttpFailure`；有断言时以断言为准，预期 4xx 面板显示 amber
- [x] 面板显示断言 passed/total、绝对时间、两行可复制失败原因；15 秒无更新的 running 标记为状态未知
- [x] `send`/`save` 接受对象 body（普通对象 JSON 序列化、`{type,raw}`、`form`），未知 `bodyType` 返回 `invalid_arguments`
- [x] store 跨进程锁 `store.json.lock`（50ms 重试/5s 超时/30s stale），CLI 与宿主不再互相覆盖；写路由要求 `x-dsh-http-visual: 1` 与回环 Host
- [x] flow 步骤透传网络/重试选项但不允许 agent 放宽内网；102 用例与 0.10.0 文档

## 0.9.0（已发布）

- [x] 实时面板显示连接状态与「当前」调用耗时；运行结束自动折叠，重试步骤显示 `xN`；其他会话有事件时给出数量与一键切换
- [x] 清空实时事件后 8 秒内可撤销，宿主新增 `POST /live/undo` 且不重复回放
- [x] 内网开关改为宿主 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` + 调用显式 true；agent 参数不能自行放宽，策略地址固定用于连接
- [x] 流程运行共享内存 Cookie jar；步骤支持 timeoutMs/followRedirects/verifyTls/retries/retryDelayMs
- [x] JSONPath 支持 `*` 与递归 `..`（1000 匹配/深度 32）；正则 pattern 512、输入 20000 上限
- [x] `send` 只返回一份 result（正文 20000 / base64 2000 截断）；`flow` 新增 `verbosity=summary|steps|full`
- [x] 公开请求与历史对 URL query 敏感值脱敏；96 用例与 0.9.0 文档

## 0.8.2（已发布）

- [x] `send` 的 `ok` 同时反映 HTTP 状态与断言：断言失败 `ok=false`、`code=assertion_failed`；4xx/5xx 为 `http_error`
- [x] `GET /environments` 对 secret 变量返回空值与 `masked:true`，不再明文下发
- [x] 流程的 header 提取读取原始响应头，`set-cookie`/`x-auth` 等打码头仍可用于下一步；运行投影继续打码
- [x] 跨源重定向剥离 `Authorization`、`Cookie`、`Host` 与 `Proxy-Authorization`，并写入警告
- [x] 实时面板每个会话只在首次 agent 调用时自动展开，不再反复抢焦点；87 用例与 0.8.2 文档

## 0.8.1（已发布）

- [x] 新工作区首次 `http_visual_context` 自动登记项目，不再返回 `project_required`
- [x] 插件页面启动时优先选中 agent 最近使用的项目；84 用例与 0.8.1 文档

## 0.8.0（未单独发布，并入 0.8.1）

- [x] 会话标题栏常驻「实时接口」入口，收起后可重新打开
- [x] 实时面板「本会话 / 全部会话」范围切换，清空跟随范围
- [x] 流程步骤支持内联 request 对象与请求名称，按 key/name/method+URL 复用或自动保存
- [x] agent 流程运行发布 run.start/step/end 实时事件（仅元数据）
- [x] 默认网络策略改为仅回环放行，内网/元数据需显式 `allowPrivateNetwork: true`；重定向每一跳重新校验
- [x] `/history` 接受 `project` 别名；82 用例与 0.8.0 文档

## 0.1.0（已发布）

- [x] M0 脚手架、构建、link 安装路径
- [x] M1 store v2（原子写、rev、v1 迁移）、变量分层、发送引擎
- [x] M2 三个 agent 工具、web 路由、SSE
- [x] M3 面板 MVP：请求列表、编辑器、响应、环境、历史
- [x] M4 断言、cURL 互转、Postman 导入
- [x] M5 测试、文档、npm pack 白名单

## 0.2.0（已发布）

- [x] 流程编排：项目内有序步骤复用已保存请求，步骤级变量/断言/间隔/启用/失败后停止
- [x] 跨步骤变量提取（JSON 路径、响应头、状态码、正文正则）并注入后续步骤
- [x] 顺序执行器与持久化运行记录，面板时间线展示每步入参/出参/断言/提取/错误
- [x] 第 4 个 agent 工具 `http_visual_flow`（list / save / run）
- [x] 第 5 个只读 agent 工具 `http_visual_graph`（步骤顺序 / 变量依赖 / 未编排 / 标注与静音）
- [x] 空间元数据：`kind` / `status`、旧导入不自动绑定、删除空间级联清理
- [x] 业务图：React Flow + dagre 只读派生视图，顺序边/变量边/未编排泳道，运行 overlay
- [x] 图的人工编辑边界：拖动布局、拖入请求追加步骤、人工标注边、静音边（均不改变执行语义）
- [x] schema v4（`graphs`）与 v3→v4 备份迁移；业务图路由与布局乐观锁

## 0.2.1（已发布）

- [x] 业务图一步骤一节点：重复请求保留两个节点、两份运行状态与提取值；布局/人工边兼容旧 request id
- [x] `extractEntries` 统一适配对象/旧数组/空值，图、检查器、运行抽屉与流程运行面板共用
- [x] 失败/取消运行补齐全部计划步骤：`notRun` + `reason`，摘要输出 `notRunSteps` / `cancelledSteps`
- [x] 断言 14 个操作符 + enabled；请求编辑器不再只支持 7 个
- [x] 运行前保存当前 draft 并携带 `baseRev`，冲突返回 `flow_rev_conflict`
- [x] `publicRun` 对 URL query、`variables` 与敏感 `extract` 值打码，`x-auth`/`x-token` 在三个面统一覆盖
- [x] 在途请求取消记为 `cancelled`；`stopOnFailure` 两种取值都停止后续步骤
- [x] 掩码模板回写恢复原值；重复 stepId 写入时去重
- [x] 54 用例、构建与文档同步

## 0.2.2（已发布）

- [x] 运行作业化：先落 running 记录与完整 queued 计划，`POST /flows/:id/runs` 返回 202 + runId；`POST /flows/:id/run` 保留同步兼容
- [x] run 级 SSE 事件 `run.start` / `run.step.start` / `run.step` / `run.cancel` / `run.end`；`GET /runs/active` 与 `GET /runs/:id/events?after=` 提供活动快照和增量补帧
- [x] 取消运行：AbortController 中止在途请求，当前步 `cancelled`，后续步骤 `notRun`；面板可取消
- [x] 业务图与运行抽屉实时 overlay：发送中/排队中状态、实时耗时与取消入口
- [x] 面板关闭/重挂载后自动恢复正在运行的 run，并自动选中其流程
- [x] 同一流程并发运行返回 409 `run_in_progress`；重启遗留 running 记录标 `interrupted`
- [x] primitive extract 值打码；59 用例、构建与文档同步

## 0.3.0（已发布）

- [x] schema v5：新增 `cases` / `suites`，请求补 `key` / `tags` / `status` / `notes` / `lastVerifiedAt`；v4 升级先备份 `.v4.bak`
- [x] 单一 runs 实体：同一个运行引擎与 `flowRuns` 表承载 `flow | suite | case`，运行写 `targetKind` / `suiteId` / `caseId`，Flow 保留为兼容入口
- [x] Case / Suite CRUD、单用例运行、套件 `select=all|failed|tag|case`、`GET /runs` 列表与 JSON 报告
- [x] 记忆原语与项目 `/context`：计数、命名与 tag、最近变更/失败、待验证资产与建议（≤2KB）
- [x] 第 6/7 个 agent 工具：`http_visual_context` 与 `http_visual_test`（summary / failures / full 预算）
- [x] `http_visual_save` 支持 `mode` / `key` / `tags` / `status` / `notes`；`http_visual_list` 支持 tag / status / stale / detail
- [x] 测试 UI：用例/套件列表与编辑器、运行全部/只跑失败/按标签、项目记忆条、请求记忆字段与近况
- [x] 65 用例（7 个文件）、真实 GUI 用例/套件 E2E、构建与文档同步

## 0.3.1（已发布）

- [x] 数据行：用例 `rows`（≤50 行、每行 ≤30 变量）在用例与套件中按行展开为稳定步骤，报告带 `rowId` / `rowName`
- [x] headless CLI `bin/run-suite.mjs`（bin 名 `dsh-http-visual-run-suite`）：读 store、JSON/JUnit、`all|failed|tag|case`、退出码 0/1/2
- [x] 报告页：最近运行、基线对比（新增失败/已修复/仍失败/耗时变化）、步骤级与整体 flake 标记
- [x] 70 用例（8 个文件，含 CLI 3 个）、真实 GUI 数据行与报告页 E2E、构建与文档同步

## 0.4.0（已发布）

- [x] 画布 v2：一 step 一节点视图切换、变量实际值溯源、回放 scrubber
- [x] 实时运行与回放共用同一事件流；响应式 Sheet / 窄容器
- [x] 记忆建议与命名/标签自动整理（人工确认后落地）
- [x] 74 用例（8 个文件）、真实 GUI 画布 v2 / 回放 / 取消 / 建议 E2E、构建与文档同步

## 0.5.0（已发布）

- [x] 画布运行历史：当前流程最近 20 次运行可直接载入并沿用同一回放游标，不重跑请求；「最近一次 / 实时」随时切回 live
- [x] CLI 自包含 HTML 报告：`--format html` 输出内联 CSS、无脚本/外链的单文件报告，含摘要、基线/对比、flake、逐步结果、失败断言与错误
- [x] 80 用例（9 个文件，含 HTML 报告 3 个、CLI HTML 1 个与运行历史 2 个）、构建与文档同步；兼容性按已安装 DSH 0.2.2-rc.5 验证

## 0.7.0（已发布）

- [x] 移除 React Flow 业务图画布、检查器、运行抽屉与 `src/host/graph.js`；流程编辑、运行时间线与「运行历史」保留
- [x] 移除 `http_visual_graph` 工具与全部 `/graph` 路由，插件收敛为 6 个工具；旧 store 的 `graphs` 字段忽略不迁移
- [x] 修复空态与自动选中：项目切换后自动选首个请求/流程，未选请求显示空态，未选流程与无流程区分
- [x] 报告页去重提示、统一 50 条计数、拆分未运行/已取消/排队；请求行支持 Enter/Space
- [x] 清理 xyflow/dagre 依赖与死 CSS/i18n，76 用例回归、构建与文档同步

## 0.6.1（已发布）

- [x] 右侧栏跟随 DSH 原生主题（`--dsw-alias-*`），深色界面不再出现白色面板；去掉重复标题与顶部空白
- [x] 活动改为单时间线：请求卡片 + 运行节点分组（方法、名称、路径、状态、耗时），失败 step 显示 `200 · 失败`
- [x] 清空移到标题栏，footer 只留元数据说明；相对时间本地化；阅读历史时不再被自动滚动拽到底部
- [x] 94 用例回归、构建与文档同步

## 0.6.0（已发布）

- [x] DSH 原生右侧栏实时接口面板：agent 调用发送/流程/套件时自动展开，展示方法、状态、耗时与运行步骤，不改执行引擎
- [x] 元数据-only live feed：`GET /live`、SSE `live`、120 条内存上限、URL 脱敏、不保存正文/请求头/密钥，重启即清空
- [x] 会话作用域与首次挂载重试：按 sidebar 所属 session 过滤、清空只作用于当前会话、mounted 未就绪时每 400ms 重试最多 10 次
- [x] 94 用例（11 个文件，含 live 8 个与 bridge 3 个）、flow 事件 URL 与断言正文脱敏、宿主端按会话清空 live、真实 agent 工具触发右侧栏 E2E、构建与文档同步

## 不做

- 云同步、团队权限、计费
- 浏览器代理抓包
- 任意脚本执行（0.2 的脚本必须是受限沙箱，单独评审）
