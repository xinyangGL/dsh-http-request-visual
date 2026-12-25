# 接口台 · dsh-http-request-visual

DeepSeek Harness 的可视化 HTTP 接口测试台。它把发请求、保存请求、环境变量、断言、按顺序串联的流程、用例与套件、运行历史和可回放的证据放在一个本地工具里；人和 agent 走同一条发送链路。

> 不是 Postman 的替代品，而是 agent 开发期的接口工作台：一个插件、四个 agent 工具，聚焦「发一次并留下可复用证据」。

![实时接口面板](docs/screenshot-live.png)

![请求工作区](docs/screenshot-requests.png)

## 安装

要求 Node.js 22+，DSH `>= 0.2.2-rc.5`（见 `package.json` 的 `engines.dsh`）。唯一构建依赖是 esbuild，宿主代码不引入运行时依赖。

推荐直接从 GitHub 安装（仓库内的 `client.js` 已构建并随包提供，安装时不需要本地构建）：

```bash
dsh plugin --profile desktop add github:xinyangGL/dsh-http-request-visual
```

也可以从 [Releases](https://github.com/xinyangGL/dsh-http-request-visual/releases/latest) 下载 `dsh-http-request-visual-0.15.0.tgz`，再安装本地压缩包：

```bash
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.15.0.tgz
```

本地开发时再走源码构建与 `link:` 安装：

```bash
git clone https://github.com/xinyangGL/dsh-http-request-visual.git
cd dsh-http-request-visual
npm install && npm run build
dsh plugin --profile desktop add link:/absolute/path/to/dsh-http-request-visual
```

安装后重启 DSH，侧边栏会出现「接口台」。只有改了前端源码才需要重新 `npm run build`。

## 五分钟上手

1. 打开侧边栏「接口台」。首次打开会按当前会话工作目录自动登记并选中项目。
2. 粘贴 URL（例如 `https://httpbin.org/get`），按 `Ctrl/Cmd + Enter`。状态、耗时、响应头、正文与断言结果出现在右侧，并进入底部历史。
3. 点历史行「保存为请求」，命名后即可在请求编辑器里复用，或点「保存」从当前草稿创建。
4. 在「环境」里定义 `baseUrl`、`token` 等变量，用 `{{baseUrl}}` 模板复用；secret 变量始终打码。
5. 把多个已保存请求按顺序组成「流程」，步骤之间可提取变量串联；用例与套件则复用同一运行引擎和运行记录。
6. 修改前端源码或 i18n 后重跑 `npm run build`，确认 `git diff --exit-code -- client.js` 为空。

## 四个 agent 工具

| 工具 | 用途 |
| --- | --- |
| `http_visual_assets` | 管理保存的请求、用例、套件、流程：`overview` 读项目摘要并在省略项目时登记当前工作区；`list/get/save/update/delete` 管理资产；`promote` 把历史证据保存为请求。 |
| `http_visual_send` | 发送请求并写入历史。支持内联请求、`requestRef`（key 或名称）与 `requestId` 复用、`historyId` 复跑、断言、`dryRun`、`idempotencyKey`、`save`/`saveName` 以及 `select/fields/maxBodyChars` 输出预算。 |
| `http_visual_run` | 运行与查看流程、用例、套件：`target=flow|suite|case` 与 `ref`；`action=list` 列出最近运行，`action=report` 取 JSON 报告；`verbosity=summary|steps|full` 控制返回体积。agent 运行默认总时限 180 秒，可用 `maxRunMs`（1000–600000）调整。 |
| `http_visual_history` | 只读查看历史证据：`get/list/session`，不发送网络、不写 store、不产生实时事件。 |

典型顺序：`http_visual_assets action=overview` → `action=list` 找已有接口 → `http_visual_send`（可带 `save: true`）→ 需要回归时用 `http_visual_run` → 用 `http_visual_history` 回看证据。除 `overview` 外，其余动作需要能解析到一个明确项目；只有 `list` 支持 `project=all`。`overview`、资产列表与运行列表支持关键词与标签筛选。

## 核心能力

- **空间、环境与请求**：项目按会话工作目录自动登记，路径归一化后 1:1 对应；环境变量按「全局 < 项目 < 选中环境 < 请求级 < 调用级」覆盖；secret 变量在界面、工具输出、历史与导出中打码。
- **请求与响应**：方法、URL、查询参数、请求头、Body（json / text / xml / urlencoded / formdata / binary）、认证、变量与断言可保存；响应显示状态、耗时、大小、重定向链、响应头与正文。
- **断言**：状态码、JSON 路径（通配与递归）、响应头、正文与耗时；失败时保留 expected/actual；未知操作符直接报错，不静默按 eq 执行。
- **流程**：按顺序复用已保存请求；步骤级变量、断言、提取（JSON / header / status / body 正则）、间隔、超时、TLS、重定向、有限重试与失败停止；一次运行共享内存 Cookie jar；持久化完整时间线，可回看最近运行。
- **用例、套件与数据行**：用例是一个请求加断言/提取/变量；数据行为同一用例准备多组变量并展开为稳定步骤；套件支持全部、只跑失败、按标签与指定用例运行。
- **报告与基线**：运行报告包含步骤、断言、提取与基线对比；最近 10 次运行给出 flake 标记。
- **历史证据与导出**：每次调用统一落历史，支持按项目、会话、关键词、结果筛选、复跑与转存请求；可导出会话 Markdown/HTML 证据报告与确定性的工作区 JSON。
- **接口契约文档**：每个已保存请求可写 Markdown `contract`，`GET /contract/export` 或 `dsh-http-visual-export-contract` 输出稳定排序的接口文档（只含 active/draft，敏感值打码）。
- **右侧栏实时接口**：agent 调用工具时，原生右侧栏自动显示实时元数据、历史页签、详情抽屉与导出；全页共用一条 SSE，断线重连后按事件缺口重新同步快照。
- **CLI**：`dsh-http-visual-run-suite`（JSON / JUnit / HTML 报告与退出码）、`dsh-http-visual-export-workspace`、`dsh-http-visual-export-contract`。
- **零遥测**：除你显式发送的请求外不向外发送任何数据；数据保存在本机。

## 安全边界

- 路由只注册在本机 DSH Web 服务的 `/api/dsh-http-visual` 前缀下，校验同源与 Host 白名单；POST/PATCH/DELETE 必须带 `x-dsh-http-visual: 1`。默认只接受 `127.0.0.1`、`localhost`、`::1`，局域网访问需宿主配置 `DSH_HTTP_VISUAL_ALLOWED_HOSTS`。
- 默认网络策略只放行回环地址。RFC1918、链路本地、元数据地址、CGNAT、IPv6 ULA 等默认拒绝；需访问内网时由宿主设置 `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1`，且请求显式传 `allowPrivateNetwork: true`。解析出的地址会被固定用于连接，重定向每一跳都重新校验，跨源重定向移除凭据相关请求头。
- secret 变量不会出现在状态读取、工具结构化输出、历史或导出中。历史快照在写入前打码；已保存请求模板保留原始值以便复跑，但所有读取接口继续打码；无法还原的掩码值不会被静默发送。
- 导入 Postman / cURL 时不执行其中的脚本，仅解析数据并告警。

## 兼容与验证

- 适配 DSH `>= 0.2.2-rc.5`（`package.json` 的 `engines.dsh`）。版本更新可能在 pre-1.0 期间调整工具入口，请以本文件和 CHANGELOG 为准。
- 仓库内测试使用 Node 内置 `node:test` 与本地夹具，不需要外部网络；CI 在 Windows 与 Linux 上运行测试、契约夹具、smoke 与 bundle 一致性检查。
- 当前 0.15.0 已通过单测、契约夹具、smoke 与构建校验，并在 DSH 0.4.0-alpha.1 上跑通真实宿主端到端脚本（99/99 项检查）；方法见 [测试](docs/TESTING.md)。旧的逐版本兼容记录只保留在 `CHANGELOG.md`。

## 文档

- [使用指南](docs/USAGE.md)
- [Agent 工具契约](docs/TOOLS.md)
- [接口契约与文档](docs/CONTRACT.md)
- [产品说明](docs/PRODUCT.md)
- [数据模型](docs/DATA-MODEL.md)
- [Web 路由](docs/ROUTES.md)
- [测试](docs/TESTING.md) · [CI](docs/CI.md)
- [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)
- [效率评估](docs/BENCHMARK.md)（尚未实测） · [调研](docs/INSPIRATION.md) · [文档索引](docs/README.md)

## 许可

MIT。发送引擎语义与插件打包方式参考了 dsh-postman-desktop（MIT，作者 zhounian6688-like），详见 [NOTICE](NOTICE)。
