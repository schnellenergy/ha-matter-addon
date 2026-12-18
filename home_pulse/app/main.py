import asyncio
import json
import logging
import os
from aiohttp import web

from config import AppConfig
from custom_storage_client import CustomStorageClient
from matter_client import MatterMetricsTracker

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("home_pulse")

app_config = AppConfig()
# Per-tablet WebSocket subscription registry: ws -> {"ws_url": Optional[str], "node_id": Optional[int], "station_mode": Optional[str]}
connected_websockets: dict = {}
# Multi-hub Matter tracker pool: normalized ws_url -> MatterMetricsTracker
hub_trackers: dict = {}

async def route_ws_event(
    message: dict,
    hub_ws_url: str = None,
    node_id: int = None,
    broadcast_all: bool = False
):
    """Routes a JSON message only to tablet WebSockets subscribed to the matching hub and node_id."""
    if not connected_websockets:
        return
    payload = json.dumps(message)
    dead = set()
    for ws, sub in list(connected_websockets.items()):
        if not broadcast_all:
            sub_node = sub.get("node_id")
            sub_url = sub.get("ws_url")
            # If this tablet has subscribed to a specific node, ignore events from other nodes
            if sub_node is None or (node_id is not None and sub_node != node_id):
                continue
            if hub_ws_url is not None and sub_url is not None and sub_url != hub_ws_url:
                continue
        try:
            await ws.send_str(payload)
        except Exception:
            dead.add(ws)
    for ws in dead:
        connected_websockets.pop(ws, None)

async def broadcast_ws(message: dict):
    """Compatibility helper to broadcast to all connected tablet WebSockets."""
    await route_ws_event(message, broadcast_all=True)

def _make_callbacks_for_hub(hub_ws_url: str):
    def _on_speed_result(speed_ms: float, category: str, details: dict):
        nid = details.get("node_id")
        asyncio.create_task(route_ws_event({
            "type": "speed_result",
            "speed_ms": speed_ms,
            "category": category,
            "details": details
        }, hub_ws_url=hub_ws_url, node_id=nid))

    def _on_touch_timeout(details: dict):
        nid = details.get("node_id")
        asyncio.create_task(route_ws_event({
            "type": "touch_timeout",
            "details": details
        }, hub_ws_url=hub_ws_url, node_id=nid))

    def _on_touch_start(details: dict):
        nid = details.get("node_id")
        asyncio.create_task(route_ws_event({
            "type": "touch_start",
            "details": details
        }, hub_ws_url=hub_ws_url, node_id=nid))

    def _on_reliability_update(metrics: dict):
        nid = metrics.get("node_id")
        asyncio.create_task(route_ws_event({
            "type": "reliability_update",
            "data": metrics
        }, hub_ws_url=hub_ws_url, node_id=nid))

    return _on_speed_result, _on_touch_timeout, _on_touch_start, _on_reliability_update

def _build_tracker(ws_url: str) -> MatterMetricsTracker:
    cb_speed, cb_timeout, cb_start, cb_rel = _make_callbacks_for_hub(ws_url)
    t = MatterMetricsTracker(
        on_speed_result=cb_speed,
        on_touch_timeout=cb_timeout,
        on_touch_start=cb_start,
        on_reliability_update=cb_rel,
        attr_press_total=int(app_config.get("attr_press_total", 10)),
        attr_press_success=int(app_config.get("attr_press_success", 11)),
        attr_encoder_total=int(app_config.get("attr_encoder_total", 12)),
        attr_encoder_success=int(app_config.get("attr_encoder_success", 13)),
        cluster_id=int(app_config.get("dock_cluster_id", 4294048801)),
        instantaneous_threshold_ms=float(app_config.get("instantaneous_threshold_ms", 1000)),
        optimal_threshold_ms=float(app_config.get("optimal_threshold_ms", 3000)),
        unack_timeout_sec=float(app_config.get("unack_timeout_sec", 10)),
    )
    t.ws_url = ws_url
    return t

def get_or_create_tracker(hub_ip: str, start_if_loop: bool = True) -> MatterMetricsTracker:
    """Returns the MatterMetricsTracker for a given hub IP, starting one if not yet open."""
    ws_url = MatterMetricsTracker.normalize_ws_url(hub_ip)
    existing = hub_trackers.get(ws_url)
    if existing is not None:
        return existing
    new_tracker = _build_tracker(ws_url)
    hub_trackers[ws_url] = new_tracker
    if start_if_loop:
        try:
            asyncio.get_running_loop()
            asyncio.create_task(new_tracker.start())
        except RuntimeError:
            pass
    return new_tracker

def on_speed_result(speed_ms: float, category: str, details: dict):
    """Callback when simulated or default Matter speed calculation completes."""
    is_sim = bool(details.get("simulated"))
    asyncio.create_task(route_ws_event({
        "type": "speed_result",
        "speed_ms": speed_ms,
        "category": category,
        "details": details
    }, node_id=details.get("node_id"), broadcast_all=is_sim))

def on_touch_timeout(details: dict):
    asyncio.create_task(route_ws_event({
        "type": "touch_timeout",
        "details": details
    }, node_id=details.get("node_id")))

def on_touch_start(details: dict):
    asyncio.create_task(route_ws_event({
        "type": "touch_start",
        "details": details
    }, node_id=details.get("node_id")))

def on_reliability_update(metrics: dict):
    is_sim = (metrics.get("node_id") == 999)
    asyncio.create_task(route_ws_event({
        "type": "reliability_update",
        "data": metrics
    }, node_id=metrics.get("node_id"), broadcast_all=is_sim))

# Default Matter Metrics Tracker registered into multi-hub pool
tracker = _build_tracker(MatterMetricsTracker.normalize_ws_url("core-matter-server"))
hub_trackers[tracker.ws_url] = tracker

# ------------------------------------------------------------------ #
# HTTP Handlers
# ------------------------------------------------------------------ #

# Kiosk UI files must never be served stale from the browser cache after an update
NO_CACHE_HEADERS = {"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0"}

async def handle_index(request: web.Request) -> web.Response:
    index_path = os.path.join(os.path.dirname(__file__), "static", "index.html")
    if os.path.exists(index_path):
        return web.FileResponse(index_path, headers=NO_CACHE_HEADERS)
    return web.Response(text="Home Pulse: static/index.html not found", status=404)

async def handle_fetch_docks(request: web.Request) -> web.Response:
    hub_ip = request.query.get("ip", "").strip()
    if not hub_ip:
        hub_ip = "homeassistant"

    # 1. Fetch from Custom Storage (port 8100)
    docks = await CustomStorageClient.fetch_docks(hub_ip=hub_ip, port=8100)

    # 2. Ensure tracker for this hub is active & merge Matter-discovered docks
    hub_tracker = get_or_create_tracker(hub_ip)
    if not docks and not hub_tracker.discovered_docks:
        # Give freshly connected hub up to 1.2s to complete start_listening discovery
        for _ in range(12):
            if hub_tracker.discovered_docks:
                break
            await asyncio.sleep(0.1)

    seen_nodes = {str(d.get("matter_node_id")) for d in docks if d.get("matter_node_id")}
    for source_tracker in (hub_tracker, tracker):
        for node_id, matter_dock in source_tracker.discovered_docks.items():
            node_str = str(node_id)
            if node_str not in seen_nodes:
                docks.append({
                    "dock_id": f"matter_node_{node_id}",
                    "name": matter_dock.get("name") or f"Dock Node {node_id}",
                    "matter_node_id": node_str,
                    "room": "",
                    "source": "matter_discovery"
                })
                seen_nodes.add(node_str)

    logger.info(f"[API] Returned {len(docks)} docks for hub IP '{hub_ip}'")
    return web.json_response({
        "success": True,
        "hub_ip": hub_ip,
        "docks": docks
    })

async def handle_select_dock(request: web.Request) -> web.Response:
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"success": False, "error": "Invalid JSON"}, status=400)

    hub_ip = data.get("hub_ip", "").strip()
    node_id = data.get("node_id")
    dock_name = data.get("dock_name", "Selected Dock").strip()
    station_mode = data.get("station_mode", "speed").strip()

    # Register this dock node on the matching hub tracker WITHOUT overwriting other tablets' targets
    hub_tracker = get_or_create_tracker(hub_ip)
    nid = hub_tracker.add_target_node(node_id)

    # Keep global defaults updated only as fallback metadata (do NOT broadcast config to other tablets!)
    app_config.set_station_selection(hub_ip, node_id, dock_name, station_mode)

    return web.json_response({
        "success": True,
        "active_hub_ip": hub_ip,
        "active_dock_name": dock_name,
        "active_dock_node_id": str(nid) if nid is not None else "",
        "station_mode": station_mode,
        "reliability": hub_tracker.get_reliability_metrics(nid) if nid is not None else None,
    })

async def handle_status(request: web.Request) -> web.Response:
    return web.json_response({
        "active_hub_ip": app_config.active_hub_ip,
        "active_dock_name": app_config.active_dock_name,
        "active_dock_node_id": app_config.active_dock_node_id,
        "station_mode": app_config.station_mode,
        "matter_connected": any(t.is_connected for t in hub_trackers.values()),
        "ws_clients": len(connected_websockets),
        "return_timeout_sec": app_config.get("return_timeout_sec", 10),
        "reliability": tracker.get_reliability_metrics(),
    })

async def handle_simulate(request: web.Request) -> web.Response:
    """Allows manual latency & reliability simulation for testing tablet UI."""
    try:
        data = await request.json()
    except Exception:
        data = {}

    # If speed simulation requested
    speed_ms = float(data.get("speed_ms", 45.2))
    if speed_ms <= float(app_config.get("instantaneous_threshold_ms", 1000)):
        category = "Instantaneous"
    elif speed_ms <= float(app_config.get("optimal_threshold_ms", 3000)):
        category = "Optimal"
    else:
        category = "Responsive"

    on_speed_result(speed_ms, category, {
        "node_id": 999,
        "endpoint": 1,
        "action": "press",
        "simulated": True
    })

    # If reliability simulation requested or default update
    total = int(data.get("total_events", 150))
    success = int(data.get("success_events", 149))
    failures = max(0, total - success)
    pct = round((success / total * 100.0), 1) if total > 0 else 100.0
    rel_metrics = {
        "total_events": total,
        "success_events": success,
        "failures": failures,
        "reliability_pct": pct,
        "node_id": 999
    }
    on_reliability_update(rel_metrics)

    return web.json_response({
        "success": True,
        "speed_ms": speed_ms,
        "category": category,
        "reliability": rel_metrics
    })

# ------------------------------------------------------------------ #
# Tablet WebSocket Handler
# ------------------------------------------------------------------ #

async def handle_ws(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    connected_websockets[ws] = {"ws_url": None, "node_id": None, "station_mode": None}
    logger.info(f"[WS] Tablet connected (total clients: {len(connected_websockets)})")

    # Send global timing config on initial connection; dock-specific telemetry begins on subscribe
    await ws.send_str(json.dumps({
        "type": "init_state",
        "data": {
            "return_timeout_sec": app_config.get("return_timeout_sec", 10),
            "unack_timeout_sec": app_config.get("unack_timeout_sec", 10),
        }
    }))

    try:
        async for msg in ws:
            if msg.type == web.WSMsgType.TEXT:
                try:
                    payload = json.loads(msg.data)
                except Exception:
                    continue
                if isinstance(payload, dict) and payload.get("type") == "subscribe":
                    hub_ip = str(payload.get("hub_ip") or "").strip()
                    raw_nid = payload.get("node_id")
                    station_mode = str(payload.get("station_mode") or "speed").strip()

                    hub_tracker = get_or_create_tracker(hub_ip)
                    nid = hub_tracker.add_target_node(raw_nid)
                    ws_url = MatterMetricsTracker.normalize_ws_url(hub_ip)

                    connected_websockets[ws] = {
                        "ws_url": ws_url,
                        "node_id": nid,
                        "station_mode": station_mode,
                    }
                    logger.info(f"[WS] Subscribed tablet -> hub={ws_url}, node_id={nid}, mode={station_mode}")

                    if nid is not None:
                        await ws.send_str(json.dumps({
                            "type": "reliability_update",
                            "data": hub_tracker.get_reliability_metrics(nid)
                        }))
            elif msg.type == web.WSMsgType.ERROR:
                logger.debug(f"[WS] Connection closed with exception: {ws.exception()}")
    finally:
        connected_websockets.pop(ws, None)
        logger.info(f"[WS] Tablet disconnected (remaining clients: {len(connected_websockets)})")

    return ws

# ------------------------------------------------------------------ #
# Application Lifecycle
# ------------------------------------------------------------------ #

async def on_startup(app: web.Application):
    logger.info("[App] Initializing Home Pulse background services...")
    # Initialize default tracker
    tracker.set_target(app_config.active_hub_ip or "core-matter-server", app_config.active_dock_node_id)
    await tracker.start()

async def on_cleanup(app: web.Application):
    logger.info("[App] Cleaning up...")
    for t in list(hub_trackers.values()):
        await t.stop()
    for ws in list(connected_websockets.keys()):
        await ws.close()

def create_app() -> web.Application:
    app = web.Application()
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)

    # Routes
    app.router.add_get("/", handle_index)
    app.router.add_get("/ws", handle_ws)
    app.router.add_get("/api/fetch_docks", handle_fetch_docks)
    app.router.add_post("/api/select_dock", handle_select_dock)
    app.router.add_get("/api/status", handle_status)
    app.router.add_post("/api/simulate", handle_simulate)

    # Static assets
    static_dir = os.path.join(os.path.dirname(__file__), "static")
    if not os.path.exists(static_dir):
        os.makedirs(static_dir, exist_ok=True)
    app.router.add_static("/static/", static_dir)
    app.router.add_get("/style.css", lambda r: web.FileResponse(os.path.join(static_dir, "style.css"), headers=NO_CACHE_HEADERS))
    app.router.add_get("/app.js", lambda r: web.FileResponse(os.path.join(static_dir, "app.js"), headers=NO_CACHE_HEADERS))
    app.router.add_get("/scenes.js", lambda r: web.FileResponse(os.path.join(static_dir, "scenes.js"), headers=NO_CACHE_HEADERS))

    return app

if __name__ == "__main__":
    web_app = create_app()
    logger.info("[Main] Starting Home Pulse on port 8099...")
    web.run_app(web_app, host="0.0.0.0", port=8099)
