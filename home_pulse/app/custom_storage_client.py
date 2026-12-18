import json
import logging
import aiohttp
from typing import Any, Dict, List, Optional

logger = logging.getLogger("home_pulse.storage")

class CustomStorageClient:
    """Client for discovering docks from Custom Data Storage and Matter Server."""

    @staticmethod
    async def fetch_docks(hub_ip: str, port: int = 8100, timeout_sec: float = 5.0) -> List[Dict[str, Any]]:
        """Queries Custom Storage API for dock devices, with robust fallbacks."""
        clean_ip = hub_ip.strip().replace("http://", "").replace("https://", "").split("/")[0].split(":")[0]
        url = f"http://{clean_ip}:{port}/api/data/device_setup"
        docks: List[Dict[str, Any]] = []

        logger.info(f"[Storage] Fetching docks from {url}")
        try:
            async with aiohttp.ClientSession() as session:
                async with session.get(url, timeout=timeout_sec) as resp:
                    if resp.status == 200:
                        body = await resp.json()
                        val = body.get("value") or body.get("data") or body
                        if isinstance(val, str):
                            try:
                                val = json.loads(val)
                            except Exception:
                                val = {}
                        
                        if isinstance(val, dict):
                            setup_data = val.get("structure", val) if isinstance(val.get("structure"), dict) else val
                            docks_map = setup_data.get("docks", {})
                            if isinstance(docks_map, dict):
                                for dock_id, dock_info in docks_map.items():
                                    if isinstance(dock_info, dict):
                                        label = dock_info.get("label") or dock_info.get("name") or dock_id
                                        node_id = (
                                            dock_info.get("matter_node_id") or
                                            dock_info.get("matterNodeId") or
                                            dock_info.get("node_id") or
                                            dock_info.get("nodeId")
                                        )
                                        # Clean node_id if formatted like "node_20" or "matter_node_20"
                                        node_str = str(node_id or "")
                                        if "_" in node_str:
                                            node_str = node_str.split("_")[-1]

                                        docks.append({
                                            "dock_id": dock_id,
                                            "name": label,
                                            "matter_node_id": node_str,
                                            "room": dock_info.get("room_name") or dock_info.get("room_id") or "",
                                            "source": "custom_storage"
                                        })
                    else:
                        logger.warning(f"[Storage] Custom storage returned HTTP {resp.status}")
        except Exception as e:
            logger.warning(f"[Storage] Could not reach Custom Storage at {url}: {e}")

        return docks
