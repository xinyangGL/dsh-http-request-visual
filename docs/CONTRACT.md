# 接口契约与 Markdown 文档

每个已保存请求可以带一段 Markdown 的 `contract`（最多 20000 字符，保存时去 BOM 并把 CRLF 归一为 LF）。它是给人看的接口说明，不参与发送，也不进入历史或运行快照。

## 字段分工

- `purpose` / `expectation` / `description`：一句话用途、预期与补充说明。
- `notes`：结构化短备注，最多 10 条，`kind` 为 `gotcha`、`convention`、`fixture`、`deprecation`，每条最多 280 字符。
- `contract`：完整契约正文，如响应字段表、错误码、示例与前端注意事项。
- `status`：`draft`（待确认）、`active`（可用）或 `deprecated`（废弃）。导出只包含 `active` 与 `draft`。

## 推荐模板

````markdown
#### 成功响应（200）

| 字段 | 类型 | 必填 | 说明 | 示例 |
| --- | --- | --- | --- | --- |
| data.id | string | 是 | 订单 ID | "o_123" |

#### 错误响应

| HTTP | code | 含义 | 前端处理 |
| --- | --- | --- | --- |
| 404 | not_found | 订单不存在 | 提示并返回列表 |

#### 示例

```json
{ "data": { "id": "o_123" } }
```

#### 前端注意

- 金额单位为分；时间为 ISO 8601 字符串。
````

方法、URL 模板、查询参数、请求头、认证方式、变量与请求体由导出器从请求配置生成，不必在正文里重复；敏感值会按现有脱敏规则处理。

## 工作流

1. **Agent 起草**：调用 `http_visual_assets action=overview` 了解已有接口与约定，用 `http_visual_assets kind=request action=save` 保存请求，填 `status: "draft"` 以及 `purpose`、`expectation`、`notes`、`contract`。后端未就绪也可以先用变量模板（如 `{{baseUrl}}/orders`）。
2. **人确认**：在请求编辑器「说明与契约」文本域或接口修改 `contract`；确认后把 `status` 调为 `active`。状态变更需人明确操作，不自动推断。
3. **导出并提交**：
   `dsh-http-visual-export-contract --project <id|key|名称> --out docs/api-contract.md`
   或 `GET /api/dsh-http-visual/contract/export?projectId=<id>`（也可传 `project=<名称或工作区>`）。输出稳定排序，不含生成时间、本机路径、环境值或明文密钥；重复导出逐字节一致。
4. **配套测试**：用 `http_visual_assets kind=case action=save` 建立绑定 `requestId` 的用例（断言、提取、变量、数据行），用 `kind=suite` 组织套件；用 `http_visual_run` 或界面运行。

## 导出内容

- 标题为 `# <空间名> 接口契约`；按集合分组（无集合的归入「未分组接口」），按名称稳定排序；只含 `active` 与 `draft`，并标明草稿状态。
- 每个接口包含：名称、方法与 URL 模板、状态、用途、预期、说明、标签、key、查询参数表、请求头表、认证方式（不显示凭据）、变量表（secret 显示 `***`）、请求体（JSON/XML/text 代码块、表单字段表，binary 省略）、`#### 接口契约` 原文、结构化备注、关联的未废弃用例名称/key/tags/断言数。
- 不含：已废弃接口与用例、环境变量值、本机路径、内部生成时间、测试运行历史。
- 请求头、参数、变量、正文、URL 与契约正文中的常见凭证会按脱敏规则打码；仍不要主动把真实密码写进 `contract`。
- 导出正文中单个 `contract` 超过 20000 字符时，保存请求返回 400 `contract_too_long`，不会静默截断。

## 边界

- `contract` 只用于文档；发送、流程、套件执行都不解析或发送它，也不影响请求指纹与幂等键。
- 历史请求快照与运行步骤快照不保存 `contract`，避免长文档随每次调用落盘；工作区导出会包含打码后的契约正文。
- 契约不能替代可执行断言；可执行的验证由请求/用例的 `assertions` 与运行记录承担。

## 相关 CLI 与错误

- `dsh-http-visual-export-contract [--project <ref>] [--out <file>]`；`--out -` 或省略 `--out` 时写 stdout；`--help` 退出码 0，用法错误退出码 2。
- 保存/读取契约的接口与工具：`http_visual_assets kind=request action=save|update|get`；错误码 `contract_too_long`、`project_required`、`project_not_found`。
