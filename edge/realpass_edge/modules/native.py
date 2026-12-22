"""
Numbers a camera worked out by itself, read from its ONVIF events. RealPass
never sets up a rule in a camera. A person does that in the camera's own
software, and then says here which rule means what.

The names of such rules differ per brand. This follows the ONVIF standard and
was tried against a stand-in, not against a real camera.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ..cameras.onvif import Notice

MOST_AT_ONCE = 50
"""A counter that jumps more was reset or is broken."""

Say = Callable[[str, str, dict[str, Any]], None]


class NativeCounts:
    def __init__(self, zones: list[dict[str, Any]], say: Say):
        """zones: zone_id, modules, and which rule gives what: rule_in, rule_out, rule_count."""
        self._zones = zones
        self._say = say
        self._last: dict[str, int] = {}

    def _new(self, key: str, n: Notice) -> int:
        """How many more since the last message."""
        try:
            count = int(n.data["count"]) if "count" in n.data else None
        except ValueError:
            return 0
        if count is None:
            return 0 if n.first or n.data.get("state", "true").lower() in ("false", "0") else 1
        last = self._last.get(key)
        self._last[key] = count
        if last is None or n.first:
            return 0
        more = count - last if count >= last else count
        return more if 0 <= more <= MOST_AT_ONCE else 0

    def hear(self, n: Notice) -> None:
        if not n.rule:
            return
        for z in self._zones:
            for name, direction in (("rule_in", "entry"), ("rule_out", "exit")):
                if z.get(name) == n.rule:
                    more = self._new(f"{z['zone_id']}|{name}", n)
                    if "doorway-count" in z["modules"]:
                        for _ in range(more):
                            self._say(z["zone_id"], "doorway.crossing", {"direction": direction})
                    if "movement-flow" in z["modules"] and more:
                        self._say(z["zone_id"], "flow.totals", {"window_s": 60, "in": more if direction == "entry" else 0, "out": more if direction == "exit" else 0})
            if z.get("rule_count") == n.rule and "count" in n.data and {"area-occupancy", "crowd-density"} & set(z["modules"]):
                try:
                    count = int(n.data["count"])
                except ValueError:
                    continue
                if 0 <= count <= 2000:
                    # Nobody measured this camera's own counting, so never "high".
                    self._say(z["zone_id"], "area.occupancy", {"occupancy": count, "reliability": "medium"})
