# 测试

## 运行

```bash
npm test          # node --test，11 个文件 94 个用例
npm run smoke     # 用 fake ctx 验证插件契约（7 工具 + 1 条 prefix 路由）
npm run build     # esbuild 打包 src/client/index.jsx -> client.js
```

Windows 下 `npm test` 显式列出文件，避免 cmd 不展开 glob。

## 覆盖

| 文件 | 用例 | 重点 |
| --- | --- | --- |
| test/store.test.mjs | 11 | 空库 revision/schema v5；项目+请求 CRUD；重名 409 带 id；baseRev 冲突 409；公开投影打码而原始存储保留明文；掩码模板回写恢复原值；`publicRun` 对 `x-auth`/`x-token` 的 URL、variables、extract 打码（含旧数组形）；历史裁剪到 200；v1 迁移幂等 + 备份；v2→v5 与 v3→v5 升级保留数据、补 cases/suites/记忆字段并落盘；v4→v5 备份 `.v4.bak`、补 `cases`/`suites`、保留旧流程与运行；用例数据行归一化、上限与 secret 打码 |
| test/engine.test.mjs | 9 | 真实 127.0.0.1 HTTP 服务：GET + 断言；断言失败 actual/expected；缺变量不发网络；303 POST→GET；307 保方法保 body；超时；内网拒绝；404 保留 body；Authorization 打码 |
| test/routes.test.mjs | 19 | health、跨源 403、bootstrap 提议项目、同路径幂等、请求 CRUD + 409、send + 历史、/state 304、promote、curl 互转、Postman 导入、SSE 首帧、业务图 layout/annotations/mutes 与 layout_conflict、删除空间级联图/流程/运行/历史、清空历史 + 未知路由 404；用例/套件 CRUD 与 duplicate_key、套件/用例运行共用运行引擎、`select=failed`、`select=case` 的 `caseId` 与旧 `case` 别名、真正的禁用步骤前缀后的 failed-only、部分 case 通过后 failed-only 仍重跑失败步骤、部分运行不写套件级 `lastVerifiedAt`、`GET /runs` 的 flowId 过滤、JSON 报告 schema v1、`GET /context` 计数与 text、成功运行写 `lastVerifiedAt`/`lastRun`/请求 stats；数据行展开为稳定步骤、行级报告 baseline/flake 与 secret 保留；GET /suggestions 的 key/tag 提议、单条应用与 projectId 校验 |
| test/client.test.mjs | 1 | 用 vm + fake `window.__ModuleLoader__` 加载 client.js：模块 id、`inject=['slots','locale']`、2 个插槽注册、order 52、main key |
| test/flow.test.mjs | 20 | normalizeFlow/normalizeExtractor 默认值与上限（含重复 stepId 去重）；extractValue 的 json/header/status/regex 与全部失败分支；createFlow 掩码与 listFlows lastRun；真实本机 HTTP 上跑通「提取 token → 下一步注入头」；断言失败 + stopOnFailure；在途请求取消（stopOnFailure true/false）记为 cancelled；extract_failed 与 defaultValue 兜底；request_not_found；禁用步骤跳过；/flows 与 /runs 路由全链路（创建/列表/运行/摘要/明细/清空/改名/删除/404/405）；http_visual_flow 工具按项目路径 save/list/run 与 project_not_found；http_visual_graph 只读视图、变量依赖与 flow/project 404；notRun 补齐、取消状态、敏感 extract 打码与 flow_rev_conflict；startRun 事件顺序与 running 计划；同流程 409 + 在途取消；活动运行路由与事件增量；重启遗留 running 标 interrupted；run start/step/end 的 URL query 与断言 actual 正文脱敏 |
| test/tools.test.mjs | 3 | fake ctx + 独立 store：`http_visual_save` 默认 upsert、create 重 key 409、key 复用不换 id；`http_visual_list` 按 tag/status/stale 过滤且默认 brief；`http_visual_context` 注入计数与文本；`http_visual_test` 运行套件，summary 不含 steps、failures/full 预算正确，action=list/report 读取同一运行 |
| test/cli.test.mjs | 4 | 临时 store 与父进程 HTTP 服务：`bin/run-suite.mjs` 的 JSON、JUnit、HTML 文件与失败退出码；异步 spawn 避免阻塞 target server |
| test/report.test.mjs | 3 | HTML 报告纯函数：自包含且转义所有动态字段、摘要（含未运行/运行中分离）/基线/对比/flake/步骤结果、空报告 |
| test/live.test.mjs | 8 | 客户端 live store：request start/end 合并与 startedAt 保留、仅 agent run 建节点、run.end 阶段映射、snapshot 顺序恢复、run.start 重放幂等、同一 requestId 跨会话独立与会话级清空、visibleLiveItems 的 session/project 组合过滤、失败/通过/运行中的 phaseKey 与 phaseTone；host feed 的 seq 递增与 projectId 过滤 |
| test/live-bridge.test.mjs | 3 | bridge：只对当前会话的 request start 与 agent run.start 打开右侧栏（step/end 不抢焦点）、canOpen=false 时等 mounted 再打开、openTab 首次抛错后 400ms 重试成功 |
| test/graph.test.mjs | 13 | 纯函数派生：顺序边/变量边/人工边、步骤级变量间接依赖、一步骤一节点与重复步骤两节点、未编排泳道、静音顺序边与变量边、回放中只标记已执行步骤；extractEntries 的对象/旧数组/空值适配；布局保留已保存坐标、两次结果一致、200 节点链式布局耗时上限；活动运行恢复时优先选中其流程；live/回放共用时间线（clamp / next / runViewAt / aggregate）；运行历史下拉的实时首项、状态/耗时标签与空 id 过滤，历史快照与实时运行的选择；接口视图把重复步骤聚合为单节点并合并顺序边，回放 1/3 时仍保留完整重复计数（1/2），cancelled/notRun 不记为失败 |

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
15. 切到「业务图」：节点包含全部请求，流程步骤有顺序边与步骤号，`{{var}}` 依赖显示紫色变量边，未编排请求在右侧泳道。
16. 拖动节点后刷新页面坐标保持；从左侧拖请求进画布会追加为流程步骤；双击顺序边可静音，双击人工边可删除，工具栏可恢复隐藏连线。
17. 运行流程后节点显示步骤号/状态/耗时；点节点右侧检查器显示该步入参与出参；点底部运行抽屉的步骤会聚焦对应节点。
18. 删除空间后，其请求、流程、运行记录、历史与业务图一并消失，其他空间不受影响。
19. 运行中节点依次显示「发送中 / 排队中」，抽屉实时更新并出现「取消运行」；取消后当前步标为已取消，后续步骤标为未执行。
20. 运行中刷新页面，接口台自动选中正在运行的流程并恢复实时节点与抽屉。
21. 同一流程运行中再次启动，接口返回 409 `run_in_progress` 并带上活动 `runId`。
22. 宿主重启后，遗留的 `running` 记录显示为 `interrupted`，已完成步骤仍可查看。
23. 新建用例：选请求、加断言与提取、填 key/tags/notes，保存后「运行」；用例状态、通过数与 `lastVerifiedAt` 在同一面板更新。
24. 新建套件：添加两个用例步骤，首次「运行套件」得到 1 通过 1 失败；「只跑失败」只执行失败用例；「按标签」只执行匹配 tag 的用例；「指定用例 + 只跑此用例」只执行选中的用例，且不更新套件级 `lastVerifiedAt`。
25. 用例失败后 `lastVerifiedAt` 不更新，成功运行后才更新；`GET /requests/:id` 的 `stats` 随运行增加。
26. 顶栏项目记忆摘要显示接口/用例/套件计数、最近失败与待验证数量；切换空间后同步变化。
27. 请求编辑器「说明」面板可编辑 key/tags/status/notes，保存后重新打开仍在；`http_visual_list` 能按 tag 过滤到它。
28. 旧 v4 store 首次读取生成 `.v4.bak`，原请求、流程、运行记录与图仍可打开。
29. 套件首步为禁用用例、后一步失败时，先「运行套件」再「只跑失败」：应只重跑同一失败步骤，而不是返回 `suite_empty`。
30. 用例加两行数据（alice / bob，变量 username），保存后运行：得到两个步骤，步骤名带行名，报告里每步有 `rowId` / `rowName`。
31. 打开「报告」，选「用例」：能看到最近运行、基线、新增失败/已修复/仍失败/耗时变化与稳定性；新步骤显示「新步骤 / 无历史」。
32. 用 `dsh-http-visual-run-suite --suite <key> --format json` 运行同一套件，stdout 是报告 JSON，退出码 0；失败套件退出码 1；`--format junit --out report.xml` 生成 JUnit。
33. 运行中或刷新后报告页列表刷新，不出现 `.hv-error`，控制台无异常。
34. 业务图切「步骤 / 接口」：步骤视图一 step 一节点；接口视图把同一请求的多次出现聚合成一个节点，连续步骤显示 `#1–3 ×2`，不连续显示 `#1, #3 ×2`，切换后画布自动适配且不重叠。
35. 运行一个含提取变量的流程，选中步骤：抽屉显示变量实际值、来源与消费它的后续步骤；secret 仍打码。
36. 运行中暂停回放，节点只显示已开始步骤；「回到实时」恢复跟随。结束后拖动 scrubber 或播放，画布、抽屉与检查器同步。
37. 窄窗口（约 800×900）：检查器隐藏、运行抽屉为底部 Sheet；顶栏「记忆建议」打开后可逐条应用 key/tags，取消或关闭不改数据。
38. 重复步骤流程跑完后切接口视图，scrubber 拖到 1/3：聚合节点显示 `1/2 步`（不是 `1/1`）；拖到 3/3 变为 `2/2 步`。
39. 取消含重复请求的流程后把 scrubber 拖到末尾：已取消节点显示「已取消」警告色，未执行节点显示「未执行」，都不显示为红色失败。
40. 业务图右侧「运行历史」选最近一次旧运行：不发起新请求，抽屉出现回放游标，节点只显示该次执行；点「运行」或「最近一次 / 实时」切回当前运行。
41. `dsh-http-visual-run-suite --suite <key> --format html --out report.html`：生成单文件，浏览器打开有摘要/基线/步骤与失败断言，无脚本和外链；`--format junit` 仍生成 XML。
42. 在任意 DSH 会话中让 agent 调 `http_visual_send`：右侧栏自动展开「实时接口」页签，出现该方法/路径/状态/耗时；关掉右侧栏后再调一次，页签重新展开。再调 `http_visual_flow`：出现运行分组与逐步状态。切换到另一个 DSH 会话，页签不再显示上一个会话的节点；「清空」只清当前会话。
43. 运行失败后右侧栏的运行分组显示失败色（不是绿色）；两个会话各自调用同一个已保存请求 id 时仍显示为两条节点，切回另一个会话互不覆盖。
44. 0.6.1 视觉：DSH 深色主题下右侧栏背景/卡片/边框与原生一致，不出现白块；标题栏只有一次「智能体活动」，右侧有节点数、清空与收起；请求与运行分组在同一条时间线，失败 run 与 `200 · 失败` 的步骤为红色；相对时间显示「刚刚 / x 分钟前」；阅读旧事件时不被自动滚动拽到底部。
