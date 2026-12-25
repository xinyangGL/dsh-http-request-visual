# API Console · dsh-http-request-visual

A visual HTTP API testing workbench for DeepSeek Harness. It keeps named requests, environments and variables, assertions, ordered flows, cases and suites, run history and replayable evidence in one local tool. People and agents share the same send pipeline.

> Not a Postman replacement: an API workbench for agent-driven development. One plugin, four agent tools, focused on sending a request and leaving reusable evidence.

![Live requests panel](docs/screenshot-live.png)

![Request workspace](docs/screenshot-requests.png)

## Install

Requires Node.js 22+ and DSH `>= 0.2.2-rc.5` (see `engines.dsh` in `package.json`). The only build dependency is esbuild; host modules use Node built-ins only.

Install directly from GitHub (the built `client.js` is committed, so no local build is needed):

```bash
dsh plugin --profile desktop add github:xinyangGL/dsh-http-request-visual
```

Alternatively, download `dsh-http-request-visual-0.15.0.tgz` from [Releases](https://github.com/xinyangGL/dsh-http-request-visual/releases/latest) and install the local archive:

```bash
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.15.0.tgz
```

For local development, build from source and install with `link:`:

```bash
git clone https://github.com/xinyangGL/dsh-http-request-visual.git
cd dsh-http-request-visual
npm install && npm run build
dsh plugin --profile desktop add link:/absolute/path/to/dsh-http-request-visual
```

Restart DSH after installing; the **API Console** entry appears in the sidebar. Rebuild with `npm run build` only after changing front-end source.

## Five minutes

1. Open **API Console**. On first open the current session workspace is registered and selected as a project.
2. Paste a URL (for example `https://httpbin.org/get`) and press `Ctrl/Cmd + Enter`. Status, timing, response headers, body and assertion results appear on the right and the call enters history.
3. Use **Save as request** on a history row, or **Save** on a draft, to name and reuse it.
4. Define `baseUrl`, `token` and other variables under **Environments**; refer to them with `{{baseUrl}}`. Secret variables stay masked.
5. Compose ordered **flows** from saved requests and extract variables between steps. Cases and suites reuse the same run engine and run records.
6. After editing front-end source or i18n, run `npm run build` and verify `git diff --exit-code -- client.js` is empty.

## Four agent tools

| Tool | Purpose |
| --- | --- |
| `http_visual_assets` | Manage saved requests, cases, suites and flows: `overview` returns the project brief and registers the current workspace when project is omitted; `list/get/save/update/delete` manage assets; `promote` saves history evidence as a request. |
| `http_visual_send` | Send a request and record history. Supports inline requests, `requestRef` (key or name) and `requestId` reuse, `historyId` replay, assertions, `dryRun`, `idempotencyKey`, `save`/`saveName` and `select/fields/maxBodyChars` projection limits. |
| `http_visual_run` | Run and inspect flows, cases and suites: `target=flow|suite|case` with `ref`; `action=list` lists recent runs; `action=report` returns a JSON report; `verbosity=summary|steps|full` controls size. Agent runs have a 180 s default deadline adjustable with `maxRunMs` (1000–600000). |
| `http_visual_history` | Read-only evidence: `get/list/session`. It sends no network requests, writes no store and emits no live events. |

Typical order: `http_visual_assets action=overview` → `action=list` to find existing requests → `http_visual_send` (optionally `save: true`) → `http_visual_run` for regressions → `http_visual_history` for evidence. Every action except `overview` must resolve to one explicit project; only `list` accepts `project=all`.

## Core features

- **Projects, environments and requests**: a project maps to a normalized session workspace; variables resolve as global < project < active environment < request < call; secret variables are masked in UI, tool output, history and exports.
- **Requests and responses**: save method, URL, query params, headers, body (json / text / xml / urlencoded / formdata / binary), auth, variables and assertions; inspect status, timing, size, redirects, headers and body.
- **Assertions**: status, JSON path (wildcards and recursive descent), response header, body and timing; failures keep expected/actual; unknown operators fail with a clear error.
- **Flows**: ordered reuse of saved requests; per-step variables, assertions, extractors (JSON / header / status / body regex), delay, timeout, TLS, redirects, bounded retries and stop-on-failure; one shared in-memory cookie jar per run; full persisted timelines and run history.
- **Cases, suites and data rows**: a case is one request with assertions/extractors/variables; data rows expand a case into stable steps with per-row variables; suites run all, failed only, by tag or a selected case.
- **Reports and baselines**: run reports include steps, assertions, extractors and baseline comparison; the last 10 runs feed flake markers.
- **Evidence and export**: every call is recorded with source, session, status and timing; replay or promote to a request; export session Markdown/HTML evidence reports and deterministic workspace JSON.
- **Contract docs**: each saved request can carry a Markdown `contract`; `GET /contract/export` or `dsh-http-visual-export-contract` renders stable Markdown for active/draft requests with masked secrets.
- **Live sidebar**: agent calls open the native right-sidebar live tab with metadata, history tab, detail drawer and export; one SSE connection with snapshot resync after gaps.
- **CLI**: `dsh-http-visual-run-suite` (JSON / JUnit / HTML and exit codes), `dsh-http-visual-export-workspace`, `dsh-http-visual-export-contract`.
- **No telemetry**: nothing is sent anywhere except the HTTP requests you explicitly make; data stays local.

## Security boundaries

- Routes live under `/api/dsh-http-visual` on the local DSH web server with same-origin and Host allowlist checks; writes require `x-dsh-http-visual: 1`. Default allowed hosts are `127.0.0.1`, `localhost` and `::1`; LAN access needs `DSH_HTTP_VISUAL_ALLOWED_HOSTS`.
- The default network policy allows loopback only. RFC1918, link-local, metadata, CGNAT and IPv6 ULA targets are blocked unless the host sets `DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1` and the request explicitly passes `allowPrivateNetwork: true`. Resolved addresses are pinned, every redirect hop is rechecked, and cross-origin redirects drop credentials.
- Secret variables never appear in state reads, structured tool output, history or exports. History snapshots are masked at write time; saved request templates keep raw values for replay while read APIs mask them; unresolved masked values are never sent silently.
- Imported Postman / cURL data is parsed, never executed; scripts produce warnings.

## Compatibility and verification

- Targets DSH `>= 0.2.2-rc.5` (`engines.dsh` in `package.json`). Tool entries may change during pre-1.0; this README and CHANGELOG are the source of truth.
- Tests use `node:test` and local fixtures without external network; CI runs tests, contract fixtures, smoke and bundle-drift checks on Windows and Linux.
- The current 0.15.0 passes the unit suite, contract fixture, smoke and build checks, and the real-host end-to-end script against DSH 0.4.0-alpha.1 (99/99 checks); see [Testing](docs/TESTING.md). Per-version history is kept only in `CHANGELOG.md`.

## Docs

- [Usage](docs/USAGE.md) · [Agent tool contract](docs/TOOLS.md) · [Contracts](docs/CONTRACT.md)
- [Product](docs/PRODUCT.md) · [Data model](docs/DATA-MODEL.md) · [Web routes](docs/ROUTES.md)
- [Testing](docs/TESTING.md) · [CI](docs/CI.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
- [Benchmark](docs/BENCHMARK.md) (not measured yet) · [Inspiration](docs/INSPIRATION.md) · [Docs index](docs/README.md)

## License

MIT. Engine semantics and packaging reference dsh-postman-desktop (MIT, by zhounian6688-like); see [NOTICE](NOTICE).
