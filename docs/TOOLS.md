# Agent 工具契约

三个工具都在插件 `apply()` 时注册；每个工具声明 `parameters`（JSON Schema）与 `output.schema`，`render` 返回一段文本摘要供模型直接阅读。

## http_visual_send

发送一个请求，自动落历史。二选一：

- `requestId`：发送已保存请求（可同时给字段覆盖，未给的字段沿用原请求）；
- 内联 `method` + `url`：不保存也能发。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| requestId | string | 已保存请求 id |
| project / cwd | string | 内联请求的归属项目；缺省按会话工作区解析 |
| method | string | GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS |
| url | string | 可含 `{{var}}` |
| params / headers | array | `[{key,value,enabled}]` |
| body | object | `{type,raw,urlencoded,formdata,binaryBase64}` 或字符串（按 JSON/文本推断） |
| bodyType | string | `json|text|xml|urlencoded|formdata|binary` |
| form | array | `[{key,value}]`，等价 urlencoded |
| auth | object | `{type,token,username,password,key,value,in}` |
| variables | array/object | 调用级变量覆盖，优先级最高 |
| assertions | array | `[{type,op,path,header,expected}]` |
| timeoutMs | number | 默认 30000，上限 120000 |
| followRedirects | boolean | 默认 true，最多 5 跳 |
| verifyTls | boolean | 默认 true |
| allowPrivateNetwork | boolean | 默认 true；false 时内网地址直接拒绝 |
| save / saveName | boolean/string | 为 true 时把本次请求保存为项目请求 |

返回：

```json
{
  "ok": true,
  "code": null,
  "request": { "method": "GET", "url": "https://…", "headers": [], "bodyPreview": "", "bodyBytes": 0 },
  "response": { "status": 200, "statusText": "OK", "headers": [], "bodyText": "…", "size": 12, "ms": 42, "truncated": false, "redirects": [] },
  "assertions": { "passed": 1, "total": 1, "results": [] },
  "historyId": "h_...",
  "project": { "id": "p_...", "name": "…" },
  "revision": 7,
  "warnings": [],
  "summary": "GET https://…\nHTTP 200 OK · 42ms · 12B"
}
```

失败时 `ok=false`，`code` 为下表之一；若请求已到达服务器，`response` 仍会返回。

| code | 含义 |
| --- | --- |
| invalid_url | URL 非法或缺少协议 |
| missing_variables | 变量未定义，`details.missing` 列出全部键，**不发网络** |
| dns / connect / tls | 网络阶段失败 |
| timeout | 超过 timeoutMs |
| aborted | 调用方取消 |
| too_large | 响应超过 8MB |
| private_network_blocked | 内网地址且 allowPrivateNetwork=false |
| http_error | 收到 4xx/5xx（响应仍完整返回） |

## http_visual_save

保存/更新请求。`name` 必填，项目内唯一；重名返回 409 `duplicate_name`，`details.id` 给出已有请求。支持 `purpose`、`expectation`、`description`、`visibility`。

## http_visual_list

列项目内请求，`query` 模糊匹配名称/URL，默认 50 条、上限 200。没有 `project` 时先按会话工作区找项目，找不到则列出全部项目。secret 已打码。

## 示例

```json
{
  "name": "http_visual_send",
  "arguments": {
    "method": "POST",
    "url": "{{baseUrl}}/users",
    "headers": [{ "key": "content-type", "value": "application/json" }],
    "body": { "type": "json", "raw": "{\"name\":\"demo\"}" },
    "variables": { "baseUrl": "https://api.example.com" },
    "assertions": [
      { "type": "status", "op": "eq", "expected": "201" },
      { "type": "json", "op": "exists", "path": "$.id" }
    ]
  }
}
```
