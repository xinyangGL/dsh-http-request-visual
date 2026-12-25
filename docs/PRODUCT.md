# 产品说明

接口台（dsh-http-request-visual）是 DeepSeek Harness 的可视化 HTTP 接口测试工具。核心目标是让一次接口调用同时成为**可复用资产**与**可回看证据**：人和 agent 共用同一个发送引擎、同一套环境变量与同一份历史。

## 我们只做好这一件事

- 帮开发者在 agent 协作中把接口调通、把请求保存下来、把验证过程串起来并能回放。
- 不追求成为完整 Postman 替代品，不做商业化、分发运营或生态平台。

## 当前范围

- 工作区对应的项目、集合、命名请求、环境变量与分层覆盖。
- 保存的请求可带断言、变量、认证、正文类型与 Markdown 接口契约。
- 有序流程：步骤复用已保存请求、提取变量、有限重试、失败停止、超时/重定向/TLS 覆盖、共享内存 Cookie jar 与持久化时间线。
- 用例与套件：断言、提取、数据行、按失败/标签/用例选择、基线与 flake 报告。
- 右侧栏实时面板与历史证据：全页一条 SSE、按会话隔离、内存保留、脱敏导出。
- 四个 agent 工具：`http_visual_assets`、`http_visual_send`、`http_visual_run`、`http_visual_history`；默认输出预算内联，减少上下文占用。
- 桌面 CLI：套件运行器与确定性导出。

## 明确非目标

- pre-request / post-response JavaScript 脚本沙箱、Monitor、Mock Server、团队云同步。
- 低代码工作流：不支持条件、分支、并行、循环；不支持在界面拖拽改变执行顺序。
- OpenAPI 双向同步（仅做单向接口契约文档导出）、自动修复接口、自动生成负载测试。
- 商业化、市场运营或遥测；除你显式发送的 HTTP 请求外不向外发数据。

## 设计原则

- **单一发送链路**：面板、四个工具、流程运行与导入互转最终走同一引擎。
- **流程不复制请求**：步骤保存 `requestId` 与步骤级覆盖，修改请求会作用于引用它的流程。
- **默认保守**：默认只允许回环地址；敏感值在投影、历史、导出与报告前打码；写入接口有同源、Host 与请求头保护。
- **上下文友好**：agent 工具默认返回摘要，支持字段投影与 `verbosity`；运行有时限且可中止。
- **失败可解释**：错误码固定、可机读；下一步建议与错误信息分离，不把外部响应当指令执行。

## 架构概览

```text
DSH host
├── src/host/index.js          入口：注册 4 个工具与 Web 路由
├── src/host/tools/            4 个工具的定义、共享校验与格式化
├── src/host/service.js        业务用例：项目/环境/请求/发送/历史
├── src/host/flows.js          流程、用例、套件运行与报告
├── src/host/engine.js         node:http(s) 发送、重定向、超时、限额
├── src/host/store.js          store schema v6、读写与迁移
├── src/host/lock.js           跨进程文件锁
├── src/host/routes.js         /api/dsh-http-visual 本地路由
├── src/host/redaction.js      脱敏规则
└── client.js                  esbuild 打包的 React 面板
```
