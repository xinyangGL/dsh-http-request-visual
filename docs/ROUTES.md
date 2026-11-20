# Web 路由

前缀：`/api/dsh-http-visual`，以 `kind: 'prefix'` 注册到 DSH webServer，处理原始 Node `req/res`。

## 通用约定

- 同源校验：`origin` 缺失放行；`origin` 的 host 必须等于 `Host`；`sec-fetch-site: cross-site` 一律 403。
- 请求体上限 8MB，JSON。
- 成功：`{ ok: true, ... }`；失败：`{ ok: false, error, code, details? }`。
- 无 CORS 头；无整包 PUT。

## 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | /health | `{ ok, name, version, clientBuilt, stats }` |
| GET | /bootstrap?cwd= | 启动数据：项目列表、按 cwd 提议/创建的项目、store、历史、健康状态 |
| GET | /state?since= | `since` 等于当前 revision 时 304，否则返回 store + revision |
| GET | /events | SSE；首帧 `event: state`，之后每次变更推 `{ revision, domains, projectId, at }`，15s 心跳；最多 20 连接 |
| GET/POST | /projects | 列表 / 创建（`cwd`、`name`；同路径幂等） |
| PATCH/DELETE | /projects/:id | 改名 / 删除（DELETE 需 `?confirm=1`） |
| GET/POST | /collections | 集合列表 / 创建 |
| PATCH/DELETE | /collections/:id | 更新 / 删除 |
| GET/POST | /requests?projectId= | 列表 / 创建 |
| PATCH/DELETE | /requests/:id | 更新（带 `baseRev` 乐观锁）/ 删除 |
| POST | /requests/:id/duplicate | 复制，可传 `name` |
| GET/POST | /environments | 列表 / 创建（`projectId` 为 null 即全局） |
| PATCH/DELETE | /environments/:id | 更新 / 删除 |
| POST | /environments/:id/activate | 激活到某项目（`projectId`） |
| GET/POST | /flows?projectId= | 流程列表（含 `lastRun` 摘要）/ 创建 |
| PATCH/DELETE | /flows/:id | 更新（`steps` 整体替换，`***` 还原 secret）/ 删除（连带运行记录） |
| POST | /flows/:id/run | 顺序运行；body `{ variables, environment, stopOnFailure, source, sessionId }` |
| GET/DELETE | /flows/:id/runs?limit= | 运行摘要列表（默认 20，上限 100）/ 清空该流程运行记录 |
| GET | /runs/:id | 单次运行完整步骤明细 |
| GET | /graph?projectId= | 空间业务图：`{ project, graph, revision }`（layout/annotations/mutes/layoutRev） |
| PATCH | /graph/layout | 保存节点坐标；body `{ projectId, moves, baseLayoutRev }`，冲突 409 `layout_conflict` |
| POST | /graph/annotations | 新增人工边或便签；body `{ projectId, annotation }` |
| PATCH/DELETE | /graph/annotations/:id | 修改 / 删除标注（DELETE 用 `?projectId=`） |
| POST | /graph/mutes | 静音派生边；body `{ projectId, key }` |
| DELETE | /graph/mutes/:key?projectId= | 取消静音 |
| POST | /send | 发送；body 同 `http_visual_send` |
| GET/DELETE | /history?projectId= | 历史列表 / 清空 |
| POST | /history/:id/promote | 历史转请求，可传 `name` |
| POST | /curl | 解析 cURL 为请求模板 |
| POST | /curl/export | 请求模板导出 cURL 命令 |
| POST | /import/postman | Postman Collection v2 导入，返回 `{ collection, imported, environment, warnings }` |

## 状态码

| 码 | 场景 |
| --- | --- |
| 200 | 成功 |
| 304 | `/state` 的 revision 未变 |
| 400 | 参数非法（invalid_request / invalid_url / invalid_curl） |
| 403 | 跨源（cross_origin） |
| 404 | 未知路由或实体不存在（含 `flow_not_found`、`run_not_found`、`annotation_not_found`） |
| 405 | 方法不允许 |
| 409 | 重名（duplicate_name）、版本冲突（revision_conflict）、布局冲突（layout_conflict） |
| 413 | 请求体过大 |
| 500 | 未预期错误（internal） |
