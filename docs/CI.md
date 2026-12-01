# 在 CI 里跑接口台

接口台的套件与工作区导出都有 headless CLI，不需要启动 DSH：

- `dsh-http-visual-run-suite`：运行一个套件，输出 JSON / JUnit / HTML，退出码可直接判定构建。
- `dsh-http-visual-export-workspace`：导出确定性的项目包，适合提交到仓库做 review/diff。

两个命令都读取同一份本机 store（`DSH_HTTP_VISUAL_DIR`），不访问面板、不发 live 事件。

## 运行套件

```bash
# 用 CI 注入的 store（不要提交到仓库）
export DSH_HTTP_VISUAL_DIR="$PWD/.ci/http-visual"
dsh-http-visual-run-suite \
  --project api-bench \
  --suite smoke \
  --format junit --out evidence/junit.xml
```

退出码：`0` 全部通过，`1` 有失败/取消/中断，`2` 用法或运行时错误（`--help` 为 0）。失败时 JUnit 仍会写出，便于在 CI 里看到具体断言与响应。

可选参数：

| 参数 | 说明 |
| --- | --- |
| `--select all\|failed\|tag\|case` | 只跑失败步骤、某个 tag 或某个用例；`failed` 需要套件先有一次运行记录 |
| `--tag <tag>` | `--select tag` 时的 tag |
| `--case <ref>` | `--select case` 时的用例 id/key/name |
| `--environment <ref>` | 覆盖环境（默认项目当前环境） |
| `--format json\|junit\|html` | 报告格式，默认 json |
| `--out <path>` | 写文件（目录需已存在） |
| `--verbose` | 把解析出的 URL 与 run id 打到 stderr |

### 凭据从哪来

store 里的环境变量是明文/secret 值，**不要提交 store.json**。CI 的做法是：

1. 把一份专用 store 作为 CI secret（base64 或挂载文件）注入到 `DSH_HTTP_VISUAL_DIR`；
2. 这个 store 只放 CI 可用的测试账号与目标地址；
3. 运行结束后删除工作目录，或使用一次性 runner。

工作区导出（`/workspace/export` 与 `dsh-http-visual-export-workspace`）会把 secret 值置空、敏感头/query/auth 替换为 `***`，并打码 JSON 正文里的敏感键、脱敏 urlencoded/formdata 行、省略 binary 正文；它适合做配置 review 与 diff，**不是可运行的 CI store**。

## 导出工作区包

```bash
dsh-http-visual-export-workspace --project api-bench --out workspace.json --verbose
```

- 包内只有项目、集合、环境、请求、流程、用例、套件；
- 按 id 排序、不带时间戳与运行状态，同一 store 重复导出字节一致；
- 敏感头/query/auth 打码但保留 `{{var}}`，secret 变量 `value` 置空；
- 正文 JSON 的 `password`/`token`/`secret` 等键打码，urlencoded/formdata 敏感行打码，`binaryBase64` 置空并标 `binaryOmitted`；
- 不导出本机 `project.path`，步骤统一用 `enabled` 布尔值；
- 顶层 `digest` 是规范化 JSON 的 sha256，可用于比较两次导出。
- `--out -` 把包写到 stdout，便于管道处理。
- `--help` 打印用法并 exit 0；没有 `--project` 且 store 中无法唯一确定项目时 exit 2（stderr 为 `project_required` JSON），不会静默导出错误项目。

在仓库里可以只提交导出的包，用 `git diff` 看接口契约变化；需要真正运行时，再把包导入到本机 store（目前导入走面板/API，CLI 不写 store）。

## GitHub Actions 示例

完整 workflow 见 [`examples/ci/github-actions.yml`](../examples/ci/github-actions.yml)。要点：

- `actions/checkout` 后安装插件包（或直接用仓库 `npm ci`）；
- 用 secret 写入 `DSH_HTTP_VISUAL_DIR`；
- 先 `dsh-http-visual-export-workspace` 生成 `workspace.json` 并上传 artifact；
- 再 `dsh-http-visual-run-suite --format junit --out evidence/junit.xml`；
- 用 `dsh-http-visual-run-suite --format html --out evidence/report.html` 生成可下载的人工报告（可选，需再跑一遍或复用 JSON 转换）。

> 注意：`--format html` 会重新运行套件；想只跑一次，用 `--format json --out evidence/report.json`，再在 CI 里用 `bin/run-suite.mjs` 的报告结构自行渲染，或接受两次运行。

## 仓库自身的 CI

仓库自带 `.github/workflows/ci.yml`，与上面的"运行你的套件"示例分开：

- `windows-latest`：`npm ci` → `npm test`（13 个文件 215 用例）→ `npm run test:fixture`（无需 DSH 的 8/19/30 夹具复验）→ `npm run smoke` → `npm run build`，最后 `git diff --exit-code -- client.js`，确保提交的 bundle 与源码一致。
- `ubuntu-latest`：`npm ci` → `npm run test:fixture` → `node --test test/contract.test.mjs`，覆盖夹具与工具输出契约。
- 两个 job 都有一项可选的 `real host contract` 步骤，只有在仓库变量 `DSH_TOOLS_ENTRY` 指向本机 `@deepseek-ai/dsh-tools/lib/index.js` 时执行 `npm run test:host`；未配置时跳过，CI 不依赖宿主私有包。

本地等价命令：

```bash
npm ci
npm test
npm run test:fixture
npm run smoke
npm run build
git diff --exit-code -- client.js
npm run test:host
```

## 本机手工验证

```bash
node bin/run-suite.mjs --suite smoke --format junit --out /tmp/junit.xml
node bin/export-workspace.mjs --project api-bench --out /tmp/workspace.json
node --test test/cli.test.mjs test/routes.test.mjs
```

E2E 证据与截图见 `docs/e2e/` 与 `docs/TESTING.md`。
