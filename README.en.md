# API Console (dsh-http-request-visual)

Visual HTTP request testing for DeepSeek Harness. Requests get names, spaces follow your DSH workspace, environments hold layered variables, and responses, headers and assertions render side by side. Chain saved requests into ordered flows, extract variables between steps, and replay the whole run as a timeline. Each space also has a business graph that draws requests, flow order and variable dependencies together. Agents use the same engine through seven structured tools.

## Install

```bash
# from this checkout
dsh plugin link C:/workspace/dsh-http-request-visual
# or, once published
dsh plugin add dsh-http-request-visual
```

Restart the web UI, then open **API Console** in the sidebar. Requires DSH >= 0.2.2-rc.5; verified against the installed desktop 0.2.2-rc.5. Since 0.6.0, agent tool calls also expand the native DSH right sidebar and open its **Live requests** tab; since 0.6.1 the panel follows the DSH light/dark theme, and Clear lives in the panel header.

## First request

1. Pick the auto-created project (named after the workspace) or press **+** and enter a path.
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

## Canvas v2, replay and suggestions

1. The graph toolbar switches between one node per step and an aggregated **Requests** view: repeated requests collapse into one node (`#1–3 ×2`, or `#1, #3 ×2` when the steps are not contiguous), while unplanned requests stay in the right lane. Switching view or flow refits the canvas.
2. Live runs and replay share one timeline: pause a live run and return live, or scrub/play a completed run; node state, timing and extracted values follow the cursor.
3. The **Run history** dropdown lists the latest 20 runs of the current flow. Selecting one loads that snapshot into the same replay cursor without rerunning it; **Run** or **Latest / live** returns to the current run.
4. The run drawer lists each extraction's actual value, source and the later steps that consume it.
5. **Suggestions** in the top bar proposes missing stable keys and tags for requests/cases/suites; each proposal is applied only after confirmation.
6. At ≤980px the inspector hides and the drawer becomes a bottom sheet.

## Live requests in the DSH right sidebar

1. The API Console page does not need to be open: when an agent calls `http_visual_send`, `http_visual_flow` or `http_visual_test`, the native DSH right sidebar expands and activates the **Live requests** tab.
2. Direct calls show method, name, path, status, duration and relative time; flow/suite runs show their name, step count and each step's method, name, status and duration.
3. Metadata only: request/response bodies, headers and secrets are never stored or shown. Query values named like a token/key/password are redacted before they reach the feed.
4. The panel is isolated per DSH session; **Clear** only clears the current session and asks the host to delete those in-memory events via `DELETE /live`. Events live in memory (latest 120) and disappear when the host restarts.

## Spaces and the business graph

1. Switch the sidebar to **Graph** and pick a flow. Solid edges are flow order (with step numbers), violet dashed edges are extracted variables consumed by later `{{var}}` references, and the right lane holds requests not yet in the flow.
2. Dragging nodes only changes layout; dropping a request from the sidebar **appends** it as a flow step. Execution order still comes from the flow.
3. Drag from a node handle to add a manual annotation edge; double-click sequence/variable edges to mute them, or a manual edge to delete it.
4. **Run** updates nodes live (queued, sending) with step number, status and timing while the run drawer appends steps and offers **Cancel**. Reloading the panel reattaches to the active run. **Replay** in the toolbar runs the sequence again. Select a node to inspect its request/response; click a step in the run drawer to focus it.

The graph is not a low-code workflow platform: no conditions, branches, parallel/loop/retry, and no way to change execution order from the canvas. Imported spaces stay **unbound** instead of being silently attached to a directory; the trash button next to the space switcher asks for confirmation, then cascades its requests, flows, runs, history and graph.

## Features

- Spaces keyed by workspace path, with manual rename; imported spaces keep their assets but stay unbound.
- Named requests with a stable per-project `key` and optional collections.
- Environments (global / project / active) plus request-level and call-level variables, `{{name}}` substitution, fail-fast on missing keys.
- Bodies: JSON, text, XML, urlencoded, formdata, binary.
- Auth: Bearer, Basic, API key in header or query.
- Assertions: status / JSON path / body / header / time.
- History per project (200 entries, 4KB response samples, `agent` or `panel` badge).
- cURL import/export, Postman Collection v2 import.
- Ordered flows over saved requests: step-level variables, extra assertions, delay, stop-on-failure, cross-step variable extraction and persisted run timelines (request, response, assertions, extracted values, errors).
- Cases and suites: a case is one request plus assertions, extraction and variables; a suite is ordered case or request steps with run-all, failed-only, tag selection and stop-on-failure. All three targets share one run engine.
- Case data rows: up to 50 rows of up to 30 variables each expand into stable steps (`rowId` / `rowName` in runs and reports).
- Reports and baselines: baseline comparison (new failures / fixed / still failing / duration change) and flake badges over the last 10 runs.
- Headless CLI: `dsh-http-visual-run-suite` reads the same store, supports `all|failed|tag|case`, JSON/JUnit/HTML and exit codes for CI; the HTML report is one self-contained file.
- Memory on requests, cases and suites: `key`, `tags`, `status`, `notes` and `lastVerifiedAt` (written only by passing runs); the project memory summary lists recent changes, failures and stale assets.
- Memory suggestions: missing stable keys and tags are proposed from method, path and name, then applied one at a time after confirmation; nothing is written automatically.
- Business graph: React Flow + dagre layout, step/request views (repeated requests aggregate), sequence/variable edges, unplanned lane, and one shared timeline for live runs and replay (pause, resume, scrubber, load any of the latest 20 runs of the flow) with status, timing and extracted values on nodes; layout, annotations and mutes persist with `layoutRev` optimistic locking.
- **Live requests in the native right sidebar**: agent tool calls expand a companion panel with request and run-step metadata, redacted before publishing, scoped per DSH session and never persisted.
- Secrets are masked in every read path; store file is 0600.

## Agent tools

| Tool | Purpose |
| --- | --- |
| `http_visual_send` | Send by `requestId` or inline, record history, return structured result |
| `http_visual_save` | Save a request with key / tags / status / notes and create / update / upsert; duplicate name or key returns 409 |
| `http_visual_list` | List requests, filter by tag / status / stale; brief fields by default |
| `http_visual_flow` | List, save or run a flow; returns per-step results, extracted variables and failure reasons (prefer cases/suites for new assets) |
| `http_visual_graph` | Read-only business graph: step order, variable dependencies, unplanned requests, annotations and muted edges |
| `http_visual_context` | Project memory summary: counts, tags, recent changes/failures, stale assets and suggestions (≤2KB) |
| `http_visual_test` | Run, list or report cases and suites; summary returns counts plus the first failure, report is JSON |

See [docs/TOOLS.md](docs/TOOLS.md) for the full contract and error codes, and [docs/INSPIRATION.md](docs/INSPIRATION.md) for the open-source research behind run history and HTML reports.

## Data

`~/.dsh/http-request-visual/store.json` (override with `DSH_HTTP_VISUAL_DIR`). The plugin migrates the old `~/.dsh/postman-desktop/store.json` once and keeps a `.v1.bak` copy; schema v4→v5 keeps a `.v4.bak` before adding cases, suites and memory fields. No telemetry, no network calls except the requests you send.

## Development

```bash
npm install
npm run build
npm test
npm run smoke
```

Host code lives in `src/host/`, the panel in `src/client/` (bundled to `client.js` by esbuild). React Flow and dagre are devDependencies bundled into `client.js` (about 163KB gzip).

## License

MIT. Sending engine and slot wiring were informed by dsh-postman-desktop 1.0.1 (MIT, zhounian6688-like); see NOTICE.
