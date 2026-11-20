# 测试

## 运行

```bash
npm test          # node --test，5 个文件 40 个用例
npm run smoke     # 用 fake ctx 验证插件契约（4 工具 + 1 条 prefix 路由）
npm run build     # esbuild 打包 src/client/index.jsx -> client.js
```

Windows 下 `npm test` 显式列出文件，避免 cmd 不展开 glob。

## 覆盖

| 文件 | 用例 | 重点 |
| --- | --- | --- |
| test/store.test.mjs | 6 | 空库 revision/schema；项目+请求 CRUD；重名 409 带 id；baseRev 冲突 409；公开投影打码而原始存储保留明文；历史裁剪到 200；v1 迁移幂等 + 备份；v2→v3 升级保留数据、流程数组为空并落盘 |
| test/engine.test.mjs | 9 | 真实 127.0.0.1 HTTP 服务：GET + 断言；断言失败 actual/expected；缺变量不发网络；303 POST→GET；307 保方法保 body；超时；内网拒绝；404 保留 body；Authorization 打码 |
| test/routes.test.mjs | 12 | health、跨源 403、bootstrap 提议项目、同路径幂等、请求 CRUD + 409、send + 历史、/state 304、promote、curl 互转、Postman 导入、SSE 首帧、清空历史 + 未知路由 404 |
| test/client.test.mjs | 1 | 用 vm + fake `window.__ModuleLoader__` 加载 client.js：模块 id、`inject=['slots','locale']`、2 个插槽注册、order 52、main key |
| test/flow.test.mjs | 12 | normalizeFlow/normalizeExtractor 默认值与上限；extractValue 的 json/header/status/regex 与全部失败分支；createFlow 掩码与 listFlows lastRun；真实本机 HTTP 上跑通「提取 token → 下一步注入头」；断言失败 + stopOnFailure；extract_failed 与 defaultValue 兜底；request_not_found；禁用步骤跳过；/flows 与 /runs 路由全链路（创建/列表/运行/摘要/明细/清空/改名/删除/404/405）；http_visual_flow 工具按项目路径 save/list/run 与 project_not_found |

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
