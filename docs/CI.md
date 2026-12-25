# CI 集成

## 在 CI 里运行套件

套件运行与导出都有 headless CLI，不需要启动 DSH 界面：

```bash
export DSH_HTTP_VISUAL_DIR="$PWD/.ci/http-visual"
dsh-http-visual-run-suite \
  --project api-bench \
  --suite smoke \
  --format junit --out evidence/junit.xml
```

退出码：`0` 全部通过；`1` 有失败/取消/中断；`2` 用法或运行时错误（`--help` 为 0）。失败时也会尽量写出 JUnit，便于定位断言与响应。常用选项：`--select all|failed|tag|case`、`--tag`、`--case`、`--environment`、`--format json|junit|html`、`--out <path>`、`--verbose`。

`dsh-http-visual-export-workspace --project <ref> --out workspace.json` 可导出确定性的项目 JSON（按 id 排序、去时间戳、打码并省略二进制正文），适合做配置 review 与 diff；它不是可运行的 store。`dsh-http-visual-export-contract --project <ref>` 可导出接口契约 Markdown。

## 凭据

store 中的环境变量可能含真实凭据，**不要把 store.json 提交进仓库**。CI 使用一次性 store：通过 secret 挂载/注入到 `DSH_HTTP_VISUAL_DIR`，只放 CI 专用测试账号与目标地址，运行后删除工作目录或使用临时 runner。

## GitHub Actions 示例

`examples/ci/github-actions.yml` 给出示例：检出并安装插件，注入 CI 专用 store，先生成 workspace JSON 和 JUnit 报告，再按需生成 HTML 报告。`--format html` 会重新运行套件；希望只运行一次时请用 JSON/JUnit 再自行渲染。

## 仓库自身的 CI

`.github/workflows/ci.yml` 与用户项目 CI 独立：

- **Windows**：`npm ci` → `npm test` → `npm run test:fixture` → `npm run smoke` → `npm run build` → `git diff --exit-code -- client.js`。
- **Linux**：`npm ci` → `npm run test:fixture` → `node --test test/contract.test.mjs`。
- 两个 job 都有可选的 `real host contract` 步骤：仅当仓库变量 `DSH_TOOLS_ENTRY` 已设置时运行 `npm run test:host`；不设置时跳过，CI 不依赖宿主私有包。
- CI 不启动真实 DSH、不访问外网；真实宿主端到端见 [TESTING](TESTING.md) 的手动步骤。
