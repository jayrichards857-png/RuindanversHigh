"""
Unusual safety events. TEST MODE ONLY: these are simple rules about boxes, and
nobody has measured how often they are wrong. Every message is marked as a test,
and RealPass refuses them from anything that isn't. They describe what a box
does ("someone may be on the floor"). They say nothing about intent, weapons or
who it is, and they can't.
"""

from __future__ import annotations

import collections
from collections.abc import Sequence
from datetime import datetime

from ..ai.tracker import Track
from .areas import Point, inside

CROWD_GROWTH = 6
CROWD_WINDOW_MS = 30_000
FALL_MS = 10_000
CLOSED_MS = 3_000
QUIET_MS = 300_000


def is_closed(hours: str, at: datetime) -> bool:
    """hours: "" (never), "always", or "18:00-06:30" in the school's own time."""
    if hours in ("", "always"):
        return hours == "always"
    a, b = hours.split("-")
    now = at.strftime("%H:%M")
    return a <= now < b if a < b else now >= a or now < b


class SafetyWatch:
    def __init__(self, corners: Sequence[Point], width: int, height: int, closed: str = ""):
        self._corners = corners
        self._wide = width / height
        self._closed = closed
        self._counts: collections.deque[tuple[float, int]] = collections.deque()
        self._said: dict[str, float] = {}

    def _say(self, kind: str, sure: float, now: float) -> dict[str, object] | None:
        if now - self._said.get(kind, -QUIET_MS) < QUIET_MS:
            return None
        self._said[kind] = now
        return {"kind": kind, "confidence": round(min(1.0, max(0.0, sure)), 2)}

    def update(self, tracks: Sequence[Track], now: float, local: datetime) -> list[dict[str, object]]:
        here = [t for t in tracks if inside((t.feet[0], min(t.feet[1], 0.999)), self._corners)]
        out = []
        self._counts.append((now, len(here)))
        while now - self._counts[0][0] > CROWD_WINDOW_MS:
            self._counts.popleft()
        few = min(n for _, n in self._counts)
        if len(here) - few >= CROWD_GROWTH:
            out.append(self._say("crowd-formation", 0.5 + 0.05 * (len(here) - few - CROWD_GROWTH), now))
        for t in here:
            w, h = (t.box[2] - t.box[0]) * self._wide, t.box[3] - t.box[1]
            if h > 1.2 * w:
                t.notes["upright"] = True
                t.notes.pop("low", None)
            elif w > 1.3 * h and t.notes.get("upright"):
                since = t.notes.setdefault("low", now)
                if isinstance(since, int | float) and now - since >= FALL_MS:
                    out.append(self._say("fall-candidate", t.sure, now))
            if now - t.born >= CLOSED_MS and is_closed(self._closed, local):
                out.append(self._say("zone-violation", t.sure, now))
        return [s for s in out if s]
