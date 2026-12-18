import asyncio
import json
import logging
import re
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger("home_pulse.matter")

# Flat attribute path regex "<endpoint>/<cluster>/<attribute>"
_ATTR_KEY_RE = re.compile(r"^(\d+)/(\d+)/(\d+)$")

class MatterMetricsTracker:
    """Connects to Matter Server WebSocket, subscribes to attribute updates,
    and computes real-time speed (latency) and reliability metrics.
    """

    def __init__(
        self,
        on_speed_result: Callable[[float, str, Dict[str, Any]], Any],
        on_touch_timeout: Callable[[Dict[str, Any]], Any],
        on_touch_start: Optional[Callable[[Dict[str, Any]], Any]] = None,
        on_reliability_update: Optional[Callable[[Dict[str, Any]], Any]] = None,
        attr_press_total: int = 10,
        attr_press_success: int = 11,
        attr_encoder_total: int = 12,
        attr_encoder_success: int = 13,
        cluster_id: int = 4294048801,  # 0xFFF1FC21
        instantaneous_threshold_ms: float = 1000.0,
        optimal_threshold_ms: float = 3000.0,
        unack_timeout_sec: float = 5.0,
        reliability_wait_sec: float = 10.0,
    ):
        self.on_speed_result = on_speed_result
        self.on_touch_timeout = on_touch_timeout
        self.on_touch_start = on_touch_start
        self.on_reliability_update = on_reliability_update

        self.attr_press_total = attr_press_total
        self.attr_press_success = attr_press_success
        self.attr_encoder_total = attr_encoder_total
        self.attr_encoder_success = attr_encoder_success
        self.cluster_id = cluster_id

        self.instantaneous_threshold_ms = instantaneous_threshold_ms
        self.optimal_threshold_ms = optimal_threshold_ms
        self.unack_timeout_sec = unack_timeout_sec
        # Reliability: how long to keep waiting for a press's success count before a final
        # recompute (independent of the speed timeout above)
        self.reliability_wait_sec = reliability_wait_sec
        # While a batch of attributes is processed, reliability emits are collected here and sent
        # once at the end, so a total+success arriving together gives one update, not a dip
        self._batch_reliability_nodes: Optional[set] = None

        self.ws_url: str = "ws://core-matter-server:5580/ws"
        self.target_node_id: Optional[int] = None
        # Multi-tablet support: all dock node IDs actively watched on this hub
        self.watched_node_ids: set = set()

        self._running: bool = False
        self._ws: Optional[Any] = None
        self._msg_id: int = 0
        self._pending_commands: Dict[str, asyncio.Future] = {}
        self.is_connected: bool = False

        # Discovered Matter docks: node_id -> {"node_id": int, "name": str}
        self.discovered_docks: Dict[int, Dict[str, Any]] = {}

        # Counter cache: (node_id, endpoint, attr) -> last_seen_value
        self._last_counters: Dict[Tuple[int, int, int], int] = {}
        self._baseline_initialized: bool = False

        # Pending touches: (node_id, endpoint, action_type) -> (start_perf_counter, timeout_task)
        self._pending_actions: Dict[Tuple[int, int, str], Tuple[float, asyncio.Task]] = {}

        # Pending reliability debounce timers: node_id -> asyncio.Task
        self._pending_reliability_timers: Dict[int, asyncio.Task] = {}
        self._reconnect_event: Optional[asyncio.Event] = None

    @staticmethod
    def normalize_ws_url(hub_ip: str) -> str:
        clean_ip = (hub_ip or "").strip().replace("http://", "").replace("https://", "").replace("ws://", "").split("/")[0]
        host = clean_ip.split(":")[0] if clean_ip else ""
        if host in ("localhost", "127.0.0.1", "homeassistant", "core-matter-server") or not host:
            return "ws://core-matter-server:5580/ws"
        return f"ws://{host}:5580/ws"

    def add_target_node(self, node_id: Optional[Any]) -> Optional[int]:
        """Registers an additional dock node ID to watch concurrently on this hub."""
        if node_id is None or not str(node_id).strip():
            return None
        try:
            nid = int(str(node_id).strip())
        except ValueError:
            return None
        self.watched_node_ids.add(nid)
        if self.target_node_id is None:
            self.target_node_id = nid
        logger.info(f"[Matter] Watching node {nid} on {self.ws_url} (active nodes: {sorted(self.watched_node_ids)})")
        return nid

    def set_target(self, hub_ip: str, node_id: Optional[Any]):
        """Configures hub URL and adds a target dock node ID without dropping other active nodes."""
        new_ws_url = self.normalize_ws_url(hub_ip)
        url_changed = (new_ws_url != self.ws_url)
        self.ws_url = new_ws_url

        parsed_node: Optional[int] = None
        if node_id is not None and str(node_id).strip():
            try:
                parsed_node = int(str(node_id).strip())
                self.target_node_id = parsed_node
                self.watched_node_ids.add(parsed_node)
            except ValueError:
                pass

        logger.info(
            f"[Matter] Target updated — Server URL: {self.ws_url}, "
            f"Node: {parsed_node}, Watched: {sorted(self.watched_node_ids)}"
        )

        # Only close and reconnect active WebSocket if the hub URL actually changed
        if url_changed or not self.is_connected:
            if self._ws and url_changed:
                try:
                    asyncio.create_task(self._ws.close())
                except Exception:
                    pass
            if self._reconnect_event:
                self._reconnect_event.set()

        if self.on_reliability_update and parsed_node is not None:
            try:
                metrics = self.get_reliability_metrics(parsed_node)
                self.on_reliability_update(metrics)
            except Exception as e:
                logger.debug(f"[Reliability] Target update metrics emit error: {e}")

    def _get_attr_value(self, node_id: int, endpoint: int, primary_attr: int, fallback_attr: int) -> int:
        val = self._last_counters.get((node_id, endpoint, primary_attr))
        if val is not None:
            return val
        return self._last_counters.get((node_id, endpoint, fallback_attr), 0)

    def get_reliability_metrics(self, node_id: Optional[int] = None) -> Dict[str, Any]:
        """Computes reliability metrics across all 6 endpoints (1-6) of the dock:
        Total Events = Sum of Attr 10 (or 2) + Attr 12 (or 4) across endpoints 1 to 6
        Success Events = Sum of Attr 11 (or 3) + Attr 13 (or 5) across endpoints 1 to 6
        Failures = Total Events - Success Events
        Reliability % = (Success Events / Total Events) * 100
        """
        target_node = node_id if node_id is not None else self.target_node_id
        if target_node is None:
            known_nodes = {nid for (nid, ep, attr) in self._last_counters.keys()}
            if known_nodes:
                target_node = next(iter(known_nodes))

        if target_node is None:
            return {
                "total_events": 0,
                "success_events": 0,
                "failures": 0,
                "reliability_pct": 100.0,
                "node_id": None
            }

        # Always aggregate across all 6 physical endpoints (1 to 6) of the dock
        endpoints = (1, 2, 3, 4, 5, 6)

        total_press = sum(self._get_attr_value(target_node, ep, self.attr_press_total, 2) for ep in endpoints)
        success_press = sum(self._get_attr_value(target_node, ep, self.attr_press_success, 3) for ep in endpoints)
        total_encoder = sum(self._get_attr_value(target_node, ep, self.attr_encoder_total, 4) for ep in endpoints)
        success_encoder = sum(self._get_attr_value(target_node, ep, self.attr_encoder_success, 5) for ep in endpoints)

        total_events = total_press + total_encoder
        success_events = success_press + success_encoder

        # Integrity safeguard: Total events can never be less than success events
        if success_events > total_events:
            total_events = success_events

        failures = max(0, total_events - success_events)

        # Reliability percentage is strictly capped at 100.0%
        if total_events > 0:
            reliability_pct = min(100.0, max(0.0, round((success_events / total_events) * 100.0, 1)))
        else:
            reliability_pct = 100.0

        return {
            "total_events": total_events,
            "success_events": success_events,
            "failures": failures,
            "reliability_pct": reliability_pct,
            "node_id": target_node
        }

    async def start(self):
        """Starts the connection loop in the background."""
        self._running = True
        asyncio.create_task(self._supervise_loop())

    async def stop(self):
        """Stops the connection loop."""
        self._running = False
        if self._ws:
            await self._ws.close()

    async def _supervise_loop(self):
        import websockets
        backoff = 3
        if not self._reconnect_event:
            self._reconnect_event = asyncio.Event()

        while self._running:
            self._reconnect_event.clear()
            try:
                logger.info(f"[Matter] Connecting to {self.ws_url}...")
                async with websockets.connect(self.ws_url, max_size=None) as ws:
                    self._ws = ws
                    self.is_connected = True
                    backoff = 3
                    logger.info(f"[Matter] Connected to WebSocket at {self.ws_url}.")

                    # Consume server-info greeting
                    greeting = json.loads(await asyncio.wait_for(ws.recv(), timeout=10.0))
                    logger.info(f"[Matter] Server info: {greeting.get('server_version', 'unknown')}")

                    reader_task = asyncio.create_task(self._reader_loop(ws))

                    # Send start_listening
                    nodes = await self._send_command("start_listening")
                    self._parse_initial_nodes(nodes)

                    poll_task = asyncio.create_task(self._poll_loop())
                    try:
                        await reader_task
                    finally:
                        poll_task.cancel()
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.warning(f"[Matter] Connection lost/failed ({e}). Reconnecting in {backoff}s...")
                self.is_connected = False
            finally:
                self.is_connected = False
                for msg_id, future in list(self._pending_commands.items()):
                    if not future.done():
                        future.set_exception(ConnectionError("Connection closed"))
                self._pending_commands.clear()

            if not self._running:
                break
            try:
                await asyncio.wait_for(self._reconnect_event.wait(), timeout=backoff)
            except asyncio.TimeoutError:
                pass
            backoff = min(30, backoff * 2)

    async def _send_command(self, command: str, args: Optional[Dict[str, Any]] = None) -> Any:
        if not self._ws:
            raise ConnectionError("Matter Server WebSocket is not connected")
        self._msg_id += 1
        msg_id = str(self._msg_id)
        future = asyncio.get_running_loop().create_future()
        self._pending_commands[msg_id] = future

        payload: Dict[str, Any] = {"message_id": msg_id, "command": command}
        if args:
            payload["args"] = args

        await self._ws.send(json.dumps(payload))
        return await asyncio.wait_for(future, timeout=15.0)

    async def _reader_loop(self, ws):
        import websockets
        while self._running:
            raw = await ws.recv()
            try:
                msg = json.loads(raw)
            except Exception:
                continue

            if not isinstance(msg, dict):
                continue

            if "event" in msg:
                self._handle_event(msg)
                continue

            msg_id = msg.get("message_id")
            if msg_id is not None:
                future = self._pending_commands.pop(str(msg_id), None)
                if future and not future.done():
                    if "error_code" in msg:
                        future.set_exception(RuntimeError(msg.get("details", "Matter error")))
                    else:
                        future.set_result(msg.get("result"))

    def _sort_attr_items(self, attributes: Dict[str, Any]) -> List[Tuple[str, Any]]:
        """Sort attributes so total counts (10,12,2,4) run before success counts (11,13,3,5)."""
        def _attr_sort_key(item):
            p = _ATTR_KEY_RE.match(str(item[0]))
            if p:
                attr_id = int(p.group(3))
                if attr_id in (self.attr_press_success, self.attr_encoder_success, 3, 5):
                    return 1
            return 0
        return sorted(attributes.items(), key=_attr_sort_key)

    def _should_process_node(self, node_id_int: int) -> bool:
        """Accepts events for any actively watched node on this hub, with single-dock fallback."""
        if node_id_int in self.watched_node_ids or node_id_int == self.target_node_id:
            return True
        if not self.watched_node_ids and self.target_node_id is None:
            return True
        # Auto-adopt only when at most 1 target is configured and configured target isn't a known dock
        if len(self.watched_node_ids) <= 1 and (
            len(self.discovered_docks) <= 1 or self.target_node_id not in self.discovered_docks
        ):
            logger.info(f"[Matter] Auto-binding target to active dock node {node_id_int} (was {self.target_node_id})")
            self.target_node_id = node_id_int
            self.watched_node_ids.add(node_id_int)
            return True
        return False

    def _process_attribute_dict(self, node_id_int: int, attributes: Dict[str, Any]):
        outer = self._batch_reliability_nodes is None
        if outer:
            self._batch_reliability_nodes = set()
        try:
            self._process_attribute_items(node_id_int, attributes)
        finally:
            if outer:
                nodes, self._batch_reliability_nodes = self._batch_reliability_nodes, None
                for nid in nodes:
                    self._emit_reliability(nid)

    def _process_attribute_items(self, node_id_int: int, attributes: Dict[str, Any]):
        for key, val in self._sort_attr_items(attributes):
            parsed = _ATTR_KEY_RE.match(str(key))
            if not parsed:
                continue
            ep, cluster, attr = (int(g) for g in parsed.groups())
            if ep not in (1, 2, 3, 4, 5, 6):
                continue
            is_vendor = (cluster == self.cluster_id) or ((cluster & 0xFFFF) >= 0xFC00)
            if is_vendor and attr in (
                self.attr_press_total, self.attr_press_success,
                self.attr_encoder_total, self.attr_encoder_success,
                2, 3, 4, 5, 10, 11, 12, 13
            ):
                if isinstance(val, (int, float)):
                    self._process_counter_change(node_id_int, ep, attr, int(val))

    async def _poll_loop(self):
        """Reconciliation poll every 1.5s across all watched dock nodes on this hub."""
        while self._running and self.is_connected:
            try:
                await asyncio.sleep(1.5)
                poll_nodes = sorted(self.watched_node_ids) if self.watched_node_ids else (
                    [self.target_node_id] if self.target_node_id is not None else []
                )
                for target in poll_nodes:
                    try:
                        res = await self._send_command("read_attribute", {
                            "node_id": target,
                            "attribute_path": f"*/{self.cluster_id}/*"
                        })
                        if isinstance(res, dict):
                            self._process_attribute_dict(target, res)
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        pass
            except asyncio.CancelledError:
                break
            except Exception:
                pass

    def _parse_initial_nodes(self, nodes: Any):
        if not isinstance(nodes, list):
            return
        docks = {}
        for node in nodes:
            if not isinstance(node, dict):
                continue
            node_id = node.get("node_id")
            attributes = node.get("attributes", {})
            if node_id is None or not isinstance(attributes, dict):
                continue

            # Check Basic Information cluster 40, attribute 3 (Product Name)
            product_name = str(attributes.get("0/40/3") or "")
            if "dock" in product_name.lower():
                docks[int(node_id)] = {
                    "node_id": int(node_id),
                    "name": product_name or f"Dock Node {node_id}"
                }
                logger.info(f"[Matter] Discovered dock node {node_id}: {product_name}")

            # Populate initial counter baseline across endpoints 1 to 6 on vendor cluster
            for key, val in attributes.items():
                parsed = _ATTR_KEY_RE.match(str(key))
                if parsed:
                    ep, cluster, attr = (int(g) for g in parsed.groups())
                    # Schnell docks expose custom counters strictly on endpoints 1 to 6 and vendor cluster
                    if ep in (1, 2, 3, 4, 5, 6):
                        is_vendor = (cluster == self.cluster_id) or ((cluster & 0xFFFF) >= 0xFC00)
                        if is_vendor and attr in (
                            self.attr_press_total, self.attr_press_success,
                            self.attr_encoder_total, self.attr_encoder_success,
                            2, 3, 4, 5, 10, 11, 12, 13
                        ):
                            if isinstance(val, (int, float)):
                                self._last_counters[(int(node_id), ep, attr)] = int(val)

        self.discovered_docks = docks
        self._baseline_initialized = True
        if self.on_reliability_update:
            emit_nodes = sorted(self.watched_node_ids) if self.watched_node_ids else [None]
            for nid in emit_nodes:
                try:
                    metrics = self.get_reliability_metrics(nid)
                    self.on_reliability_update(metrics)
                except Exception as e:
                    logger.debug(f"[Reliability] Initial update error: {e}")

    def _handle_event(self, msg: Dict[str, Any]):
        event = msg.get("event")
        data = msg.get("data")

        if event in ("node_event", "event", "event_emitted"):
            # Ignore generic node events for speed calculation; speed is strictly computed
            # from the difference between press count and success count on custom cluster attributes 10-13.
            return

        if event == "attribute_updated":
            node_id = None
            path = None
            value = None

            if isinstance(data, (list, tuple)) and len(data) >= 3:
                node_id, path, value = data[0], str(data[1]), data[2]
            elif isinstance(data, dict):
                node_id = data.get("node_id")
                path = data.get("path") or f"{data.get('endpoint_id', 1)}/{data.get('cluster_id', 0)}/{data.get('attribute_id', 0)}"
                value = data.get("value")

            if node_id is None or path is None:
                return

            try:
                node_id_int = int(node_id)
            except (ValueError, TypeError):
                return

            parsed = _ATTR_KEY_RE.match(path)
            if not parsed:
                return

            endpoint, cluster, attribute = (int(g) for g in parsed.groups())

            if not self._should_process_node(node_id_int):
                return

            # Only process endpoints 1 to 6
            if endpoint not in (1, 2, 3, 4, 5, 6):
                return

            # Check if this attribute belongs to vendor cluster and is a dock counter attribute ID
            is_dock_vendor_cluster = (
                (cluster == self.cluster_id)
                or ((cluster & 0xFFFF) >= 0xFC00)
            )

            is_counter_attr = attribute in (
                self.attr_press_total, self.attr_press_success,
                self.attr_encoder_total, self.attr_encoder_success,
                2, 3, 4, 5, 10, 11, 12, 13
            )

            if is_dock_vendor_cluster and is_counter_attr and isinstance(value, (int, float)):
                new_count = int(value)
                self._process_counter_change(node_id_int, endpoint, attribute, new_count)
            return

        if event in ("node_updated", "node_added") and isinstance(data, dict):
            node_id = data.get("node_id")
            attributes = data.get("attributes")
            if node_id is not None and isinstance(attributes, dict):
                try:
                    node_id_int = int(node_id)
                except (ValueError, TypeError):
                    return

                if not self._should_process_node(node_id_int):
                    return

                self._process_attribute_dict(node_id_int, attributes)

    def _process_counter_change(self, node_id: int, endpoint: int, attribute: int, new_count: int):
        counter_key = (node_id, endpoint, attribute)
        old_count = self._last_counters.get(counter_key)

        if old_count is None:
            if self._baseline_initialized and new_count > 0:
                # If seen dynamically after baseline, count this event!
                old_count = new_count - 1
            else:
                self._last_counters[counter_key] = new_count
                return

        self._last_counters[counter_key] = new_count

        delta = new_count - old_count
        if delta <= 0:
            # No increase or dock rebooted (delta < 0)
            return

        now = time.perf_counter()

        # Check: Total Press Count (Attr 10 or legacy 2)
        if attribute in (self.attr_press_total, 2):
            logger.info(f"[Speed] Press registered on node {node_id} ep {endpoint} (count: {new_count})")
            self._handle_action_start(node_id, endpoint, "press", now)
            # Total increased: compute reliability now with the current success count
            self._cancel_and_emit_reliability(node_id)
            curr_success = self._get_attr_value(node_id, endpoint, self.attr_press_success, 3)
            if curr_success < new_count:
                # Success not received yet: keep waiting up to reliability_wait_sec, then recompute
                self._schedule_reliability_debounce(node_id, delay=self.reliability_wait_sec)

        # Check: Successful Press Count (Attr 11 or legacy 3)
        elif attribute in (self.attr_press_success, 3):
            logger.info(f"[Speed] Press SUCCESS on node {node_id} ep {endpoint} (count: {new_count})")
            self._handle_action_success(node_id, endpoint, "press", now)
            # Success increased: compute reliability now with the current total
            self._cancel_and_emit_reliability(node_id)

        # Check: Total Encoder Count (Attr 12 or legacy 4)
        elif attribute in (self.attr_encoder_total, 4):
            logger.info(f"[Speed] Encoder action registered on node {node_id} ep {endpoint} (count: {new_count})")
            self._handle_action_start(node_id, endpoint, "encoder", now)
            self._cancel_and_emit_reliability(node_id)
            curr_success = self._get_attr_value(node_id, endpoint, self.attr_encoder_success, 5)
            if curr_success < new_count:
                self._schedule_reliability_debounce(node_id, delay=self.reliability_wait_sec)

        # Check: Successful Encoder Count (Attr 13 or legacy 5)
        elif attribute in (self.attr_encoder_success, 5):
            logger.info(f"[Speed] Encoder SUCCESS on node {node_id} ep {endpoint} (count: {new_count})")
            self._handle_action_success(node_id, endpoint, "encoder", now)
            self._cancel_and_emit_reliability(node_id)

    def _schedule_reliability_debounce(self, node_id: int, delay: float = 10.0):
        """Wait up to reliability_wait_sec for a late success count, then recompute once more."""
        if not self.on_reliability_update:
            return
        if node_id in self._pending_reliability_timers:
            old_task = self._pending_reliability_timers.pop(node_id)
            if old_task and not old_task.done():
                old_task.cancel()

        try:
            loop = asyncio.get_running_loop()
            self._pending_reliability_timers[node_id] = loop.create_task(
                self._reliability_delayed_emit(node_id, delay)
            )
        except RuntimeError:
            pass

    async def _reliability_delayed_emit(self, node_id: int, delay: float):
        try:
            await asyncio.sleep(delay)
            self._pending_reliability_timers.pop(node_id, None)
            if self.on_reliability_update:
                metrics = self.get_reliability_metrics(node_id)
                logger.info(f"[Reliability] Debounce window expired, emitting metrics: {metrics}")
                self.on_reliability_update(metrics)
        except asyncio.CancelledError:
            pass

    def _cancel_and_emit_reliability(self, node_id: int):
        """Compute and emit reliability now, cancelling any pending wait for this node."""
        if node_id in self._pending_reliability_timers:
            task = self._pending_reliability_timers.pop(node_id)
            if task and not task.done():
                task.cancel()

        if self._batch_reliability_nodes is not None:
            self._batch_reliability_nodes.add(node_id)   # sent once when the batch finishes
            return
        self._emit_reliability(node_id)

    def _emit_reliability(self, node_id: int):
        if self.on_reliability_update:
            try:
                metrics = self.get_reliability_metrics(node_id)
                logger.info(f"[Reliability] Counter changed, emitting: {metrics}")
                self.on_reliability_update(metrics)
            except Exception as e:
                logger.error(f"[Reliability] Error emitting metrics: {e}")

    def _handle_action_start(self, node_id: int, endpoint: int, action_type: str, start_time: float):
        action_key = (node_id, endpoint, action_type)

        # The kiosk always times the latest press: drop every older pending action on this dock
        # (any endpoint, press or encoder) so its late timeout can't interrupt the new measurement
        # or a result that is already on screen.
        for key in [k for k in self._pending_actions if k[0] == node_id]:
            _, old_task = self._pending_actions.pop(key)
            if old_task:
                old_task.cancel()

        # Schedule Option A (Silent Re-arm timeout)
        timeout_task = None
        try:
            loop = asyncio.get_running_loop()
            timeout_task = loop.create_task(self._action_timeout_timer(node_id, endpoint, action_type))
        except RuntimeError:
            pass

        self._pending_actions[action_key] = (start_time, timeout_task)

        if self.on_touch_start:
            try:
                self.on_touch_start({
                    "node_id": node_id,
                    "endpoint": endpoint,
                    "action": action_type
                })
            except Exception as e:
                logger.error(f"[Speed] Error in on_touch_start: {e}")

    def _handle_action_success(self, node_id: int, endpoint: int, action_type: str, success_time: float):
        action_key = (node_id, endpoint, action_type)

        # Find matching start
        if action_key in self._pending_actions:
            start_time, timeout_task = self._pending_actions.pop(action_key)
            if timeout_task:
                timeout_task.cancel()

            latency_ms = max(1.0, round((success_time - start_time) * 1000.0, 1))

            # Categorize
            if latency_ms <= self.instantaneous_threshold_ms:
                category = "Instantaneous"
            elif latency_ms <= self.optimal_threshold_ms:
                category = "Optimal"
            else:
                category = "Responsive"

            logger.info(f"[Speed] Latency computed: {latency_ms} ms -> {category}")

            try:
                self.on_speed_result(latency_ms, category, {
                    "node_id": node_id,
                    "endpoint": endpoint,
                    "action": action_type,
                    "timestamp": time.time()
                })
            except Exception as e:
                logger.error(f"[Speed] Error in on_speed_result callback: {e}")
        else:
            logger.debug(f"[Speed] Success counter incremented for {action_key} without active start window — ignoring for speed")

    async def _action_timeout_timer(self, node_id: int, endpoint: int, action_type: str):
        """Option A: Silent Re-arm after unack_timeout_sec without success ACK."""
        try:
            await asyncio.sleep(self.unack_timeout_sec)
            action_key = (node_id, endpoint, action_type)
            if action_key in self._pending_actions:
                self._pending_actions.pop(action_key, None)
                logger.info(f"[Speed] Action on ep {endpoint} timed out (Option A: Silent Re-arm)")
                if self.on_touch_timeout:
                    self.on_touch_timeout({
                        "node_id": node_id,
                        "endpoint": endpoint,
                        "action": action_type
                    })
        except asyncio.CancelledError:
            pass

# Backward compatibility alias
MatterSpeedTracker = MatterMetricsTracker
