# API Bench (dsh-http-request-visual)

Visual HTTP request testing for DeepSeek Harness. Requests get names, spaces follow your DSH workspace, environments hold layered variables, and responses, headers and assertions render side by side. Chain saved requests into ordered flows, extract variables between steps, and replay the whole run as a timeline. Each run keeps a step-by-step timeline, and recent runs can be reopened without resending. Agents use the same engine through eight structured tools.

## Screenshots

![Live requests: masked evidence and body sample](docs/marketplace-live-0140.png)

![Request workbench](docs/marketplace-requests.png)

See [docs/MARKETPLACE.md](docs/MARKETPLACE.md) for the full listing copy and security boundaries.

## Install

```bash
# from this checkout
dsh plugin --profile desktop add link:C:/workspace/dsh-http-request-visual

# or from a packed tarball (use an absolute path; the command runs in the profile directory)
npm pack
dsh plugin --profile desktop add /absolute/path/to/dsh-http-request-visual-0.14.11.tgz
```

Restart the web UI, then open **API Bench** in the sidebar. Requires DSH >= 0.2.2-rc.5; verified against the installed desktop 0.2.2-rc.5. Since 0.6.0, agent tool calls also expand the native DSH right sidebar and open its **Live requests** tab; since 0.6.1 the panel follows the DSH light/dark theme, and Clear lives in the panel header. Since 0.7.0 the React Flow business-graph canvas is gone; flow editing, run timelines and run history remain. Since 0.8.0 a resident **Live requests** action sits in the session header, the panel switches between this session and all sessions, and agent flow steps can pass an inline request; flow runs also stream into the panel. Since 0.8.1 the first `http_visual_context` call registers a new workspace automatically, and the plugin page prefers the project of the latest agent activity. Since 0.8.2 `send` returns `ok=false` with `assertion_failed` when assertions fail, environment secrets are masked on read, flow extraction can use a sensitive response header, cross-origin redirects drop credentials, and the live panel auto-opens only once per session. Since 0.9.0 the live panel shows its connection state and a current-call elapsed bar, clearing the feed is undoable for eight seconds, flow runs share an in-memory cookie jar, flow steps accept timeout/TLS/redirect/retry options, JSON paths support wildcards and recursive descent, `send` returns one compact result, and `flow` defaults to `verbosity=summary` without bodies. Since 0.10.0 every send carries a `callId` and `historyId`, live events are published only after the history entry is written (`persisted`), and the panel shows assertion counts, absolute time and an explicit "not recorded" state; expected 4xx responses render as amber instead of red. `send` accepts object bodies, writes require the plugin header and a local Host, and the store uses a cross-process lock. Since 0.11.0 the panel has a **History** tab with `callId` / `requestId` / session filters, a detail drawer for request, response and assertion evidence, and one-click JSON export; the page and the sidebar share one SSE connection with exponential backoff, and store writes are asynchronous with an 8MB soft cap (oldest history and runs trimmed, 50/20 minimum) and a 16MB hard limit. Since 0.12.0 the plugin resolves the current conversation workspace from DSH and creates/selects its project on first open; History adds server-side keyword search and **Replay this call** (saved request when available, redacted snapshot otherwise). Unknown assertion operators, invalid body types and a missing `caseId` for `select=case` return `invalid_arguments`, `send` also returns top-level `verdict` / `httpOk` / `expectedHttpFailure` / `details`, and `list` returns `total` / `truncated`. Store read failures return 503 without touching the original file; the lock carries a token and heartbeat, and the 16MB cap may trim below the evidence floor instead of rejecting forever. Since 0.12.1 status and time assertions validate their own operators (`status`: `eq|neq|in`; `time`: `neq|gt|gte|lt|lte` after 0.12.2 removed the silent `eq`→`lte` fallback), and a non-2xx response is only treated as an expected failure when a passing status assertion exists. Replaying a snapshot that still contains masked `***` values returns 409 `replay_needs_saved_request` instead of sending placeholder credentials. `send` caps the `summary` body at 2000 characters while `result.response` keeps 20000; store quota uses the exact pretty JSON bytes written, and `/projects` returns 405 for unsupported methods. Since 0.12.2 a failed call puts its code, HTTP status and a 2000-character response preview directly into `summary`, and the tool result carries a top-level `failure` object. History records the environment, non-secret variables, secret keys and a `masked` flag; replay uses that provenance and returns 409 `replay_environment_missing` or `replay_environment_changed` when it can no longer be faithful. Saving a snapshot as a request links the history row to it, so the next replay uses the saved request. Body wrappers accept `form`/`urlencoded`/`formdata`/`binaryBase64` (invalid base64 is rejected), and `http_visual_test` can now replay/promote and save/update/delete cases and suites. SSE frames carry `id`; the host uses `Last-Event-ID` to detect gaps and sends a `resync` event with refreshed snapshots (individual events are not replayed). Since 0.12.3 promoting a snapshot whose raw template still contains masked values returns 409 `promote_masked_snapshot` instead of saving a request that would replay `***`; a changed environment can be replayed with explicit `confirm`; `http_visual_test` adds `history`/`cases`/`suites` reads, deletes require `confirm: true`, and `save_case` requires a real `requestId`. Unknown-type objects are ordinary JSON, and a raw urlencoded string is parsed into form rows. Since 0.12.4 history snapshots are masked at write time (literal Authorization, sensitive query and auth values become `***` while `{{var}}` placeholders survive); saved request templates keep their raw values so replay still works, and every read endpoint masks them. Cross-project `requestId` in `save_case` returns 400 `request_project_mismatch`, and disabled steps no longer count as executed steps. Since 0.13.0 agents get read-only `http_visual_history` (get/list/session without sending, writing or publishing live events) and `http_visual_assets` (list/get/save/update/delete/promote for requests, cases and suites); `send` accepts `select`, `fields`, `maxBodyChars`, `dryRun`, `idempotencyKey` and `next`; `http_visual_test` is narrowed to run/list/report with the old actions kept as deprecated aliases; history records tool, runId, parent history, idempotency key, request fingerprint and response `bodySha256`/`bodyBytes`/`bodyTruncated`/`contentType`/timings; store schema v6 adds project settings and case/suite provenance. Since 0.14.0 a session can be exported as a Markdown or self-contained HTML evidence report (`GET /evidence/report`) with failure details and run baseline comparison, and a project can be exported as a deterministic, git-friendly workspace JSON (`GET /workspace/export`) that keeps secrets out and repeats byte-for-byte; `send` replays evidence with `historyId` under the same output budget and reports missing projections via `fieldsMissing`; `http_visual_test` exposes only run/list/report; suite steps must target exactly one request or case; deleting a referenced request returns 409 `request_in_use`. Since 0.14.1, exports redact sensitive body keys and form rows, omit binary payloads, reports redact response bodies and assertion values, retention applies immediately, and suites validate request/case project ownership; since 0.14.2, redaction also covers camelCase private keys, Bearer values inside JSON strings, XML password tags and bare tokens while preserving `{{var}}`, `assets` enforces project scope, deleting a case disables every affected suite step, `v2:` idempotency fingerprints remain compatible, and a project `maxHistory` above 200 is no longer truncated. Since 0.14.3 redaction also covers arrays and nested values, XML password tags with attributes or CDATA, and short tokens; reports and workspace exports redact assertion expected/actual for project `sensitiveHeaders`; `assets` and `history get` without an explicit project return 400 `project_required` instead of crossing projects, and a `v2:` fingerprint is rejected with 409 once the environment revision changes. Since 0.14.4 URL path credentials (Slack webhooks, bot tokens), XML attribute values and self-closing password tags are masked in `/state`, reports and exports, and historical assertion expected/actual values follow the project sensitive names; `send historyId` and `history get` are project-scoped (cross-project 404 `history_project_mismatch`), and legacy `http_visual_test` actions no longer execute (400 `deprecated_action`). Since 0.14.5 URL redaction only masks genuine credential segments: ordinary paths like `/services/healthcheck` and `/v1/projects/<id>` stay readable, while userinfo and sensitive fragments are masked; path-masked history is marked `masked` and refuses replay, and flow/test runs and reports must resolve to one project. Since 0.14.6 request revisions survive reloads, URL templates stay readable, a cross-project `send requestId` returns 404 `request_project_mismatch`, an unresolvable masked URL returns 409 `masked_url_unresolved`, and final request/failure/redirect/dryRun URLs are redacted while ordinary words like `task-management` and `sk-learn` stay readable. Since 0.14.7 `send requestId` and `dryRun` must resolve to one project; final, failure, redirect, unfollowed `Location` and `dryRun` URLs plus response headers are redacted, and history projects redacted params/variables and redirects. Request, case and suite revisions persist across reloads, deleting a case bumps the suite revision and disables its steps, and unresolvable masked params return 409 `masked_value_unresolved`. Since 0.14.8 request body previews (`dryRun`, success and network failure) redact resolved secret variables; idempotent reuse returns the projected request with a redacted `failure.url`, and the stored history URL uses the redacted `historyRequest.url`. Request/run/case/suite/flow assertion expected/actual, suffix-based sensitive query names (`accessToken`, `clientSecret`, `X-Amz-Signature`) and `bot<id>:{{token}}` placeholders follow the same masking rules, and object-shaped `assets` request inputs are normalized instead of dropped. Since 0.14.9 send results, failure assertions and asset/run/flow projections redact expected/actual values, `error.details.failedAssertions` and the internal `historyRequest` no longer leak, urlencoded previews cover percent-encoded variants, pagination cursors such as `pageToken` and `syncToken` stay readable, and masked assertions restore exactly or return 409 `masked_value_unresolved`. Since 0.14.10 duplicate assertion targets restore by position and op, encoded short secrets are masked, and `paginationToken` stays readable. Since 0.14.11 deleting one of two duplicate masked assertions returns 409 `masked_value_unresolved` instead of restoring the removed value, and the packaged `/events` fix matches git HEAD.

## First request

1. The plugin opens on the project for the current conversation workspace and creates it on first use; switch projects or add a path from the dropdown.
2. **New request** → paste a URL → **Send**.
3. Status, timing, size, headers, body and assertions appear below.
4. **Save** stores it in the project.

## First flow

1. Switch the sidebar to **Flows** → **New flow**, name it and save.
2. **Add step**, pick a saved request; override step variables, append assertions, set delay and enabled state.
3. Add **Extract** to a step: read a value from a JSON path, response header, status code or body regex into this run's variables.
4. Later steps reference it as `{{token}}`; press **Run**.
5. The timeline shows each step in order with input, output, assertions and extracted values. Failures turn red, and **stop on failure** marks the remaining steps as not run instead of dropping them.

## First case and suite

1. Switch the sidebar to **Cases** → **New case**: pick a saved request, add assertions, extraction and key/tags/notes, then save and run it. A passing run writes `lastVerifiedAt`.
2. Switch to **Suites** → **New suite**, add case steps (or request steps), set stop-on-failure and the environment.
3. **Run suite** shows per-step pass/fail; **Failed only** reruns just the cases that failed last time, and **By tag** runs cases carrying a chosen tag.
4. The request editor exposes key/tags/status/notes under **About**; the project memory bar shows request, case and suite counts, recent failures and stale assets.

Cases and suites reuse the same run engine and run records as flows; agents can run, list or export a JSON report with `http_visual_test`.

## Data rows, reports and CLI

1. A case can carry **data rows** (for example alice / bob), each with its own variables. A run expands one stable step per row, and the run/report keeps the row name; suites referencing the case expand the same way.
2. **Reports** lists recent runs with a baseline, a comparison (new failures / fixed / still failing / duration change) and per-step flake badges.
3. Run the same suite headlessly: `dsh-http-visual-run-suite --suite <id|key|name> --format junit --out report.xml`, or `--format html --out report.html` for a self-contained report (inline CSS, no scripts or external assets) that CI can archive directly; exit code 0 passed, 1 failed/cancelled/interrupted, 2 usage or runtime error.

## Flow timeline, run history and suggestions

1. After a flow run, the right-hand timeline lists each step in order with request, response, assertions and extracted variables. Failures turn red; **stop on failure** marks the remaining steps as not run.
2. **Run history** lists the latest 20 runs of the current flow. Selecting one loads that complete snapshot without resending anything.
3. Expand a timeline step to see request/response headers and bodies, assertion actuals and extracted values.
4. **Suggestions** in the top bar proposes missing stable keys and tags for requests/cases/suites; each proposal is applied only after confirmation.
5. At ≤980px the sidebar narrows; the run panel keeps the same timeline.

## Live requests in the DSH right sidebar

1. The API Console page does not need to be open: when an agent calls `http_visual_send`, `http_visual_flow` or `http_visual_test`, the native DSH right sidebar expands and activates the **Live requests** tab.
2. Direct calls show method, name, path, status, duration and relative time; flow/suite runs show their name, step count and each step's method, name, status and duration.
3. The live feed shows metadata only. History evidence stores a body sample (project `captureBodyBytes`, 4096 bytes by default) plus masked headers and query values; token/key/password-like values are redacted before they are written or shown.
4. The panel defaults to the current DSH session and can switch to **All sessions** to include other sessions and subagents; **Clear** follows that scope and asks the host to delete only those in-memory events via `DELETE /live`. Events live in memory (latest 120) and disappear when the host restarts.
5. Since 0.9.0 the live pill distinguishes connecting, live, reconnecting, polling and offline; a current-call bar shows the running method, name and elapsed seconds, and Clear can be undone for eight seconds.
6. Since 0.10.0 each direct-request node carries a short `callId` and `historyId` so the same call can be found in history; flow-run nodes are marked "not recorded" when the write fails. Assertions show passed/total, failures render up to two lines with a copy action. Expected 4xx responses (for example a 404 assertion) render as amber "expected 4xx · assertions passed".
7. Since 0.11.0 the header switches between **Live** and **History**. History filters by `callId`, `requestId` and session; a row opens a detail drawer with request/response headers and bodies, assertion expected/actual and errors. Copy the evidence or export the current scope as JSON; live nodes open the same drawer for metadata. Since 0.12.0 keyword search runs on the host across URL, method, name, `callId` and `requestId`, and the detail drawer adds **Replay this call**: it reuses the saved request when it still exists and otherwise replays the redacted history snapshot, then reports the new HTTP status. Since 0.12.2 the drawer shows the recorded environment, variables and masked marker; **Save as request** links the history row to the new request so a later replay uses it, and a deleted or changed environment returns a 409 explaining why replay is no longer faithful. Failed nodes and tool summaries show the status code, error and response preview directly.

## Spaces and flows

1. Switch the sidebar to **Flows**, pick one, or press **New flow**. Steps reuse saved requests in order.
2. Per step you can override variables, append assertions, set delay and enabled state; extraction writes into the run's variables for later `{{var}}` references.
3. **Run** appends steps live; completed runs can be reopened from **Run history** without resending.
4. Deleting a space asks for confirmation, then cascades its requests, flows, runs and request history.

Flows are not a low-code workflow platform: no conditions, branches or parallel/loop control, and no way to change execution order from the UI. Step-level `retries` is a fixed retry count, not branching. Imported spaces stay **unbound** instead of being silently attached to a directory.

## Features

- Spaces keyed by workspace path, with manual rename; imported spaces keep their assets but stay unbound.
- Named requests with a stable per-project `key` and optional collections.
- Environments (global / project / active) plus request-level and call-level variables, `{{name}}` substitution, fail-fast on missing keys.
- Bodies: JSON, text, XML, urlencoded, formdata, binary.
- Auth: Bearer, Basic, API key in header or query.
- Assertions: status / JSON path / body / header / time.
- History per project (200 entries / 4KB response samples by default, configurable through project `settings.retention` and `settings.captureBodyBytes`; applied on write and immediately after PATCH) with `callId` / `requestId` / session filters, server-side keyword search, one-click replay and a JSON evidence export (`GET /evidence`).
- cURL import/export, Postman Collection v2 import.
- Ordered flows over saved requests: step-level variables, extra assertions, delay, timeout, TLS/redirect options, fixed retries, stop-on-failure, a per-run cookie jar, cross-step variable extraction and persisted run timelines (request, response, assertions, extracted values, errors).
- Cases and suites: a case is one request plus assertions, extraction and variables; a suite is ordered case or request steps with run-all, failed-only, tag selection and stop-on-failure. All three targets share one run engine.
- Case data rows: up to 50 rows of up to 30 variables each expand into stable steps (`rowId` / `rowName` in runs and reports).
- Reports and baselines: baseline comparison (new failures / fixed / still failing / duration change) and flake badges over the last 10 runs.
- Headless CLI: `dsh-http-visual-run-suite` reads the same store, supports `all|failed|tag|case`, JSON/JUnit/HTML and exit codes for CI; the HTML report is one self-contained file. `dsh-http-visual-export-workspace` writes a stable project snapshot for review or diffs.
- Session evidence reports and workspace export: `GET /evidence/report` exports the current session as Markdown or a self-contained HTML report (`format=md|html`) with failure details, assertions, runs and baseline comparison; a project exports as deterministic workspace JSON (sorted ids, no timestamps, masked sensitive values, empty secret values, sha256 digest). Since 0.14.1 export also redacts sensitive keys inside JSON bodies, sanitizes urlencoded/formdata rows and omits binary payloads; reports redact response bodies and assertion values, and project retention runs on write and after PATCH.
- Memory on requests, cases and suites: `key`, `tags`, `status`, `notes` and `lastVerifiedAt` (written only by passing runs); the project memory summary lists recent changes, failures and stale assets.
- Memory suggestions: missing stable keys and tags are proposed from method, path and name, then applied one at a time after confirmation; nothing is written automatically.
- Flow run timeline: every run persists each step's request, response, assertions, extracted values and error; live runs append steps, and **Run history** reopens any of the latest 20 snapshots without resending.
- **Live requests in the native right sidebar**: agent tool calls expand a companion panel with request and run-step metadata, connection state, a current-call elapsed bar, a call id and history id on direct requests, an explicit not-recorded state, assertion counts, amber expected-4xx results, per-session or all-session scope, undoable clear, redaction before publishing, and no persistence. Since 0.11.0 the same panel has a History tab, a detail drawer and JSON evidence export, and the page shares one SSE connection. Since 0.12.0 history search runs on the host and a detail row can be replayed from its saved request or redacted snapshot. Since 0.12.1 a masked snapshot is refused with a clear 409 instead of silently replaying `***`, the panel labels it "snapshot replay", and status/time assertions honor their own operators. Since 0.12.2 history details show environment, variables and masking, **Save as request** links the row to the new request, and failed calls show status, error and a response preview in both the summary and the panel; SSE uses `Last-Event-ID` to detect gaps and sends `resync` with refreshed snapshots (individual events are not replayed). Since 0.13.0 the drawer can copy a bug report, and a history row linked to a saved request can create a case directly. Since 0.14.1 suite steps are checked against project ownership and deleting a project cascades its cases and suites.
- Secrets are masked in every read path; store file is 0600. Workspace exports redact sensitive body keys, sanitize urlencoded/formdata rows and omit binary payloads; session reports redact response bodies and assertion values. URL path credentials, XML attribute/self-closing password tags and historical assertion expected/actual values are also masked. Since 0.14.5 ordinary resource paths stay readable while userinfo and sensitive fragments are masked; path-masked history refuses replay. Since 0.14.6 request revisions persist across reloads, URL templates stay readable, `send requestId` is project-scoped, masked URLs must be resolvable, and final request, failure, redirect and `dryRun` URLs are redacted. Since 0.14.7 masked params must resolve exactly or return 409 `masked_value_unresolved`; response headers, unfollowed `Location` headers, historical params/variables and redirects are also masked. Since 0.14.8 body previews and stored history URLs no longer keep resolved secrets, and assertion values plus suffix-based sensitive query names are masked consistently. Since 0.14.9 failed assertion details and every asset/run/flow projection are masked, pagination cursor names stay readable, and masked assertions round-trip exactly or return 409 `masked_value_unresolved`. Since 0.14.10 duplicate assertion targets restore by position and op, encoded short secrets are masked, and `paginationToken` stays readable. Since 0.14.11 deleting one of two duplicate masked assertions returns 409 `masked_value_unresolved` instead of restoring the removed value, and the packaged `/events` fix matches git HEAD. The local `project.path` is not exported.

## Agent tools

| Tool | Purpose |
| --- | --- |
| `http_visual_send` | Send by `requestId`, inline URL or `historyId` replay, record history, return one compact `result` (body capped at 20000 characters, `summary` at 2000) plus `callId`, `historyId`, `verdict`, `httpOk`, `expectedHttpFailure` and `details`; `select`/`fields`/`maxBodyChars` budget the result, `dryRun` previews and `idempotencyKey` reuses evidence |
| `http_visual_save` | Save a request with key / tags / status / notes and create / update / upsert; duplicate name or key returns 409 |
| `http_visual_list` | List requests, filter by tag / status / stale; brief fields plus `total` / `truncated` |
| `http_visual_flow` | List, save or run a flow; `verbosity` defaults to summary without bodies; returns per-step results, extracted variables and failure reasons |
| `http_visual_context` | Project memory summary: counts, tags, recent changes/failures, stale assets and suggestions (≤2KB) |
| `http_visual_test` | Run, list or report cases and suites; summary returns counts plus the first failure, report is JSON; create/update/delete assets with `http_visual_assets` (legacy actions return 400 `deprecated_action` since 0.14.4) |
| `http_visual_history` | Read-only evidence: get one entry (response fingerprint, byte count, tool and parent), list by project/session/verdict/query, or list one session; never sends, writes or publishes live events; without a project it never silently spans projects (`project=all` is explicit); cross-project `get` returns 404 `history_project_mismatch` |
| `http_visual_assets` | List/get/save/update/delete/promote requests, cases and suites; deletes require `confirm: true`, promote turns evidence into a reusable request; without an explicit project these operations return 400 `project_required` |

See [docs/TOOLS.md](docs/TOOLS.md) for the full contract and error codes, and [docs/INSPIRATION.md](docs/INSPIRATION.md) for the open-source research behind run history and HTML reports.

## Data

`~/.dsh/http-request-visual/store.json` (override with `DSH_HTTP_VISUAL_DIR`). The plugin migrates the old `~/.dsh/postman-desktop/store.json` once and keeps a `.v1.bak` copy; schema v4→v5 keeps a `.v4.bak` before adding cases, suites and memory fields. Writes are atomic and asynchronous; an 8MB soft cap trims the oldest history (minimum 50) and runs (minimum 20), and a 16MB hard cap may trim below those floors before returning 413 `store_too_large`. An unreadable file or a newer schema returns 503 (`store_unreadable` / `store_schema_unsupported`) and keeps the original file. The store lock carries a token and a 10s heartbeat. No telemetry, no network calls except the requests you send.

## Development

```bash
npm install
npm run build
npm test
npm run smoke
```

Host code lives in `src/host/`, the panel in `src/client/` (bundled to `client.js` by esbuild). The only build dependency is esbuild; the bundle is about 258KB, and installs never build it.

## License

MIT. Sending engine and slot wiring were informed by dsh-postman-desktop 1.0.1 (MIT, zhounian6688-like); see NOTICE.
