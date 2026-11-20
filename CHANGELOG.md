# Changelog

## Unreleased

- Flows: ordered steps over saved requests with step-level variables, extra
  assertions, delay, enabled flag and stop-on-failure.
- Cross-step variable extraction from JSON paths, response headers, status code
  and body regex; extracted values feed `{{var}}` in later steps.
- Sequential flow runner with persisted run records and a panel timeline showing
  each step's request, response, assertions, extracted values and errors.
- Fourth agent tool: `http_visual_flow` (list / save / run).
- Store schema v3 with v2 auto-migration (`flows`, `flowRuns`).
- New flow routes: `/flows`, `/flows/:id`, `/flows/:id/run`, `/flows/:id/runs`, `/runs/:id`.
- Flow tests (12 cases), schema v2→v3 migration tests and docs for flows.
- Fixed flow editor labels/defaults, kept agent flow saves scoped to the given
  project path, and record a cancelled step when aborted during its delay.
- Fixed the run timeline so expanded step cards keep their full height and the
  timeline scrolls, instead of clipping request/response details.

## 0.1.0

First release.

- Visual HTTP workbench panel with projects, collections, requests, environments,
  history and response inspection.
- Three agent tools: `http_visual_send`, `http_visual_save`, `http_visual_list`.
- Project dimension derived from the DSH workspace of the calling session.
- Atomic JSON store with revision-based conflict detection and v1 data import.
- Declarative assertions for status, JSON paths, headers, body and latency.
- cURL import/export and Postman v2.1 collection import.
- Same-origin route guard, secret masking, sensitive-header redaction, no telemetry.
