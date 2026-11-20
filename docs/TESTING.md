# 测试

## 运行

```bash
npm test          # node --test，4 个文件 27 个用例
npm run smoke     # 用 fake ctx 验证插件契约（3 工具 + 1 条 prefix 路由）
npm run build     # esbuild 打包 src/client/index.jsx -> client.js
```

Windows 下 `npm test` 显式列出文件，避免 cmd 不展开 glob。

## 覆盖

| 文件 | 用例 | 重点 |
| --- | --- | --- |
| test/store.test.mjs | 5 | 空库 revision/schema；项目+请求 CRUD；重名 409 带 id；baseRev 冲突 409；公开投影打码而原始存储保留明文；历史裁剪到 200；v1 迁移幂等 + 备份 |
| test/engine.test.mjs | 9 | 真实 127.0.0.1 HTTP 服务：GET + 断言；断言失败 actual/expected；缺变量不发网络；303 POST→GET；307 保方法保 body；超时；内网拒绝；404 保留 body；Authorization 打码 |
| test/routes.test.mjs | 12 | health、跨源 403、bootstrap 提议项目、同路径幂等、请求 CRUD + 409、send + 历史、/state 304、promote、curl 互转、Postman 导入、SSE 首帧、清空历史 + 未知路由 404 |
| test/client.test.mjs | 1 | 用 vm + fake `window.__ModuleLoader__` 加载 client.js：模块 id、`inject=['slots','locale']`、2 个插槽注册、order 52、main key |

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
