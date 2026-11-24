# 接口台 · dsh-http-request-visual

DeepSeek Harness 的可视化 HTTP 接口测试台。把「每轮对话里重写的 curl」变成磁盘上带名字的接口：按工作区分空间、按环境取变量、结果可视化、多接口按顺序串成流程跑；空间内还有一张业务图，把请求、流程顺序和变量依赖画在一起。agent 与人共用同一条发送链路。

> 不是 Postman 的替代品，而是 agent 开发期的接口工作台：人看得到 agent 调了什么，agent 用得上人存好的接口。

## 安装

```bash
# 本地开发（link 安装）
dsh plugin --profile desktop add link:C:/workspace/dsh-http-request-visual

# 或发布包
npm pack
dsh plugin --profile desktop add dsh-http-request-visual-0.6.1.tgz
```

安装后重启 DeepSeek Harness，侧边栏出现「接口台」。要求 DSH >= 0.2.2-rc.5；当前按已安装桌面版 DSH 0.2.2-rc.5 验证。0.6.0 起，agent 调用接口台工具时还会自动展开 DSH 原生右侧栏的「实时接口」页签；0.6.1 起面板跟随 DSH 深浅主题，清空入口在标题栏。

如果安装后侧边栏没有出现，检查 `~/.dsh/profiles/desktop/package.json` 的依赖与 `dsh.profile.bundles` 是否包含 `dsh-http-request-visual`，然后重启应用。

## 第一个请求

1. 打开「接口台」，项目下拉默认选中当前会话目录对应的项目（没有则自动创建）。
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

## 画布 v2、回放与记忆建议

1. 业务图工具栏在「步骤 / 接口」间切换：步骤视图一 step 一节点，接口视图把同一请求的多次出现聚合成一个节点（连续时 `#1–3 ×2`，不连续时 `#1, #3 ×2`），未编排请求仍在右侧泳道；切换视图或流程会自动适配画布。
2. 运行抽屉与画布共用同一条时间线：运行中可暂停并回到实时；结束后拖动 scrubber 或播放回放，节点状态、耗时与变量值随游标同步。
3. 工具栏的「运行历史」下拉列出当前流程最近 20 次运行；选中后直接载入该次快照并沿用同一回放游标，不重跑请求。点「运行」或切回「最近一次 / 实时」回到当前运行。
4. 选中步骤会列出提取变量的实际值、来源和消费它的后续步骤。
5. 顶栏「记忆建议」逐条列出缺少稳定 key 或 tags 的资产，确认后才写入；不会自动改数据。
6. 窄窗口（≤980px）下检查器收起，运行抽屉变成底部 Sheet。

## 右侧栏实时接口

1. 不需要打开「接口台」页面：agent 调用 `http_visual_send`、`http_visual_flow` 或 `http_visual_test` 时，DSH 原生右侧栏自动展开「实时接口」页签。
2. 直连请求显示方法、名称、路径、状态码、耗时与相对时间；流程/套件运行显示名称、步数与每一步的方法、名称、状态和耗时。
3. 只有展示元数据：不保存请求/响应正文、请求头或密钥；URL query 中的 `token`、`key`、`password` 等在进入 feed 前已脱敏。
4. 面板按当前 DSH 会话隔离，「清空」只清当前会话，并调用宿主 `DELETE /live` 删除对应内存事件；事件只保存在内存（最近 120 条），宿主重启即清空。

## 空间与业务图

1. 侧边栏切到「业务图」，选一个流程。画布上实线是流程顺序边（带步骤号），紫色虚线是提取变量到下游 `{{var}}` 的依赖边，右侧泳道是尚未编排进流程的请求。
2. 拖动节点只改布局；从左侧把请求拖进画布会**追加**为流程步骤（执行语义仍由流程决定）。
3. 拖节点手柄画人工依赖边，仅作标注；双击顺序/变量边可静音，双击人工边可删除；工具栏可一键恢复已隐藏连线。
4. 点「运行」后节点实时显示排队中/发送中、步骤号、状态与耗时；底部抽屉同步追加步骤并可直接取消。刷新面板会自动接回正在运行的流程。点节点在右侧检查器看该步入参/出参，点抽屉步骤可反向聚焦节点。

图不是低代码工作流平台：不支持条件/分支/并行/循环/重试，也不能靠画布改执行顺序。导入的旧空间标记为「未绑定」，不会自动挂到某个目录；顶栏空间选择器旁的删除按钮会二次确认，删除空间会级联清理其请求、流程、运行记录、历史与图。

## 功能

- **空间 = DSH 工作区**：按会话 cwd 自动派生，路径归一化后 1:1 对应；可重命名，不随目录删除而丢失；导入空间保留资产但默认未绑定。
- **集合与命名请求**：方法、URL、Params、Headers、Body、Auth、变量、断言可保存；key 是项目内稳定唯一标识，name 可重复。
- **环境变量**：全局 < 项目 < 选中环境 < 请求级 < 调用级，逐层覆盖；secret 变量在界面、工具输出、历史、导出中始终掩码。
- **响应查看**：状态/耗时/大小/重定向链、响应头、正文（JSON 格式化、二进制识别、4MB 截断）、请求快照。
- **历史与可视化**：人工与 agent 调用统一时间线，带来源徽标、会话 ID、状态、耗时；面板实时刷新（SSE，失败回退轮询）。
- **断言**：状态码、JSON 路径、响应头、正文、耗时；结果逐条 pass/fail，历史保留摘要。
- **流程编排**：项目内有序步骤复用已保存请求；步骤级变量、附加断言、间隔、失败后停止；跨步骤提取变量并用 `{{var}}` 串联；每次运行持久化完整时间线（入参/出参/断言/提取/错误），可回看历史运行。
- **用例与套件**：用例 = 一个请求 + 断言/提取/变量；套件 = 有序用例或请求步骤，支持运行全部、只跑失败、按标签运行与失败后停止；三种目标共用同一运行引擎。
- **数据行**：一个用例可带多行变量，运行与套件引用都按行展开为稳定步骤，报告带 `rowId` / `rowName`；最多 50 行、每行 30 个变量。
- **报告与基线**：报告页与 JSON 报告提供基线对比（新增失败/已修复/仍失败/耗时变化）和最近 10 次运行的 flake 标记。
- **headless CLI**：`dsh-http-visual-run-suite` 读同一 store，支持 `all|failed|tag|case`、JSON/JUnit/HTML 与退出码；HTML 为自包含单文件，便于 CI 归档。
- **接口记忆**：请求/用例/套件可带 key、tags、status、notes 与 lastVerifiedAt；成功的运行才写验证时间，项目记忆摘要汇总最近变更、失败与待验证资产。
- **记忆建议**：扫描缺少稳定 key/tags 的请求、用例与套件，给出基于方法/路径/名称的候选，逐条人工确认后应用；不自动改数据。
- **业务图**：React Flow + dagre 自动布局，步骤/接口两种视图（同一请求重复出现可聚合），顺序边/变量边/未编排泳道；实时与回放共用同一时间线（暂停/恢复/scrubber），可直接载入当前流程最近 20 次历史运行并回放，节点显示状态、耗时与提取变量实际值；布局、人工标注与静音边持久化，带 `layoutRev` 乐观锁。
- **互操作**：cURL 导入/导出（保留 `{{var}}`）、Postman v2.1 collection 导入。
- **右侧栏实时接口**：DSH 原生 sidebar 伴随面板，agent 调用接口台工具时自动展开；请求与运行步骤实时出现，只含元数据并在进入 feed 前脱敏，按会话隔离、不持久化。
- **零遥测**：除你显式发送的请求外，不向外发任何数据。

## Agent 工具

| 工具 | 作用 |
|---|---|
| `http_visual_send` | 发送请求（临时 URL 或已保存 requestId），返回状态、头、正文与断言结果；自动进入历史。 |
| `http_visual_save` | 保存请求，支持 key / tags / status / notes 与 create / update / upsert；同名或同 key 冲突返回 409。 |
| `http_visual_list` | 列出已保存请求，可按 tag / status / stale 过滤，默认只返回决策所需字段。 |
| `http_visual_flow` | 列出 / 保存 / 运行流程；运行返回逐步结果、提取变量与失败原因（0.3 起新资产优先用例/套件）。 |
| `http_visual_graph` | 只读查看业务图：步骤顺序、变量依赖、未编排接口、人工标注与静音边。 |
| `http_visual_context` | 读取项目记忆摘要：资产计数、tag、最近变更/失败、待验证与建议（≤2KB）。 |
| `http_visual_test` | 运行 / 列出 / 报告用例与套件；默认 summary 只回计数和首个失败，报告为 JSON。 |

典型用法：agent 先 `http_visual_context` 读项目记忆与命名约定，`http_visual_list` 找已有接口；没有就 `http_visual_send` 调通；值得复跑时 `http_visual_save`。单接口回归写成用例，多个用例组成套件，用 `http_visual_test` 运行或取 JSON 报告；需要看流程顺序或变量从哪来，用 `http_visual_graph` 只读查看。项目由调用会话的工作区自动决定，无需传 `project`。

断言示例：

```json
[
  { "type": "status", "op": "eq", "expected": "200" },
  { "type": "json", "path": "$.data.id", "op": "exists" },
  { "type": "header", "header": "content-type", "op": "contains", "expected": "application/json" },
  { "type": "time", "op": "lt", "expected": "800" }
]
```

支持 `eq | neq | contains | not_contains | matches | not_matches | gt | gte | lt | lte | exists | type | length | in`。

## 数据与隐私

- 数据文件：`~/.dsh/http-request-visual/store.json`（可用 `DSH_HOME` 或 `DSH_HTTP_VISUAL_DIR` 覆盖），权限 0600。
- 历史保存请求模板（`{{var}}` 不展开）与响应样本（每项目最多 200 条，正文样本 4KB）。
- 流程、用例、套件、运行记录与业务图布局同样落库；schema v4→v5 升级会先备份 `store.json.v4.bak`。每次运行最多保留 500 条步骤样本，响应样本 4KB，secret 步骤变量、行变量与敏感提取值在读取时打码。
- `authorization`、`cookie`、`x-api-key` 等敏感头在落库前替换为 `***`。
- 卸载：删除依赖并移除 `bundle` 条目，重启；数据目录可手动删除，插件不会自动清除。

## 安全边界

这是一个能访问任意 URL 的工具，请像对待 curl 一样对待它：

- 路由仅监听本机 DSH Web 服务，并校验同源；无跨站写入口。
- 默认允许访问内网/环回地址（本地开发常用），但会在响应 `warnings` 中提示；可在设置中关闭（`allowPrivateNetwork: false`）。
- secret 变量不会出现在 GET 状态、工具结构化输出、历史或导出中。
- 不执行导入的 Postman/curl 脚本；遇到脚本只告警。

## 开发

```bash
npm install          # 只装 esbuild（构建期）
npm run build        # src/client/*.jsx -> client.js
npm test             # node:test 单测与 smoke
```

Host 半在 `src/host/`，纯 node: 内置模块，无运行时依赖。客户端产物 `client.js` 入库，安装时无需构建；React Flow 与 dagre 作为 devDependencies 打包进 `client.js`（gzip 约 163KB）。

## 文档

- [产品说明](docs/PRODUCT.md)
- [数据模型](docs/DATA-MODEL.md)
- [工具契约](docs/TOOLS.md)
- [路由](docs/ROUTES.md)
- [测试](docs/TESTING.md)
- [效率评估](docs/BENCHMARK.md)
- [开源方案调研](docs/INSPIRATION.md)
- [路线图](docs/ROADMAP.md)

## 许可

MIT。发送引擎语义与插件打包方式参考了 [dsh-postman-desktop](https://github.com/zhounian6688-like/dsh-postman-desktop)（MIT，作者 zhounian6688-like），详见 [NOTICE](NOTICE)。
