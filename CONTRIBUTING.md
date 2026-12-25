# 贡献指南

感谢你愿意改进接口台。这个项目的核心约束是「**发送引擎只有一份，行为必须与真实 DSH 宿主逐字一致**」，所以贡献时请优先保证可验证性，而不是功能数量。

---

## 环境准备

| 项 | 要求 |
| --- | --- |
| Node.js | 22（CI 使用 22，Windows + Linux 双平台） |
| DeepSeek Harness | >= 0.2.2-rc.5，仅做真实宿主校验时需要 |
| 包管理 | npm（仓库提交了 `package-lock.json`） |

```bash
git clone https://github.com/xinyangGL/dsh-http-request-visual.git
cd dsh-http-request-visual
npm ci
npm test          # 自动发现 test/*.test.mjs
```

---

## 目录结构

```
src/host/          宿主半：入口、路由、发送引擎、store、流程、报告、输出契约
src/host/tools/    四个 agent 工具的 schema 与格式化（send/assets/run/history/shared）
src/client/        客户端半源码（构建产物 client.js 入库）
client.js          构建产物，CI 会校验「重新构建后无 diff」
bin/               CLI：run-suite / export-workspace
scripts/           夹具、契约校验、E2E
test/              node --test 用例
docs/              设计与契约文档
examples/          CI 集成示例
```

Host 半只使用 node: 内置模块，**不要引入运行时依赖**；客户端唯一构建依赖是 esbuild。

---

## 必跑的检查

```bash
npm test              # 全量单元/集成测试
npm run test:fixture  # 宿主夹具：4 accepted / 19 rejected / 30 values（无需 DSH）
npm run test:host     # 真实 DSH 宿主逐字比对（需 DSH_TOOLS_ENTRY）
npm run smoke         # 冒烟
npm run build         # 重新生成 client.js，必须与入库版本一致
```

改动 `src/client/**` 时必须提交重新构建的 `client.js`，否则 CI 的 `git diff --exit-code -- client.js` 会失败。

真实宿主校验需要：

```bash
export DSH_TOOLS_ENTRY=/path/to/@deepseek-ai/dsh-tools/lib/index.js
npm run test:host
```

---

## 修改输出契约时的额外要求

`src/host/output-contract.js` 是 DSH 宿主 schema 校验的镜像，任何行为差异都会让工具调用在真实宿主上失败。改这里必须：

1. 先在**真实宿主**上跑出期望行为（写个小脚本直接调宿主）；
2. 在 `scripts/host-contract.mjs` 里加入边界用例，必要时 `npm run test:host:update` 重新生成夹具；
3. 确认 `npm run test:fixture` 与 `npm run test:host` 同时通过；
4. 同步更新 [docs/TESTING.md](docs/TESTING.md) 与 CHANGELOG。

**不要为了「看起来更严格」而偏离宿主**：更严格同样是一种不兼容。

---

## 提交规范

- 一个提交只做一件事；修复与重构分开。
- 提交信息用祈使句，说明「改了什么、为什么」，例如：
  `fix: wrap ownKeys trap errors as invalid_tool_output`
- 行为、工具面或文档改动请在 `CHANGELOG.md` 顶部用一条概括的变更说明；不把逐版本修复流水账写进 README 与设计文档。
- 不要提交：`node_modules/`、`*.tgz`、临时目录（`.tmp-*` 已在 `.gitignore`）。

---

## 发布流程

1. 更新 `package.json` 与 `src/host/version.js` 的版本号（两处必须一致）。
2. 在 `CHANGELOG.md` 顶部写当前版本的变更说明（含破坏性迁移表）；README 只写当前版本号，不写测试数量或 bundle 哈希；不要恢复逐版本市场/路线图长文。
3. `npm run build`，确认 `client.js` 变化符合预期且与源码一致。
4. 跑完整矩阵：`npm test`、`npm run test:fixture`、`npm run smoke`、`npm run build`。真实宿主 E2E（`scripts/e2e.mjs`）需要本机 DSH，只在环境具备时手动运行并记录宿主版本；不要把旧结果写成当前验收。
5. `npm pack`，校验包内文件与仓库一致。
6. 提交并打 tag：`git tag -a v<version> -m "<version>"`，推送默认分支与 tags。

---

## 文档

- 面向使用者：[docs/USAGE.md](docs/USAGE.md)
- 面向集成者：产品说明、数据模型、工具契约、路由
- 改动行为时，同步更新对应文档；文档里的错误码、路径、字段名必须与代码一致。

---

## 报告问题

- 功能缺陷与建议：GitHub Issues（附版本、复现步骤、期望/实际）。
- 安全漏洞：**不要开公开 issue**，按 [SECURITY.md](SECURITY.md) 私下上报。

提交 PR 前请确认 `npm test` 与 `npm run test:fixture` 全绿，并在描述里贴出验证命令与结果。
