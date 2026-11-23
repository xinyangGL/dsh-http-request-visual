# API Console (dsh-http-request-visual)

Visual HTTP request testing for DeepSeek Harness. Requests get names, spaces follow your DSH workspace, environments hold layered variables, and responses, headers and assertions render side by side. Chain saved requests into ordered flows, extract variables between steps, and replay the whole run as a timeline. Each space also has a business graph that draws requests, flow order and variable dependencies together. Agents use the same engine through five structured tools.

## Install

```bash
# from this checkout
dsh plugin link C:/workspace/dsh-http-request-visual
# or, once published
dsh plugin add dsh-http-request-visual
```

Restart the web UI, then open **API Console** in the sidebar.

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

## Spaces and the business graph

1. Switch the sidebar to **Graph** and pick a flow. Solid edges are flow order (with step numbers), violet dashed edges are extracted variables consumed by later `{{var}}` references, and the right lane holds requests not yet in the flow.
2. Dragging nodes only changes layout; dropping a request from the sidebar **appends** it as a flow step. Execution order still comes from the flow.
3. Drag from a node handle to add a manual annotation edge; double-click sequence/variable edges to mute them, or a manual edge to delete it.
4. **Run** updates nodes live (queued, sending) with step number, status and timing while the run drawer appends steps and offers **Cancel**. Reloading the panel reattaches to the active run. **Replay** in the toolbar runs the sequence again. Select a node to inspect its request/response; click a step in the run drawer to focus it.

The graph is not a low-code workflow platform: no conditions, branches, parallel/loop/retry, and no way to change execution order from the canvas. Imported spaces stay **unbound** instead of being silently attached to a directory; the trash button next to the space switcher asks for confirmation, then cascades its requests, flows, runs, history and graph.

## Features

- Spaces keyed by workspace path, with manual rename; imported spaces keep their assets but stay unbound.
- Named requests, unique per project, optional collections.
- Environments (global / project / active) plus request-level and call-level variables, `{{name}}` substitution, fail-fast on missing keys.
- Bodies: JSON, text, XML, urlencoded, formdata, binary.
- Auth: Bearer, Basic, API key in header or query.
- Assertions: status / JSON path / body / header / time.
- History per project (200 entries, 4KB response samples, `agent` or `panel` badge).
- cURL import/export, Postman Collection v2 import.
- Ordered flows over saved requests: step-level variables, extra assertions, delay, stop-on-failure, cross-step variable extraction and persisted run timelines (request, response, assertions, extracted values, errors).
- Business graph: React Flow + dagre layout, sequence/variable edges, unplanned lane, live run overlay and step-by-step replay; layout, annotations and mutes persist with `layoutRev` optimistic locking.
- Secrets are masked in every read path; store file is 0600.

## Agent tools

| Tool | Purpose |
| --- | --- |
| `http_visual_send` | Send by `requestId` or inline, record history, return structured result |
| `http_visual_save` | Save a named request into a project |
| `http_visual_list` | List requests with optional search |
| `http_visual_flow` | List, save or run a flow; returns per-step results, extracted variables and failure reasons |
| `http_visual_graph` | Read-only business graph: step order, variable dependencies, unplanned requests, annotations and muted edges |

See [docs/TOOLS.md](docs/TOOLS.md) for the full contract and error codes.

## Data

`~/.dsh/http-request-visual/store.json` (override with `DSH_HTTP_VISUAL_DIR`). The plugin migrates the old `~/.dsh/postman-desktop/store.json` once and keeps a `.v1.bak` copy; schema upgrades keep `.v3.bak` before adding graph state. No telemetry, no network calls except the requests you send.

## Development

```bash
npm install
npm run build
npm test
npm run smoke
```

Host code lives in `src/host/`, the panel in `src/client/` (bundled to `client.js` by esbuild). React Flow and dagre are devDependencies bundled into `client.js` (about 143KB gzip).

## License

MIT. Sending engine and slot wiring were informed by dsh-postman-desktop 1.0.1 (MIT, zhounian6688-like); see NOTICE.
