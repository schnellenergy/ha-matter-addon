# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Home Pulse is a **Home Assistant add-on** (Python 3.11 / aiohttp, Alpine base image) that serves a full-screen tablet kiosk for 11Degrees expo stations. It connects to the Matter Server WebSocket, watches vendor-cluster counter attributes on "dock" devices, and shows visitors either a **speed** (touch-to-ack latency) or **reliability** (success %) experience. Kiosk is served on port `8099` (also via HA ingress).

## Commands

```bash
pip install -r requirements.txt            # aiohttp, websockets, requests (not installed by default locally)

# Run all tests (unittest; the test file adds app/ to sys.path itself)
python3 -m unittest tests/test_home_pulse.py -v

# Run a single test
python3 -m unittest tests.test_home_pulse.TestHomePulseMetrics.test_silent_rearm_timeout -v

# Run the server locally (http://localhost:8099/)
cd app && python3 -u main.py

# Push fake speed/reliability results to all connected tablets (node_id 999 broadcasts to everyone)
curl -X POST localhost:8099/api/simulate -H 'Content-Type: application/json' \
  -d '{"speed_ms": 42, "total_events": 150, "success_events": 149}'
```

No linter, formatter, or JS build step is configured. Frontend is plain vanilla JS/CSS served as-is from `app/static/`.

## Add-on packaging

- `config.json` is the HA add-on manifest (version, ports, ingress, user-configurable `options` + `schema`). Bump `version` there when releasing.
- `build.yaml` maps arch → HA base Python images; `Dockerfile` copies `app/` to `/app` and `run.sh` runs `python3 -u /app/main.py`.
- At runtime, user options are read from `/data/options.json` (`app/config.py`), overlaid on `DEFAULT_OPTIONS`. **Note:** the defaults in `app/config.py` (e.g. thresholds 1000/3000 ms, unack 5 s) differ from the defaults in `config.json` (100/250 ms, unack 3 s) — the manifest values win in a real install. Keep both in mind when changing defaults.
- Modules in `app/` import each other as top-level modules (`from config import AppConfig`), so code must be run with `app/` as the working dir / on `sys.path`.

## Architecture

### Data flow

```
Dock (Matter device) → Matter Server WS (:5580) → MatterMetricsTracker (per hub)
   → callbacks → route_ws_event() → tablet WebSocket(s) subscribed to that hub+node → app.js
```

### `app/matter_client.py` — `MatterMetricsTracker` (core logic)

- One tracker per Matter hub. `normalize_ws_url()` maps any hub IP to `ws://<host>:5580/ws`; `localhost`/`127.0.0.1`/`homeassistant`/empty all collapse to `ws://core-matter-server:5580/ws`.
- `_supervise_loop` connects, sends `start_listening` (initial node dump → `_parse_initial_nodes`, which also populates `discovered_docks` and sets the counter baseline), then runs `_reader_loop` plus a `_poll_loop` that re-reads `*/<cluster_id>/*` every 1.5 s as reconciliation. Reconnects with exponential backoff (3→30 s).
- **Counters**: on the vendor cluster (`dock_cluster_id`, default `0xFFF1FC21`, or any cluster whose low 16 bits ≥ `0xFC00`), endpoints 1–6, attributes:
  - 10 press total / 11 press success / 12 encoder total / 13 encoder success
  - legacy aliases 2/3/4/5 are accepted everywhere alongside 10–13.
- **Speed** is measured purely from counter deltas, never from Matter node events (those are deliberately ignored): a total-counter increment starts a pending action keyed `(node_id, endpoint, "press"|"encoder")`; the matching success-counter increment computes `perf_counter` latency and categorises it as `Instantaneous` / `Optimal` / `Responsive` via the two threshold options. A success with no pending start is ignored.
- **Silent re-arm ("Option A")**: if no success arrives within `unack_timeout_sec`, the pending action is dropped and `on_touch_timeout` fires — the UI quietly returns to attract mode, no failure message.
- **Reliability** (`get_reliability_metrics`) sums totals and successes across all 6 endpoints; success is clamped ≤ total and % is capped at 100. Emission is debounced 1 s after a total increment (to let success catch up) but emitted immediately on a success increment.
- Totals are processed before successes when a batch of attributes arrives together (`_sort_attr_items`) — order matters for latency pairing.
- Counter decrease (dock reboot) just resets the cache; first sighting of a counter after baseline is treated as a +1 event.
- **Multi-dock**: `watched_node_ids` holds every node any tablet subscribed to. `_should_process_node` auto-adopts an unknown node only in the single-dock case.

### `app/main.py` — aiohttp server & routing

- Globals: `hub_trackers` (normalized ws_url → tracker), `connected_websockets` (ws → `{ws_url, node_id, station_mode}`), and a default `tracker` for `core-matter-server`.
- `route_ws_event` delivers events **only to tablets subscribed to the matching hub + node**; tablets that haven't subscribed get nothing. Simulated events (`node_id == 999` / `simulated: True`) are broadcast to all. Keep this per-tablet isolation intact — multiple tablets on different docks share one server.
- Tablet WS protocol: server sends `init_state` on connect; client sends `{"type":"subscribe","hub_ip","node_id","station_mode"}`; server then pushes `reliability_update`, `speed_result`, `touch_start`, `touch_timeout`.
- HTTP: `GET /api/fetch_docks?ip=` (Custom Storage docks merged with Matter-discovered docks), `POST /api/select_dock`, `GET /api/status`, `POST /api/simulate`. `index.html`, `app.js`, `style.css` are served with no-cache headers so kiosks never run stale UI.

### `app/custom_storage_client.py`

Fetches dock list from the hub's Custom Data Storage service at `http://<hub>:8100/api/data/device_setup`, tolerating several payload shapes and node-id key spellings (`matter_node_id`, `matterNodeId`, `node_id`, …; `"node_20"` → `"20"`).

### Frontend (`app/static/`)

Single IIFE in `app.js`, three screens in `index.html`: `#screen1` setup (hub IP, dock picker, station mode), `#screen2` attract ("TOUCH TO EXPERIENCE IT"), `#screen3` result (tachometer/hero speed or reliability ring). Setup is persisted in `localStorage` (`home_pulse_*` keys). After a result, a `return_timeout_sec` timer returns to attract. API calls use **relative paths** (`api/...`, not `/api/...`) so they work behind HA ingress — preserve that.

## Tests

`tests/test_home_pulse.py` mostly drives `MatterMetricsTracker` directly by calling `_process_counter_change(...)` (no real Matter server), and includes an end-to-end test that builds a bare aiohttp app with `main.handle_ws` / `main.handle_select_dock`, clears `main.hub_trackers` / `main.connected_websockets`, and uses `get_or_create_tracker(..., start_if_loop=False)` to avoid outbound connections. Follow the same pattern for new tests.
