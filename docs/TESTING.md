# 测试

仓库使用 Node 内置 `node:test`，测试在本地临时目录与本地 HTTP 服务上运行，不访问外部网络。

## 命令

```bash
npm test              # 自动发现并运行 test/*.test.mjs（含输出契约、脱敏、锁、路由、流程、工具与文档守卫）
npm run test:fixture  # 用记录的宿主夹具复验本地 JSON Schema 镜像，不需要安装 DSH
npm run smoke         # 用假 Cordis 上下文加载插件，检查 4 个工具、1 条路由与 render 契约
npm run build         # src/client/** -> client.js
git diff --exit-code -- client.js   # CI 用来确认 bundle 无漂移
npm run test:host     # 可选：DSH_TOOLS_ENTRY 指向真实 @deepseek-ai/dsh-tools/lib/index.js 时复验宿主校验器
```

- 测试临时目录前缀来自 `test/helpers.mjs` 的 `makeTempRoot`；如果平台临时目录不可写，可设置 `HRV_TMPDIR` 指向可写目录。
- 浏览器端 bundle 由 `build.mjs` 用 esbuild 打成 DSH 模块加载器封装；React 保持 external，由宿主提供。

## 覆盖重点

- 断言操作符与 JSON 路径、未知操作符拒绝、超时与传输错误。
- 协议行为：303 方法改写、301/302 仅 POST 改 GET 且 PUT/PATCH/DELETE 保留方法与正文、307/308 保留方法正文、跨源重定向移除凭据、请求带 Content-Length。
- 网络策略：默认只放行回环、私网/元数据地址拒绝、重定向每跳复检、DNS 解析失败 fail closed、跨源凭据剥离。
- 工具面：只注册四个工具、描述与参数预算（单个描述 ≤220 字符、四项合计 ≤10000 字符）、action/kind 校验、项目范围与 `project=all` 限制、参数校验与紧凑返回。
- 运行生命周期：流程/用例/套件 dry-run 零写库/零验证时间/零 live 事件；`maxRunMs` 超时会中止在途请求、标记未执行步骤、记录 `run_deadline_exceeded` 且不验证请求，之后的快速运行不受影响。
- 历史真实性与脱敏：秘密变量、掩码断言回写、导出与报告的确定性/脱敏、幂等键、跨项目隔离。
- store：schema 升级与降级备份、锁竞争与接管、损坏保留、容量裁剪。
- 文档守卫（`test/docs.test.mjs`）：README/docs 的本地链接与图片存在；当前文档只出现四个已注册工具名；README 只声明 `package.json` 的版本；不固化 bundle 字节数/测试数量。

## 真实 DSH 宿主端到端（可选，不随 CI 默认运行）

`scripts/e2e.mjs` 需要本机安装的 DSH 与 `@deepseek-ai/dsh-tools`。先设置 `DSH_BIN` 与 `DSH_TOOLS_ENTRY`（或让默认路径可用），再以隔离工作目录运行：

```bash
node scripts/e2e.mjs
```

它会在临时工作目录里启动真实宿主、通过 HTTP 与真实 agent 工具执行接口调用与导出检查，并校验工具输出 schema。0.15.0 已在 DSH 0.4.0-alpha.1 上跑通该脚本，99/99 项检查通过；仓库不再保留旧的逐版本 E2E 清单，后续版本请把新结果与宿主版本写入发布记录，不要手工伪造数字。

## 测试原则

- 不模拟发送引擎来测工具：路由/工具测试使用本地 HTTP 服务走真实 engine，只有存储时钟/锁边界用注入。
- 断言错误码与可观察效果，不只断言「有响应」；尤其检查 `ok`、`code`、`verdict`、`revision` 与持久化内容。
- 修改工具 schema、动作名、公开错误码或文档路径时，同时更新测试与 `CHANGELOG`。
