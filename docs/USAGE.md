# 使用指南

## 安装与打开

- 依赖 Node.js 22+ 与 DSH `>= 0.2.2-rc.5`。推荐直接执行 `dsh plugin --profile desktop add github:xinyangGL/dsh-http-request-visual` 从 GitHub 安装；也可以从 [Releases](https://github.com/xinyangGL/dsh-http-request-visual/releases/latest) 下载 `dsh-http-request-visual-0.15.0.tgz`，再执行 `dsh plugin --profile desktop add <tgz 绝对路径>` 安装。本地开发时在插件仓库执行 `npm install && npm run build`，再用 `dsh plugin --profile desktop add link:<仓库绝对路径>` 安装。安装后重启 DSH。
- 侧边栏出现「接口台」后打开即可。首次打开会读取当前会话工作目录，没有项目时自动登记一个并选中；顶栏项目下拉可切换空间，也可新建。

## 界面速览

- **接口**：左侧请求列表（按集合组织）；中间请求编辑器（方法、URL、参数、请求头、Body、Auth、变量、断言）；右侧响应面板；下方历史列表。
- **流程**：选择或新建流程，添加步骤（引用已保存请求），设置步骤变量、断言、提取、间隔、超时、TLS、重定向、重试与失败停止，点「运行」查看逐步时间线，点「运行历史」回看最近 20 次快照。
- **用例 / 套件**：用例绑定一个已保存请求并带断言、提取、变量与数据行；套件按顺序组织用例步骤，支持全部运行、只跑失败、按标签运行和指定用例。
- **环境 / 报告 / 设置**：管理变量层与激活环境；查看基线与 flake；管理项目保留与采样设置。
- **右侧栏「实时接口」**：无需打开接口台页面，agent 调用接口台工具时自动显示当前调用的元数据；可切换「实时 / 历史」、按会话筛选、打开详情抽屉复制或导出证据。面板不保存正文与密钥，事件只在内存中，重启即清空。

## 请求、环境与变量

- 新建请求：选方法、填 URL，可直接按 `Ctrl/Cmd + Enter` 发送，再从响应的「保存」或历史行「保存为请求」创建命名请求。建议同时填写 `key`（项目内唯一的稳定标识）、`tags`、`purpose`、`expectation` 与 `status`，方便 agent 复用与发现。
- 变量写法为 `{{name}}`，可用于 URL、参数、请求头、认证与正文。优先级：全局 < 项目 < 激活环境 < 请求变量 < 调用覆盖。
- secret 变量在界面、工具输出、历史与导出中显示为 `***`；历史证据复跑时如果环境已变化且用过密钥，需要确认后才按当前环境发送。
- 默认只允许访问回环地址；确实需要访问内网测试服务时，由宿主设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1`，请求再显式传 `allowPrivateNetwork: true`。

## 断言

支持五类：`status`、`json`、`header`、`body`、`time`；操作符包括 `eq | neq | contains | not_contains | matches | not_matches | gt | gte | lt | lte | exists | type | length | in`（不同断言类型有各自允许的操作符，未知操作符直接返回 `invalid_arguments`）。JSON 路径支持点路径、下标、`*` 通配与 `..` 递归；正则断言对模式长度与输入长度有限制。

## 流程、用例与套件

- **流程**只做有序步骤编排：每步引用一个已保存请求（或内联请求），支持步骤级覆盖、提取变量供后续步骤使用、步骤间隔、超时、TLS、重定向、固定次数重试与失败后停止；一次运行共享内存 Cookie jar。不支持条件、分支、并行、循环或可视化执行顺序编辑。
- **用例**把请求与断言/提取/变量/数据行绑定；数据行把同一用例展开成多组变量，运行报告带 `rowId` / `rowName`，套件引用时也按行展开。
- **套件**步骤可以是用例或请求；可以全部运行、只跑上一次失败的用例、按 tag 运行或只运行指定用例；失败后是否停止沿用或覆盖套件设置。

## 运行与报告

- 运行记录持久化每步入参、出参、断言、提取与错误；默认 `verbosity=summary` 只带步骤状态与摘要，`steps` 带请求/响应元数据，`full` 带响应正文样本（正文上限 512 字节、整体结果约 64KB 自动裁剪）。面板中的「运行历史」载入的是快照，不会重新发请求。
- 报告页与 JSON 报告提供基线对比（新增失败、已修复、仍失败、新增/移除步骤、耗时变化）与最近 10 次运行的 flake 状态。
- agent 通过 `http_visual_run` 运行流程、用例、套件；默认单次运行总时限 180 秒，最多可设 600 秒。超时后当前请求被中止，后续步骤标记未执行，运行记录以 `cancelled` 保存并返回 `run_deadline_exceeded`；dry-run 不发送、不落库、不更新验证时间。

## CLI

```bash
dsh-http-visual-run-suite --suite <id|key|name> [--project <id|name|path>] [--select all|failed|tag|case] [--tag <tag>] [--case-id <id>] [--environment <env>] [--format json|junit|html] [--out <file>]
dsh-http-visual-export-workspace [--project <id|name|path>] [--out <file>]
dsh-http-visual-export-contract --project <id|key|name> [--out <file>]
```

退出码约定分开使用：套件运行器用 0 表示通过、1 表示失败/取消/中断、2 表示用法或运行错误；导出命令用法错误同样返回 2 并在 stderr 输出 JSON 错误。所有命令都读写同一个本地 store。

## 从旧工具名迁移

2026 年的 0.15.0 版本把 agent 工具收敛为四个入口。旧名字与对应新调用见 `CHANGELOG.md` 顶部迁移表；当前源码、测试与文档只保留新的四个工具名。

## 常见问题

- **发送前报缺少变量**：按错误列出的变量名在环境或请求变量中补齐；secret 不会在错误中回显。
- **内网地址被拒绝**：默认网络策略只放行回环；按上面的宿主环境变量与请求选项显式开启，重定向每一跳都会再次校验。
- **运行卡住或超时**：检查 `maxRunMs` 与单步 `timeoutMs`；超时会取消正在进行的请求并记录 `run_deadline_exceeded`。
- **找不到项目**：首次先调用 `http_visual_assets action=overview` 登记当前工作区，或显式传 `project`（id、名称或工作区路径）。
- **存储异常**：store 不可读、schema 高于当前支持版本或写入超过上限时，接口返回明确错误码，原文件保留，不会以空库覆盖。
