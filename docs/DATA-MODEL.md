# 数据模型

## 存储位置与文件

- 默认 `~/.dsh/http-request-visual/store.json`；可用 `DSH_HOME` 或 `DSH_HTTP_VISUAL_DIR` 覆盖数据目录。
- schema 常量 `SCHEMA_VERSION = 6`；文件顶层 `schemaVersion: 6`，并带 `revision`、`projects`、`collections`、`environments`、`requests`、`flows`、`flowRuns`、`cases`、`suites`、`history`、`settings` 等字段。
- 文件写入使用跨进程锁 `store.json.lock` 与异步原子替换；默认软上限 8MB、硬上限 16MB；超过软上限先裁剪最旧历史与运行（保留最低证据数量），仍超硬上限才返回 413 `store_too_large`。
- 读不出的 store 或高于当前支持版本的 schema 返回 503 `store_unreadable` / `store_schema_unsupported`，原文件保留，不会改名为损坏文件或以空库覆盖。

## 主要实体

| 实体 | 关键字段 |
| --- | --- |
| Project | `id`、`name`、`path`（归一化工作区路径）、`kind`、`status`、`settings`（`captureBodyBytes`、`sensitiveHeaders`、`retention`/`maxHistory`）、`rev` |
| Collection | `id`、`projectId`、`name`、`description`、`order` |
| Request | `id`、`projectId`、`collectionId`、`name`、`key`、`method`、`url`、`params`、`headers`、`body`、`auth`、`variables`、`assertions`、`purpose`、`expectation`、`description`、`contract`、`notes`、`tags`、`status`、`visibility`、`rev`、`lastVerifiedAt`、`createdAt`、`updatedAt` |
| Environment | `id`、`projectId`（null 表示全局）、`name`、`variables`（含 `secret` 标记）、`rev` |
| Case | `id`、`projectId`、`name`、`key`、`requestId`、`assertions`、`extract`、`variables`、`rows`（最多 50 行、每行 30 个变量）、`tags`、`status`、`notes`、`lastRun`、`lastVerifiedAt` |
| Suite | `id`、`projectId`、`name`、`key`、`steps`、`stopOnFailure`、`tags`、`status`、`notes`、`lastRun`、`lastVerifiedAt` |
| Flow | `id`、`projectId`、`name`、`description`、`steps`、`stopOnFailure`、`lastRun` |
| FlowRun | `id`、`targetKind`（`flow\|case\|suite`）、`flowId`、`projectId`、`status`（`running\|passed\|failed\|cancelled\|interrupted`）、`steps`、`variables`、`environmentId`、`source`、`sessionId`、`ms`、`error`、`startedAt`、`finishedAt` |
| History | `id`、`callId`、`projectId`、`requestId`、`source`、`sessionId`、`tool`、`runId`、`method`、`url`、`status`、`ms`、`size`、`ok`、`verdict`、`request`（脱敏模板/快照）、`response`（公开投影）、`assertions`、`timings`、`environment`、`variables`、`secretKeys`、`masked` |

## 流程步骤与运行

- 流程步骤：`requestId` 或步骤引用的请求、`name`、`enabled`、`variables`、`assertions`、`extract`、`delayMs`、`timeoutMs`、`followRedirects`、`verifyTls`、`allowPrivateNetwork`、`retries`、`retryDelayMs`。
- 运行步骤记录：`index`、`stepId`、`requestId`、`caseId`、`rowId`/`rowName`、`name`、`method`、`url`、`ok`、`status`、`ms`、`size`、`attempts`、`assertions`（`passed/total/results`）、`extract`、`error`、`warnings`、`request`、`response`、`skipped`/`cancelled`/`notRun` 与 `reason`、`startedAt`、`finishedAt`。
- 单次运行最多保留 500 条步骤样本，响应正文样本默认 4KB；`secret` 步骤变量、数据行变量与敏感提取值在读取投影时打码。运行为空结果时 `verbosity` 决定返回裁剪。
- 运行报告（`GET /runs/:id/report`、`http_visual_run action=report`）为 JSON，包含运行、项目、步骤（断言/提取）、`baseline`、`comparison` 与 `flake`。

## 历史证据与脱敏

- 历史记录包含请求指纹（`requestFingerprint`）与响应指纹（`bodySha256`、`bodyBytes`、`bodyTruncated`、`contentType`）以及环境/变量来源、`masked` 标记；默认每个项目最多 200 条历史，可在项目 `settings.retention` 调整。
- 写入前对明文 `authorization`、`cookie`、`x-api-key` 等敏感头、敏感 query 与 `auth` 值替换为 `***`，保留 `{{var}}` 占位符；已保存请求模板为支持复跑保留原值，但所有读取接口、工具输出与导出继续打码。
- `publicRequest`/`publicCase`/`publicSuite`/`publicFlow`/`publicRun` 等公开投影统一作用于界面、工具与历史；断言带稳定随机 `id`，回写时按 `id` 还原，无法唯一还原时返回 409 `masked_value_unresolved`（或 `masked_url_unresolved`）。
- 工作区导出（`GET /workspace/export`、CLI）输出确定性 JSON（格式版本 2）：按 id 排序、去时间戳、打码正文敏感键与表单行、省略 binary 正文、不导出本机 `project.path`，`digest` 为规范化内容的 sha256。

## 设置与迁移

- 项目 `settings`：`captureBodyBytes`（正文采样字节数）、`sensitiveHeaders`（额外敏感名）、`retention`/`maxHistory`（历史保留上限）；通过 `PATCH /projects/:id` 修改后立即生效。
- 旧 schema 升级会先备份 `store.json.v4.bak` / `store.json.v5.bak` 等；高于当前版本的 schema 会先备份再降级并保留兼容数据。迁移失败返回 503，不返回空库。
- 版本历史与升级细节统一记录在 `CHANGELOG.md`；本文件只描述当前 schema v6。
