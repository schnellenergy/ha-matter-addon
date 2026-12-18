import asyncio
import unittest
import time
import sys
import os

# Add app directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app")))

from matter_client import MatterMetricsTracker  # type: ignore

class TestHomePulseMetrics(unittest.TestCase):

    def test_instantaneous_speed_calculation(self):
        results = []
        timeouts = []

        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: timeouts.append(d),
            instantaneous_threshold_ms=100,
            optimal_threshold_ms=250,
            cluster_id=4294048801,
            attr_press_total=10,
            attr_press_success=11,
            attr_encoder_total=12,
            attr_encoder_success=13
        )
        tracker.set_target("127.0.0.1", 20)

        # 1. Baseline initialization
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=100)
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=50)

        # 2. Press starts on endpoint 1
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=101)
        self.assertEqual(len(results), 0)
        self.assertIn((20, 1, "press"), tracker._pending_actions)

        # Simulate ~35ms delay
        time.sleep(0.035)

        # 3. Press success arrives
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=51)

        self.assertEqual(len(results), 1)
        speed, cat, details = results[0]
        self.assertGreaterEqual(speed, 25.0)
        self.assertLess(speed, 95.0)
        self.assertEqual(cat, "Instantaneous")
        self.assertEqual(details["endpoint"], 1)
        self.assertEqual(details["action"], "press")

    def test_encoder_optimal_category(self):
        results = []

        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            instantaneous_threshold_ms=100,
            optimal_threshold_ms=250,
        )
        tracker.set_target("127.0.0.1", 20)

        # Baselines
        tracker._process_counter_change(node_id=20, endpoint=2, attribute=12, new_count=10)
        tracker._process_counter_change(node_id=20, endpoint=2, attribute=13, new_count=10)

        # Encoder start
        tracker._process_counter_change(node_id=20, endpoint=2, attribute=12, new_count=11)

        # Simulate ~120ms
        time.sleep(0.12)

        # Encoder success
        tracker._process_counter_change(node_id=20, endpoint=2, attribute=13, new_count=11)

        self.assertEqual(len(results), 1)
        speed, cat, details = results[0]
        self.assertGreaterEqual(speed, 100.0)
        self.assertEqual(cat, "Optimal")
        self.assertEqual(details["action"], "encoder")

    def test_responsive_category(self):
        results = []

        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            instantaneous_threshold_ms=100,
            optimal_threshold_ms=250,
        )
        tracker.set_target("127.0.0.1", 20)

        # Baselines
        tracker._process_counter_change(node_id=20, endpoint=3, attribute=10, new_count=10)
        tracker._process_counter_change(node_id=20, endpoint=3, attribute=11, new_count=10)

        # Press start
        tracker._process_counter_change(node_id=20, endpoint=3, attribute=10, new_count=11)

        # Simulate ~260ms delay
        time.sleep(0.26)

        # Press success
        tracker._process_counter_change(node_id=20, endpoint=3, attribute=11, new_count=11)

        self.assertEqual(len(results), 1)
        speed, cat, details = results[0]
        self.assertGreaterEqual(speed, 250.0)
        self.assertEqual(cat, "Responsive")

    def test_continuous_rapid_touches(self):
        """Tests that back-to-back touches compute speed for each event immediately."""
        results = []

        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            instantaneous_threshold_ms=100,
            optimal_threshold_ms=250,
        )
        tracker.set_target("127.0.0.1", 20)

        # Baseline for 3 endpoints
        for ep in (1, 2, 3):
            tracker._process_counter_change(20, ep, 10, 10)
            tracker._process_counter_change(20, ep, 11, 10)

        # Touch 1 on endpoint 1
        tracker._process_counter_change(20, 1, 10, 11)
        time.sleep(0.03)
        tracker._process_counter_change(20, 1, 11, 11)

        # Touch 2 on endpoint 2
        tracker._process_counter_change(20, 2, 10, 11)
        time.sleep(0.04)
        tracker._process_counter_change(20, 2, 11, 11)

        # Touch 3 on endpoint 3
        tracker._process_counter_change(20, 3, 10, 11)
        time.sleep(0.03)
        tracker._process_counter_change(20, 3, 11, 11)

        self.assertEqual(len(results), 3)
        self.assertEqual(results[0][2]["endpoint"], 1)
        self.assertEqual(results[1][2]["endpoint"], 2)
        self.assertEqual(results[2][2]["endpoint"], 3)

    def test_silent_rearm_timeout(self):
        async def run_timeout_test():
            timeouts = []
            tracker = MatterMetricsTracker(
                on_speed_result=lambda s, c, d: None,
                on_touch_timeout=lambda d: timeouts.append(d),
                unack_timeout_sec=0.2  # Quick timeout for test
            )
            tracker.set_target("127.0.0.1", 20)

            # Baseline
            tracker._process_counter_change(node_id=20, endpoint=3, attribute=10, new_count=5)

            # Press start
            tracker._process_counter_change(node_id=20, endpoint=3, attribute=10, new_count=6)
            self.assertIn((20, 3, "press"), tracker._pending_actions)

            # Wait for timeout
            await asyncio.sleep(0.3)

            # Should be cleared from pending and timeout called
            self.assertNotIn((20, 3, "press"), tracker._pending_actions)
            self.assertEqual(len(timeouts), 1)
            self.assertEqual(timeouts[0]["endpoint"], 3)

        asyncio.run(run_timeout_test())

    def test_new_press_supersedes_older_pending_press(self):
        """A press on another endpoint replaces the older unfinished press on the same dock, so the
        older one can't fire a late timeout over the new measurement or its result."""
        async def run_test():
            timeouts, results = [], []
            tracker = MatterMetricsTracker(
                on_speed_result=lambda s, c, d: results.append(d),
                on_touch_timeout=lambda d: timeouts.append(d),
                unack_timeout_sec=0.2
            )
            tracker.set_target("127.0.0.1", 20)
            for ep in (1, 2):
                tracker._process_counter_change(20, ep, 10, 5)
                tracker._process_counter_change(20, ep, 11, 5)

            tracker._process_counter_change(20, 1, 10, 6)   # press ep1, success never arrives
            tracker._process_counter_change(20, 2, 10, 6)   # press ep2 supersedes ep1
            self.assertNotIn((20, 1, "press"), tracker._pending_actions)
            tracker._process_counter_change(20, 2, 11, 6)   # ep2 success -> result
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["endpoint"], 2)

            await asyncio.sleep(0.3)
            self.assertEqual(timeouts, [])                  # no stale timeout from ep1

        asyncio.run(run_test())

    def test_dock_reboot_counter_drop(self):
        """When dock power cycles and counter drops to 0, no negative latency or crash occurs."""
        results = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None
        )
        tracker.set_target("127.0.0.1", 20)

        # Baseline
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=500)

        # Reboot -> counter resets to 0
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=0)
        self.assertEqual(len(results), 0)
        self.assertNotIn((20, 1, "press"), tracker._pending_actions)

    def test_reliability_calculation_formula(self):
        """Tests that reliability is calculated from:
        Total Events = Attr 10 (press) + Attr 12 (encoder)
        Success Events = Attr 11 (press) + Attr 13 (encoder)
        Failures = Total - Success
        Reliability % = (Success / Total) * 100
        """
        rel_updates = []

        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: None,
            on_touch_timeout=lambda d: None,
            on_reliability_update=lambda m: rel_updates.append(m),
            attr_press_total=10,
            attr_press_success=11,
            attr_encoder_total=12,
            attr_encoder_success=13
        )
        tracker.set_target("127.0.0.1", 20)

        # Setup initial values across 2 endpoints:
        # Endpoint 1: 50 press total, 49 press success, 30 encoder total, 30 encoder success
        tracker._process_counter_change(20, 1, 10, 50)
        tracker._process_counter_change(20, 1, 11, 49)
        tracker._process_counter_change(20, 1, 12, 30)
        tracker._process_counter_change(20, 1, 13, 30)

        # Endpoint 2: 20 press total, 20 press success, 0 encoder
        tracker._process_counter_change(20, 2, 10, 20)
        tracker._process_counter_change(20, 2, 11, 20)

        metrics = tracker.get_reliability_metrics(20)
        # Total = (50 + 30) + (20 + 0) = 100
        self.assertEqual(metrics["total_events"], 100)
        # Success = (49 + 30) + (20 + 0) = 99
        self.assertEqual(metrics["success_events"], 99)
        # Failures = 100 - 99 = 1
        self.assertEqual(metrics["failures"], 1)
        # Reliability = 99.0%
        self.assertEqual(metrics["reliability_pct"], 99.0)

    def test_reliability_updates_on_every_increment(self):
        """Reliability is computed when the total rises (with the current success count) and again
        when the success rises (with the current total). A press with no success yet is recomputed
        once more after reliability_wait_sec (10 s by default)."""
        self.assertEqual(MatterMetricsTracker(lambda s, c, d: None, lambda d: None).reliability_wait_sec, 10.0)

        async def run_debounce_test():
            rel_updates = []

            tracker = MatterMetricsTracker(
                on_speed_result=lambda s, c, d: None,
                on_touch_timeout=lambda d: None,
                on_reliability_update=lambda m: rel_updates.append(m),
                reliability_wait_sec=0.5,   # short wait keeps the test fast
            )
            tracker.set_target("127.0.0.1", 20)

            # Baseline: 10 press, 10 success
            tracker._process_counter_change(20, 1, 10, 10)
            tracker._process_counter_change(20, 1, 11, 10)

            rel_updates.clear()

            # Visitor presses docklet (Attr 10 increments to 11): computed now with current success
            tracker._process_counter_change(20, 1, 10, 11)
            self.assertEqual(len(rel_updates), 1)
            self.assertEqual(rel_updates[-1]["total_events"], 11)
            self.assertEqual(rel_updates[-1]["success_events"], 10)

            # Success arrives (Attr 11 increments to 11): computed now with current total
            tracker._process_counter_change(20, 1, 11, 11)
            self.assertEqual(len(rel_updates), 2)
            self.assertEqual(rel_updates[-1]["total_events"], 11)
            self.assertEqual(rel_updates[-1]["success_events"], 11)
            self.assertEqual(rel_updates[-1]["failures"], 0)
            self.assertEqual(rel_updates[-1]["reliability_pct"], 100.0)

            # Success arrived, so the wait was cancelled: nothing more after it would have expired
            await asyncio.sleep(0.6)
            self.assertEqual(len(rel_updates), 2)

            # Press with no success: computed now, then once more when the wait expires
            rel_updates.clear()
            tracker._process_counter_change(20, 1, 10, 12)
            self.assertEqual(len(rel_updates), 1)
            await asyncio.sleep(0.3)
            self.assertEqual(len(rel_updates), 1)
            await asyncio.sleep(0.3)
            self.assertEqual(len(rel_updates), 2)
            self.assertEqual(rel_updates[-1]["total_events"], 12)
            self.assertEqual(rel_updates[-1]["success_events"], 11)
            self.assertEqual(rel_updates[-1]["failures"], 1)

        asyncio.run(run_debounce_test())

    def test_immediate_reliability_when_both_press_and_success_update_in_same_frame(self):
        """Tests that when both press and success update together, reliability updates
        IMMEDIATELY without waiting for 1 second."""
        rel_updates = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: None,
            on_touch_timeout=lambda d: None,
            on_reliability_update=lambda m: rel_updates.append(m),
        )
        tracker.set_target("127.0.0.1", 20)

        # Baseline: 10 press, 10 success
        tracker._process_counter_change(20, 1, 10, 10)
        tracker._process_counter_change(20, 1, 11, 10)
        rel_updates.clear()

        # Both press and success update in the same node_updated payload
        tracker._handle_event({
            "event": "node_updated",
            "data": {
                "node_id": 20,
                "attributes": {
                    "1/4294048801/10": 11,
                    "1/4294048801/11": 11
                }
            }
        })

        # Must have emitted IMMEDIATELY without waiting 1s!
        self.assertEqual(len(rel_updates), 1)
        self.assertEqual(rel_updates[-1]["total_events"], 11)
        self.assertEqual(rel_updates[-1]["success_events"], 11)
        self.assertEqual(rel_updates[-1]["failures"], 0)

    def test_all_6_endpoints_aggregation_and_percentage_cap(self):
        """Tests that all 6 endpoints (1 to 6) are summed, endpoint 0 is ignored,
        and reliability percentage is strictly capped at 100.0%."""
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: None,
            on_touch_timeout=lambda d: None,
        )
        tracker.set_target("127.0.0.1", 30)

        # Populate counters across all 6 endpoints: 10 press each (total 60)
        for ep in range(1, 7):
            tracker._process_counter_change(30, ep, 10, 10)  # total press
            tracker._process_counter_change(30, ep, 11, 10)  # success press

        # Endpoint 0 (e.g. root node or basic info) should NOT be counted in docklet reliability
        tracker._last_counters[(30, 0, 10)] = 999
        tracker._last_counters[(30, 0, 11)] = 999

        metrics = tracker.get_reliability_metrics(30)
        self.assertEqual(metrics["total_events"], 60)
        self.assertEqual(metrics["success_events"], 60)
        self.assertEqual(metrics["failures"], 0)
        self.assertEqual(metrics["reliability_pct"], 100.0)

        # Test case: if success arrives before press count update or counter desync
        # Total events should never be less than success events, and pct <= 100.0%
        tracker._last_counters[(30, 1, 11)] = 20  # success increased to 20 while total still 10
        metrics2 = tracker.get_reliability_metrics(30)
        self.assertGreaterEqual(metrics2["total_events"], metrics2["success_events"])
        self.assertLessEqual(metrics2["reliability_pct"], 100.0)
        self.assertEqual(metrics2["failures"], 0)

    def test_unpaired_success_does_not_fake_speed(self):
        """When success counter increments without prior start, no fake 86ms speed is emitted."""
        results = []
        reliabilities = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            on_reliability_update=lambda m: reliabilities.append(m)
        )
        tracker.set_target("127.0.0.1", 20)

        # Baseline
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=10)

        # Success arrives alone without prior start event
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=11)
        # Should not emit fake speed
        self.assertEqual(len(results), 0)
        # Reliability should update with the new count
        self.assertGreaterEqual(len(reliabilities), 1)

    def test_node_event_ignored_for_cluster_speed(self):
        """Generic node_event is ignored for speed calculation; speed is strictly computed from custom cluster."""
        results = []
        touches = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            on_touch_start=lambda d: touches.append(d)
        )
        tracker.set_target("127.0.0.1", 20)

        msg = {
            "event": "node_event",
            "data": {
                "node_id": 20,
                "endpoint_id": 1,
                "event_id": 0
            }
        }
        tracker._handle_event(msg)
        # No fake speed emitted on node_event
        self.assertEqual(len(results), 0)
        self.assertEqual(len(touches), 0)

    def test_dynamic_baseline_counter_change(self):
        """When an attribute is first observed after startup baseline, it is not silently ignored."""
        touches = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: None,
            on_touch_timeout=lambda d: None,
            on_touch_start=lambda d: touches.append(d)
        )
        tracker.set_target("127.0.0.1", 20)
        tracker._baseline_initialized = True

        # First time seeing attribute 10 on endpoint 5 with value 1
        tracker._process_counter_change(node_id=20, endpoint=5, attribute=10, new_count=1)
        self.assertEqual(len(touches), 1)
        self.assertEqual(touches[0]["endpoint"], 5)

    def test_target_url_port_normalization(self):
        """Entering IP with port (e.g. 192.168.1.50:8123) correctly strips port and uses 5580."""
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: None,
            on_touch_timeout=lambda d: None
        )
        tracker.set_target("192.168.1.50:8123", 10)
        self.assertEqual(tracker.ws_url, "ws://192.168.1.50:5580/ws")
        self.assertEqual(tracker.target_node_id, 10)

    def test_custom_cluster_speed_calculation(self):
        """Custom cluster attributes 10 (start) and 11 (success) compute real speed from time difference."""
        results = []
        touches = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            on_touch_start=lambda d: touches.append(d)
        )
        tracker.set_target("127.0.0.1", 20)

        # Baseline
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=5)
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=5)

        # Action: Press starts on Attr 10
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=10, new_count=6)
        self.assertEqual(len(touches), 1)
        self.assertEqual(len(results), 0)

        time.sleep(0.040)

        # Action: Success arrives on Attr 11
        tracker._process_counter_change(node_id=20, endpoint=1, attribute=11, new_count=6)
        self.assertEqual(len(results), 1)
        speed, cat, details = results[0]
        self.assertGreaterEqual(speed, 30.0)
        self.assertEqual(cat, "Instantaneous")

    def test_node_id_auto_adoption(self):
        """When single dock is present, event from dock node is adopted even if target was 99."""
        results = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: results.append((s, c, d)),
            on_touch_timeout=lambda d: None
        )
        tracker.discovered_docks = {5: {"node_id": 5, "name": "Living Room Dock"}}
        tracker.set_target("127.0.0.1", 99)  # Target configured as 99

        # Custom cluster attribute arrives on node 5
        msg = {
            "event": "attribute_updated",
            "data": [5, "1/4294048801/10", 1]
        }
        tracker._handle_event(msg)
        self.assertEqual(tracker.target_node_id, 5)

    def test_multi_dock_concurrent_monitoring_same_hub(self):
        """Registering Node 24 must NOT overwrite or block events for Node 23 on the same hub."""
        speed_events = []
        rel_events = []
        tracker = MatterMetricsTracker(
            on_speed_result=lambda s, c, d: speed_events.append((s, c, d)),
            on_touch_timeout=lambda d: None,
            on_reliability_update=lambda m: rel_events.append(m),
        )
        tracker.discovered_docks = {
            23: {"node_id": 23, "name": "Dock 23"},
            24: {"node_id": 24, "name": "Dock 24"},
        }
        tracker.set_target("127.0.0.1", 23)
        tracker.add_target_node(24)

        self.assertIn(23, tracker.watched_node_ids)
        self.assertIn(24, tracker.watched_node_ids)

        # Initialize baselines for both Node 23 and Node 24
        tracker._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/10", 10]})
        tracker._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/11", 10]})
        tracker._handle_event({"event": "attribute_updated", "data": [24, "1/4294048801/10", 20]})
        tracker._handle_event({"event": "attribute_updated", "data": [24, "1/4294048801/11", 20]})
        rel_events.clear()

        # Touch on Node 23 -> speed computed cleanly
        tracker._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/10", 11]})
        time.sleep(0.03)
        tracker._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/11", 11]})

        self.assertEqual(len(speed_events), 1)
        self.assertEqual(speed_events[0][2]["node_id"], 23)

        # Event on Node 24 -> reliability updated strictly for Node 24, Node 23 still intact
        tracker._handle_event({
            "event": "node_updated",
            "data": {"node_id": 24, "attributes": {"1/4294048801/10": 21, "1/4294048801/11": 21}}
        })
        node24_updates = [m for m in rel_events if m.get("node_id") == 24]
        self.assertGreaterEqual(len(node24_updates), 1)
        self.assertEqual(node24_updates[-1]["total_events"], 21)
        self.assertEqual(tracker.get_reliability_metrics(23)["total_events"], 11)

    def test_multi_tablet_websocket_routing_isolation(self):
        """Events for Node 23 only go to Tablet 1, and events for Node 24 only go to Tablet 2."""
        import json
        import main as app_main  # type: ignore

        class FakeWS:
            def __init__(self):
                self.sent = []
            async def send_str(self, payload):
                self.sent.append(json.loads(payload))

        async def run_routing_test():
            app_main.connected_websockets.clear()
            ws1 = FakeWS()
            ws2 = FakeWS()
            hub_url = "ws://core-matter-server:5580/ws"
            app_main.connected_websockets[ws1] = {"ws_url": hub_url, "node_id": 23, "station_mode": "speed"}
            app_main.connected_websockets[ws2] = {"ws_url": hub_url, "node_id": 24, "station_mode": "reliability"}

            # Emit speed event for Node 23
            await app_main.route_ws_event(
                {"type": "speed_result", "speed_ms": 42.0, "category": "Instantaneous", "details": {"node_id": 23}},
                hub_ws_url=hub_url,
                node_id=23,
            )
            # Emit reliability event for Node 24
            await app_main.route_ws_event(
                {"type": "reliability_update", "data": {"node_id": 24, "total_events": 50, "success_events": 49, "failures": 1, "reliability_pct": 98.0}},
                hub_ws_url=hub_url,
                node_id=24,
            )

            self.assertEqual(len(ws1.sent), 1)
            self.assertEqual(ws1.sent[0]["type"], "speed_result")
            self.assertEqual(ws1.sent[0]["details"]["node_id"], 23)

            self.assertEqual(len(ws2.sent), 1)
            self.assertEqual(ws2.sent[0]["type"], "reliability_update")
            self.assertEqual(ws2.sent[0]["data"]["node_id"], 24)

            app_main.connected_websockets.clear()

        asyncio.run(run_routing_test())

    def test_end_to_end_two_tablets_http_and_ws(self):
        """Simulates two tablets connecting via real WebSockets & POST /api/select_dock
        for Node 23 (Speed) and Node 24 (Reliability) and verifies strict isolation."""
        import json
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer
        import main as app_main  # type: ignore

        async def run_e2e():
            # Build app without starting external Matter WebSocket background loop
            app = web.Application()
            app.router.add_get("/ws", app_main.handle_ws)
            app.router.add_post("/api/select_dock", app_main.handle_select_dock)

            app_main.hub_trackers.clear()
            app_main.connected_websockets.clear()

            async with TestClient(TestServer(app)) as client:
                ws1 = await client.ws_connect("/ws")
                ws2 = await client.ws_connect("/ws")

                # Consume init_state on both
                m1 = await ws1.receive_json()
                m2 = await ws2.receive_json()
                self.assertEqual(m1["type"], "init_state")
                self.assertEqual(m2["type"], "init_state")

                # Prevent background loop from actually connecting out during test
                t_hub = app_main.get_or_create_tracker("192.168.1.50", start_if_loop=False)
                t_hub.discovered_docks = {
                    23: {"node_id": 23, "name": "Dock 23"},
                    24: {"node_id": 24, "name": "Dock 24"},
                }

                # Tablet 1 subscribes to Node 23 (Speed)
                await ws1.send_json({"type": "subscribe", "hub_ip": "192.168.1.50", "node_id": "23", "station_mode": "speed"})
                sub1_init = await ws1.receive_json()
                self.assertEqual(sub1_init["data"]["node_id"], 23)
                await client.post("/api/select_dock", json={"hub_ip": "192.168.1.50", "node_id": "23", "dock_name": "Dock 23", "station_mode": "speed"})

                # Tablet 2 subscribes to Node 24 (Reliability)
                await ws2.send_json({"type": "subscribe", "hub_ip": "192.168.1.50", "node_id": "24", "station_mode": "reliability"})
                sub2_init = await ws2.receive_json()
                self.assertEqual(sub2_init["data"]["node_id"], 24)
                await client.post("/api/select_dock", json={"hub_ip": "192.168.1.50", "node_id": "24", "dock_name": "Dock 24", "station_mode": "reliability"})

                # Baseline + touch on Node 23
                t_hub._process_counter_change(23, 1, 10, 5)
                t_hub._process_counter_change(23, 1, 11, 5)
                t_hub._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/10", 6]})
                await asyncio.sleep(0.03)
                t_hub._handle_event({"event": "attribute_updated", "data": [23, "1/4294048801/11", 6]})

                # Event on Node 24
                t_hub._process_counter_change(24, 1, 10, 10)
                t_hub._process_counter_change(24, 1, 11, 10)
                t_hub._handle_event({
                    "event": "node_updated",
                    "data": {"node_id": 24, "attributes": {"1/4294048801/10": 11, "1/4294048801/11": 11}}
                })
                await asyncio.sleep(0.05)

                # Collect all messages received on ws1 and ws2
                ws1_msgs = []
                while True:
                    try:
                        msg = await asyncio.wait_for(ws1.receive_json(), timeout=0.05)
                        ws1_msgs.append(msg)
                    except asyncio.TimeoutError:
                        break

                ws2_msgs = []
                while True:
                    try:
                        msg = await asyncio.wait_for(ws2.receive_json(), timeout=0.05)
                        ws2_msgs.append(msg)
                    except asyncio.TimeoutError:
                        break

                # Tablet 1 (Node 23) got touch_start + speed_result ONLY for Node 23, ZERO Node 24 messages
                self.assertTrue(any(m["type"] == "speed_result" and m["details"]["node_id"] == 23 for m in ws1_msgs))
                self.assertFalse(any((m.get("details", {}).get("node_id") == 24 or m.get("data", {}).get("node_id") == 24) for m in ws1_msgs))

                # Tablet 2 (Node 24) got reliability_update ONLY for Node 24, ZERO Node 23 messages
                self.assertTrue(any(m["type"] == "reliability_update" and m["data"]["node_id"] == 24 for m in ws2_msgs))
                self.assertFalse(any((m.get("details", {}).get("node_id") == 23 or m.get("data", {}).get("node_id") == 23) for m in ws2_msgs))

                await ws1.close()
                await ws2.close()
                app_main.hub_trackers.clear()
                app_main.connected_websockets.clear()

        asyncio.run(run_e2e())

if __name__ == "__main__":
    unittest.main()
