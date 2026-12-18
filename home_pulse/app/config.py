import json
import os
from typing import Any, Dict

DEFAULT_OPTIONS = {
    "matter_server_url": "ws://core-matter-server:5580/ws",
    "custom_storage_url": "http://homeassistant:8100",
    "dock_cluster_id": 4294048801,  # 0xFFF1FC21
    "attr_press_total": 10,
    "attr_press_success": 11,
    "attr_encoder_total": 12,
    "attr_encoder_success": 13,
    "instantaneous_threshold_ms": 1000,
    "optimal_threshold_ms": 3000,
    "return_timeout_sec": 10,
    "unack_timeout_sec": 10,
}

class AppConfig:
    def __init__(self):
        self.options: Dict[str, Any] = dict(DEFAULT_OPTIONS)
        self.active_hub_ip: str = ""
        self.active_dock_node_id: str = ""
        self.active_dock_name: str = ""
        self.station_mode: str = "speed"  # "speed" or "reliability"
        self.load()

    def load(self):
        options_file = "/data/options.json"
        if os.path.isfile(options_file):
            try:
                with open(options_file, "r") as f:
                    data = json.load(f)
                    self.options.update(data)
            except Exception as e:
                print(f"[Config] Error loading {options_file}: {e}")

    def get(self, key: str, default: Any = None) -> Any:
        return self.options.get(key, default)

    def set_station_selection(self, hub_ip: str, dock_node_id: str, dock_name: str, station_mode: str = "speed"):
        self.active_hub_ip = hub_ip.strip()
        self.active_dock_node_id = str(dock_node_id).strip()
        self.active_dock_name = dock_name.strip()
        self.station_mode = station_mode.strip()
