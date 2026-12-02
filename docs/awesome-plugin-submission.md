# dshmarket 上架材料

本目录记录向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提交条目的准备工作。目标只有一个：让插件进入 **DSH 内置的 dshmarket**。dshmarket 的插件列表来自该仓库的 `data/plugins/*.yml`，所以提交一次 PR 即可；awesome-dsh-plugin.com 会随同一次同步出现，dsh.deepseek404.com 按 GitHub `topic:dsh-plugin` 自动抓取，不需要单独提交。

## 当前状态

- 待提交条目：`docs/awesome-plugin-entry.yml`
- 目标文件：`data/plugins/xinyangGL__dsh-http-request-visual.yml`（文件名必须是 url 的 slug）
- 提交方式：fork 仓库，只新增上面这一个文件，发 PR
- **仓库年龄门槛**：仓库创建于 `2026-12-02T01:41:13Z`，CI 要求满 1 天，因此 PR 的创建时间必须晚于 `2026-12-03T01:41:13Z`（北京时间 2026-12-03 09:41）
- **PR 先不提**：按用户安排在 2026-12-03 之后提交；今天只做查漏补缺和材料校验

## 提交前核对

1. `git ls-remote https://github.com/xinyangGL/dsh-http-request-visual.git` 能看到 `refs/tags/v0.14.32`。
2. Release `v0.14.32` 的资产 `dsh-http-request-visual-0.14.32.tgz` 可下载，大小 1,724,042 B，sha256 `2aec962d2835d7013b15830590490c4747d502b7bf1da5b23253876a5a135834`。
3. `icon.png` 在 `main` 分支可访问，512×512 PNG。
4. `package.json` 同时声明 `dsh.bundle` 与 `dsh.client`，`engines.dsh` 为 `>=0.2.2-rc.5`。
5. 仓库 topic 含 `dsh-plugin`；CI 在最近一次 `main` 提交上为绿色。
6. 条目里只出现 `url`、`name`、`category`、`tarball`、`description`、`icon` 六个键，没有 `npm` 等自定义字段。
7. `screenshots.json` 已在仓库根目录，四张截图均可通过 raw 地址访问（dshmarket 详情页会读取）。
8. README 已写明 DSH 兼容范围（`>= 0.2.2-rc.5`，桌面版 `0.2.2-rc.5` 实测）与两种无需 clone 的安装方式。
9. `description.en` 为单行、以句号结尾、无营销词；`description.zh` 是同一事实的中文表述。

## 提交步骤

1. Fork `awesome-dsh-plugin/awesome-dsh-plugin`，从最新 `main` 建分支，例如 `add/xinyangGL-dsh-http-request-visual`。
2. 把 `docs/awesome-plugin-entry.yml` 原样复制为 `data/plugins/xinyangGL__dsh-http-request-visual.yml`。
3. 只提交这一个文件；**不要**手工修改生成出来的 README（`README.md`、`README.*.md`）或其他条目。
4. （可选）在上游仓库本地预检：`npm ci && node scripts/generate-readme.mjs`，它会跑与 CI 相同的条目校验。
5. 发 PR，标题用 `Add xinyangGL/dsh-http-request-visual`，正文用下一节。

## PR 正文（可直接粘贴）

```markdown
Hi maintainers,

This PR adds a catalog entry for https://github.com/xinyangGL/dsh-http-request-visual. I'd like to list it in the DSH market so people can install it directly; thank you for maintaining this registry.

What it is: a visual HTTP API workbench for DSH. Requests are named and grouped by workspace; environments provide layered `{{var}}` substitution; assertions cover status, JSON path, header, body and time; saved requests chain into ordered flows with variable extraction, a shared cookie jar, retries and stop-on-failure; cases and suites support all, failed-only, tag or single-case runs; baseline reports mark new failures, fixed tests, still-failing tests and flaky runs; a headless runner emits JSON, JUnit or self-contained HTML; and cURL plus Postman v2.1 import cover existing collections.

The eight agent tools (`http_visual_send`, `save`, `list`, `flow`, `context`, `history`, `assets`, `test`) share the panel's send path, so a request debugged in the UI can be replayed by an agent, and the other way round. The right-sidebar "Live requests" tab shows the same calls as masked evidence.

Compatibility: requires DSH >= 0.2.2-rc.5 and is verified on the desktop 0.2.2-rc.5 (215 tests, a 30-value host fixture, and 64 end-to-end checks). The package declares `dsh.bundle.patch` and `dsh.client`, has zero runtime dependencies, and is MIT licensed with the `dsh-plugin` topic.

The prebuilt tarball is pinned to `v0.14.32` (1,724,042 B), the icon is `icon.png`, and a usage guide lives at `docs/USAGE.md`.

Category `tools` fits because it ships both panel workflows and agent tools; happy to move it if another category is a better match.

Compared with the API clients already listed, this one focuses on regression work — flows, cases and suites, baseline reports and a headless CI runner — rather than only building and replaying requests.

Thanks for taking a look; I'm glad to adjust anything.
```

## 合并之后

- awesome-dsh-plugin.com 与 README 由 `sync-readme.yml` / `build-site.yml` 自动重建；
- DSH 内置 dshmarket 下次抓取 `awesome-dsh-plugin.com/plugins.json` 后出现条目，安装时使用 `tarball` 指向的 Release 资产；
- dsh.deepseek404.com 按 `topic:dsh-plugin` 自动收录，无需操作。

## 后续发版

条目里的 `tarball` 固定到具体 tag，永远不会因为新版本而失效；发新版后按需发一个 "Update xinyangGL/dsh-http-request-visual: v0.14.33" 的 PR，只改 `tarball` 一行即可。

如果以后想让条目完全不用再改，可以在每次 Release 时额外上传一个不带版本号的资产 `dsh-http-request-visual.tgz`，并把条目改成 `https://github.com/xinyangGL/dsh-http-request-visual/releases/latest/download/dsh-http-request-visual.tgz`。注意该 URL 会按字面取文件名，未来 Release 漏传不带版本号的资产就会 404，所以在加上传步骤之前不要先切过去。
