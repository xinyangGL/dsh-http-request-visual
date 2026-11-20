# 接口台 · 产品说明

接口台（dsh-http-request-visual）是 DeepSeek Harness 的可视化 HTTP 接口测试工作台。它把“临时 curl”变成可复用的接口资产：请求有名字、按工作区分项目、按环境切变量、响应与断言同屏；多个接口可以按顺序串成流程，跨步骤提取变量并回放完整执行时间线。agent 与人都走同一条发送链路。

## 目标

1. **agent 开发期闭环**：agent 调接口不再拼 curl 字符串，改用 `http_visual_send`，结果直接落历史，人可以在面板里回看同一份请求与响应。
2. **人的可读性**：方法、URL、状态码、耗时、响应头、正文、断言结果一屏可见。
3. **可复用**：请求命名保存、项目内唯一；环境变量分层，密钥不回显。
4. **可编排**：流程按顺序复用已保存请求，步骤间提取变量串联；每次运行留下逐步入参/出参/断言/错误，人和 agent 都能复盘。

## 非目标

- 不做完整 Postman 替代：pre-request / post-response JS 脚本沙箱、数据驱动多轮迭代、Monitor、Mock Server、团队云同步均不在当前范围（流程执行器已具备，见下）。
- 不做商业化与遥测；数据只在本机 `~/.dsh/http-request-visual/store.json`。
- 不代理浏览器请求，不绕过 DSH 的同源策略。

## 核心流程

### 人：首次请求

1. 打开侧边栏「接口台」→ 顶部项目下拉已按当前 DSH 工作区自动出现（或点 + 填路径）。
2. 点「新建请求」→ 填 URL → 点「发送」。
3. 下方出现状态码、耗时、大小、响应头、正文、断言结果。
4. 点「保存」把请求存进当前项目。

### 人：环境切换

「环境」下拉选一个环境，变量以 `{{baseUrl}}` 形式在 URL、参数、请求头、正文、认证字段中替换；缺失变量在发送前直接报错并列出全部缺失键，不发网络。

### 人：编排并运行流程

1. 侧边栏「流程」→ 新建流程 → 添加步骤，每步引用一个已保存请求。
2. 步骤可覆盖变量、追加断言、设置间隔与启用状态；在步骤上配置提取规则（JSON 路径 / 响应头 / 状态码 / 正文正则）。
3. 点「运行」，右侧时间线按顺序展开：每步入参（方法、URL、头、正文）、出参（状态、耗时、大小、头、正文）、断言结果与提取值。
4. 运行记录持久化，可切换历史运行对比；失败步骤标红并给出错误码，开启「失败后停止」时后续步骤跳过。

### agent：调用接口

```text
http_visual_send { method: "POST", url: "{{baseUrl}}/users", body: {...}, assertions: [{ type: "status", op: "eq", expected: "201" }] }
```

返回 `{ ok, code, request, response, assertions, historyId, project, warnings, summary }`。agent 拿 `summary` 决策，人拿 `historyId` 在面板回看。

### agent：运行流程

```text
http_visual_flow { action: "run", flow: "登录后创建订单" }
```

返回 `{ ok, run, flow, project, summary }`；`run.steps[]` 含每步状态、断言、提取值、错误码，`run.variables` 是提取后的运行变量。`action: "save"` 可用 `steps: [{ requestId }]` 直接落库，`action: "list"` 列出项目流程。

## 设计原则

- **单一发送引擎**：面板、工具、流程执行、curl 导入最终都走 `src/host/engine.js`，不存在两套行为。
- **流程不复制请求**：步骤只存 `requestId` 与步骤级覆盖，编辑请求会同步影响所有引用它的流程。
- **密钥不出主机**：store 明文保存，但所有读接口（面板、工具、SSE）统一经过 `publicStore` 打码；导出/复制也不回显。
- **乐观并发**：实体带 `rev`，更新带 `baseRev`，冲突返回 409 而不是静默覆盖。
- **同源优先**：Web 路由只服务同源页面；跨源一律 403。
- **失败可解释**：错误码固定集合（见 TOOLS.md），UI 与工具共用。

## 架构

```text
DSH host
├── src/host/index.js     插件入口：4 个工具 + web 路由
├── src/host/store.js     schema v3、原子写、串行 mutate、v1/v2 迁移、订阅
├── src/host/service.js   业务用例（项目/请求/环境/发送/历史）
├── src/host/flows.js     流程编排、跨步骤提取、顺序执行与运行记录
├── src/host/engine.js    node:http(s) 发送、重定向、超时、截断、断言
├── src/host/variables.js 变量分层与 {{name}} 替换
├── src/host/routes.js    /api/dsh-http-visual/* 原始 Node 路由
├── src/host/curl.js      cURL 互转
├── src/host/postman.js   Postman v2 导入
└── client.js             esbuild 打包的 Web 面板（React）
```

## 与参考插件的关系

发送引擎、store 形态、web 路由与客户端插槽契约参考了 dsh-postman-desktop 1.0.1（MIT，作者 zhounian6688-like）。本插件重写了数据模型（项目/环境分层、rev 并发、v1/v2 迁移）、工具契约（4 个结构化工具）、断言、流程编排与客户端界面，并在 NOTICE 中保留署名。
