# awesome-dsh-plugin 上架材料

本目录记录向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提交条目的准备工作。它是三个市场的共同上游：awesome-dsh-plugin.com 与 DSH 内置的 dshmarket 都读取该仓库的 `data/plugins/*.yml`；dsh.deepseek404.com 按 GitHub `topic:dsh-plugin` 自动抓取，无需单独提交。

## 当前状态

- 待提交条目：`docs/awesome-plugin-entry.yml`
- 目标文件：`data/plugins/xinyangGL__dsh-http-request-visual.yml`（文件名必须是 url 的 slug）
- 提交方式：fork 仓库，只新增上面这一个文件，发 PR
- **仓库年龄门槛**：仓库创建于 `2026-12-02T01:41:13Z`，CI 要求满 1 天，因此 PR 的创建时间必须晚于 `2026-12-03T01:41:13Z`（北京时间 2026-12-03 09:41）

## 提交前核对

1. `git ls-remote https://github.com/xinyangGL/dsh-http-request-visual.git` 能看到 `refs/tags/v0.14.32`。
2. Release `v0.14.32` 的资产 `dsh-http-request-visual-0.14.32.tgz` 可下载，大小 1,724,042 B，sha256 `2aec962d2835d7013b15830590490c4747d502b7bf1da5b23253876a5a135834`。
3. `icon.png` 在 `main` 分支可访问，512×512 PNG。
4. `package.json` 同时声明 `dsh.bundle` 与 `dsh.client`。
5. 仓库 topic 含 `dsh-plugin`；CI 在最近一次 main 提交上为绿色。
6. 条目里只出现 `url`、`name`、`category`、`tarball`、`description`、`icon` 六个键，没有 `npm` 等自定义字段。

## 提交步骤

1. Fork `awesome-dsh-plugin/awesome-dsh-plugin`，从最新 `main` 建分支，例如 `add/xinyangGL-dsh-http-request-visual`。
2. 把 `docs/awesome-plugin-entry.yml` 原样复制为 `data/plugins/xinyangGL__dsh-http-request-visual.yml`。
3. 只提交这一个文件；**不要**手工修改生成出来的 README（`README.md`、`README.*.md`）或其他条目。
4. （可选）在上游仓库本地预检：`npm ci && node scripts/generate-readme.mjs`，它会跑与 CI 相同的条目校验。
5. 发 PR，标题用 `Add xinyangGL/dsh-http-request-visual`。

## PR 正文（可直接粘贴）

```markdown
Adds a catalog entry for https://github.com/xinyangGL/dsh-http-request-visual.

- Visual HTTP API workbench for DSH: named requests, environments with `{{var}}` substitution, assertions on status / JSON path / header / body / time, multi-step flows with variable extraction, shared cookies, retries and stop-on-failure, cases and suites (all, failed-only, tag or single case), baseline reports with flake marking, a headless runner emitting JSON / JUnit / self-contained HTML, cURL and Postman v2.1 import, and a right-sidebar live evidence feed for agent calls.
- Eight agent tools (`http_visual_send`, `save`, `list`, `flow`, `context`, `history`, `assets`, `test`) share the panel send path, so a request debugged in the UI can be replayed by the agent and the other way round.
- `package.json` declares `dsh.bundle.patch` and `dsh.client`; MIT; `dsh-plugin` topic; zero runtime dependencies; 215 tests plus 30-value host fixture; CI green on `main`.
- Prebuilt tarball pinned to `v0.14.32` (1,724,042 B, reproducible from the tagged commit), raster icon at `icon.png`, usage guide at `docs/USAGE.md`.
- Category `tools` (agent tools plus a full panel). Happy to move it if another category fits better.

Different from the existing API clients in the list: this one is built around regression work (flows, cases/suites, baseline reports, headless CI runner) rather than only request building and replay.
```

## 合并之后

- awesome-dsh-plugin.com 与 README 由 `sync-readme.yml` / `build-site.yml` 自动重建；
- DSH 内置 dshmarket 下次抓取 `awesome-dsh-plugin.com/plugins.json` 后出现条目，安装时使用 `tarball` 指向的 Release 资产；
- dsh.deepseek404.com 按 `topic:dsh-plugin` 自动收录，无需操作。

## 后续发版

条目里的 `tarball` 固定到具体 tag，永远不会因为新版本而失效；发新版后按需发一个 "Update xinyangGL/dsh-http-request-visual: v0.14.33" 的 PR，只改 `tarball` 一行即可。

如果以后想让条目完全不用再改，可以在每次 Release 时额外上传一个不带版本号的资产 `dsh-http-request-visual.tgz`，并把条目改成 `https://github.com/xinyangGL/dsh-http-request-visual/releases/latest/download/dsh-http-request-visual.tgz`。注意该 URL 会按字面取文件名，未来 Release 漏传不带版本号的资产就会 404，所以在加上传步骤之前不要先切过去。
