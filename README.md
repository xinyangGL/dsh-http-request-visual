# 接口台 · dsh-http-request-visual

DeepSeek Harness 的可视化 HTTP 接口测试台。把「每轮对话里重写的 curl」变成磁盘上带名字的接口：按工作区分项目、按环境取变量、结果可视化、agent 与人共用同一条发送链路。

> 不是 Postman 的替代品，而是 agent 开发期的接口工作台：人看得到 agent 调了什么，agent 用得上人存好的接口。

## 安装

```bash
# 本地开发（link 安装）
dsh plugin --profile desktop add link:C:/workspace/dsh-http-request-visual

# 或发布包
npm pack
dsh plugin --profile desktop add dsh-http-request-visual-0.1.0.tgz
```

安装后重启 DeepSeek Harness，侧边栏出现「接口台」。要求 DSH >= 0.2.2-rc.5。

如果安装后侧边栏没有出现，检查 `~/.dsh/profiles/desktop/package.json` 的依赖与 `dsh.profile.bundles` 是否包含 `dsh-http-request-visual`，然后重启应用。

## 第一个请求

1. 打开「接口台」，项目下拉默认选中当前会话目录对应的项目（没有则自动创建）。
2. 粘贴 URL（如 `https://httpbin.org/get`），按 `Ctrl/Cmd + Enter`。
3. 响应状态、耗时、大小、头与正文出现在右侧；这次调用同时进入底部历史。
4. 点历史行的「保存为请求」，命名后即可复跑。

没有环境变量也能发；需要 `{{baseUrl}}` 时到「环境」页新建环境并添加变量。

## 功能

- **项目 = DSH 工作区**：按会话 cwd 自动派生，路径归一化后 1:1 对应；可重命名，不随目录删除而丢失。
- **集合与命名请求**：方法、URL、Params、Headers、Body、Auth、变量、断言可保存；请求名项目内唯一。
- **环境变量**：全局 < 项目 < 选中环境 < 请求级 < 调用级，逐层覆盖；secret 变量在界面、工具输出、历史、导出中始终掩码。
- **响应查看**：状态/耗时/大小/重定向链、响应头、正文（JSON 格式化、二进制识别、4MB 截断）、请求快照。
- **历史与可视化**：人工与 agent 调用统一时间线，带来源徽标、会话 ID、状态、耗时；面板实时刷新（SSE，失败回退轮询）。
- **断言**：状态码、JSON 路径、响应头、正文、耗时；结果逐条 pass/fail，历史保留摘要。
- **互操作**：cURL 导入/导出（保留 `{{var}}`）、Postman v2.1 collection 导入。
- **零遥测**：除你显式发送的请求外，不向外发任何数据。

## Agent 工具

| 工具 | 作用 |
|---|---|
| `http_visual_send` | 发送请求（临时 URL 或已保存 requestId），返回状态、头、正文与断言结果；自动进入历史。 |
| `http_visual_save` | 把一次调用沉淀为命名请求（name / purpose / expectation），默认仅当前会话可见。 |
| `http_visual_list` | 列出项目、集合、已保存请求、环境（值掩码）与最近历史。 |

典型用法：agent 先 `http_visual_list` 找已有接口；没有就 `http_visual_send` 调通；值得复跑时 `http_visual_save`。项目由调用会话的工作区自动决定，无需传 `project`。

断言示例：

```json
[
  { "type": "status", "op": "eq", "value": 200 },
  { "type": "json", "path": "$.data.id", "op": "exists" },
  { "type": "header", "name": "content-type", "op": "contains", "value": "application/json" },
  { "type": "latency", "op": "lt", "value": 800 }
]
```

支持 `eq | neq | in | exists | contains | matches | lt | lte | gt | gte | type`。

## 数据与隐私

- 数据文件：`~/.dsh/http-request-visual/store.json`（可用 `DSH_HOME` 或 `DSH_HTTP_VISUAL_DIR` 覆盖），权限 0600。
- 历史保存请求模板（`{{var}}` 不展开）与响应样本（每项目最多 200 条，正文样本 4KB）。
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

Host 半在 `src/host/`，纯 node: 内置模块，无运行时依赖。客户端产物 `client.js` 入库，安装时无需构建。

## 文档

- [产品说明](docs/PRODUCT.md)
- [数据模型](docs/DATA-MODEL.md)
- [工具契约](docs/TOOLS.md)
- [路由](docs/ROUTES.md)
- [测试](docs/TESTING.md)
- [效率评估](docs/BENCHMARK.md)
- [路线图](docs/ROADMAP.md)

## 许可

MIT。发送引擎语义与插件打包方式参考了 [dsh-postman-desktop](https://github.com/zhounian6688-like/dsh-postman-desktop)（MIT，作者 zhounian6688-like），详见 [NOTICE](NOTICE)。
