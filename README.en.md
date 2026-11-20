# API Console (dsh-http-request-visual)

Visual HTTP request testing for DeepSeek Harness. Requests get names, projects follow your DSH workspace, environments hold layered variables, and responses, headers and assertions render side by side. Agents use the same engine through three structured tools.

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

## Features

- Projects keyed by workspace path, with manual rename.
- Named requests, unique per project, optional collections.
- Environments (global / project / active) plus request-level and call-level variables, `{{name}}` substitution, fail-fast on missing keys.
- Bodies: JSON, text, XML, urlencoded, formdata, binary.
- Auth: Bearer, Basic, API key in header or query.
- Assertions: status / JSON path / body / header / time.
- History per project (200 entries, 4KB response samples, `agent` or `panel` badge).
- cURL import/export, Postman Collection v2 import.
- Secrets are masked in every read path; store file is 0600.

## Agent tools

| Tool | Purpose |
| --- | --- |
| `http_visual_send` | Send by `requestId` or inline, record history, return structured result |
| `http_visual_save` | Save a named request into a project |
| `http_visual_list` | List requests with optional search |

See [docs/TOOLS.md](docs/TOOLS.md) for the full contract and error codes.

## Data

`~/.dsh/http-request-visual/store.json` (override with `DSH_HTTP_VISUAL_DIR`). The plugin migrates the old `~/.dsh/postman-desktop/store.json` once and keeps a `.v1.bak` copy. No telemetry, no network calls except the requests you send.

## Development

```bash
npm install
npm run build
npm test
npm run smoke
```

Host code lives in `src/host/`, the panel in `src/client/` (bundled to `client.js` by esbuild).

## License

MIT. Sending engine and slot wiring were informed by dsh-postman-desktop 1.0.1 (MIT, zhounian6688-like); see NOTICE.
