"""How many people are in a drawn area right now. Also feeds the crowding alert, which RealPass itself decides about."""

from __future__ import annotations

import collections
from collections.abc import Sequence

from ..ai.detector import Person

Point = tuple[float, float]
STEADY_MS = 1_500
REPEAT_MS = 45_000
"""RealPass treats a number older than 3 minutes as gone. So it is repeated well before."""


def inside(p: Point, corners: Sequence[Point]) -> bool:
    hit = False
    x, y = p
    for (x0, y0), (x1, y1) in zip(corners, [*corners[1:], corners[0]], strict=True):
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            hit = not hit
    return hit


def feet(p: Person) -> Point:
    """Where someone stands. A head can be in front of an area the person isn't in."""
    return ((p.box[0] + p.box[2]) / 2, min(p.box[3], 0.999))


class AreaCount:
    def __init__(self, corners: Sequence[Point]):
        self.corners = [(float(x), float(y)) for x, y in corners]
        self._recent: collections.deque[tuple[float, int]] = collections.deque()
        self._said: tuple[int, str, float] | None = None
        self.count = 0

    def update(self, people: Sequence[Person], now: float, reliability: str) -> dict[str, object] | None:
        """The message to send, when there is something to say."""
        n = sum(inside(feet(p), self.corners) for p in people)
        self._recent.append((now, n))
        while now - self._recent[0][0] > STEADY_MS:
            self._recent.popleft()
        # The middle one of the last moments: one missed or doubled box changes nothing.
        values = sorted(v for _, v in self._recent)
        self.count = values[len(values) // 2]
        if self._said and self._said[:2] == (self.count, reliability) and now - self._said[2] < REPEAT_MS:
            return None
        self._said = (self.count, reliability, now)
        return {"occupancy": self.count, "reliability": reliability}

    def pause(self) -> None:
        """The picture can't be trusted. Say nothing, and start fresh afterwards."""
        self._recent.clear()
        self._said = None
