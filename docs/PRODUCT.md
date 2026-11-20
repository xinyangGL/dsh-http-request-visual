# 接口台 · 产品说明

接口台（dsh-http-request-visual）是 DeepSeek Harness 的可视化 HTTP 接口测试工作台。它把“临时 curl”变成可复用的接口资产：请求有名字、按工作区分项目、按环境切变量、响应与断言同屏，agent 与人都走同一条发送链路。

## 目标

1. **agent 开发期闭环**：agent 调接口不再拼 curl 字符串，改用 `http_visual_send`，结果直接落历史，人可以在面板里回看同一份请求与响应。
2. **人的可读性**：方法、URL、状态码、耗时、响应头、正文、断言结果一屏可见。
3. **可复用**：请求命名保存、项目内唯一；环境变量分层，密钥不回显。

## 非目标

- 不做完整 Postman 替代（脚本、集合运行器、Mock Server、团队云同步均不在 0.1）。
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

### agent：调用接口

```text
http_visual_send { method: "POST", url: "{{baseUrl}}/users", body: {...}, assertions: [{ type: "status", op: "eq", expected: "201" }] }
```

返回 `{ ok, code, request, response, assertions, historyId, project, warnings, summary }`。agent 拿 `summary` 决策，人拿 `historyId` 在面板回看。

## 设计原则

- **单一发送引擎**：面板、工具、curl 导入最终都走 `src/host/engine.js`，不存在两套行为。
- **密钥不出主机**：store 明文保存，但所有读接口（面板、工具、SSE）统一经过 `publicStore` 打码；导出/复制也不回显。
- **乐观并发**：实体带 `rev`，更新带 `baseRev`，冲突返回 409 而不是静默覆盖。
- **同源优先**：Web 路由只服务同源页面；跨源一律 403。
- **失败可解释**：错误码固定集合（见 TOOLS.md），UI 与工具共用。

## 架构

```text
DSH host
├── src/host/index.js     插件入口：3 个工具 + web 路由
├── src/host/store.js     schema v2、原子写、串行 mutate、v1 迁移、订阅
├── src/host/service.js   业务用例（项目/请求/环境/发送/历史）
├── src/host/engine.js    node:http(s) 发送、重定向、超时、截断、断言
├── src/host/variables.js 变量分层与 {{name}} 替换
├── src/host/routes.js    /api/dsh-http-visual/* 原始 Node 路由
├── src/host/curl.js      cURL 互转
├── src/host/postman.js   Postman v2 导入
└── client.js             esbuild 打包的 Web 面板（React）
```

## 与参考插件的关系

发送引擎、store 形态、web 路由与客户端插槽契约参考了 dsh-postman-desktop 1.0.1（MIT，作者 zhounian6688-like）。本插件重写了数据模型（项目/环境分层、rev 并发、v1 迁移）、工具契约（3 个结构化工具）、断言与客户端界面，并在 NOTICE 中保留署名。
