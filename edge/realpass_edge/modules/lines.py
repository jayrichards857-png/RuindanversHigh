"""
Counting across a drawn line. "In" is upward for a line drawn from left to
right; the setup page shows an arrow and can turn it around.
"""

from __future__ import annotations

from collections.abc import Sequence

from ..ai.tracker import Track

Point = tuple[float, float]
MARGIN = 0.015
"""Someone standing on the line and swaying isn't counted. They have to be clearly past it."""
FLOW_S = 60


class LineCount:
    def __init__(self, name: str, points: Sequence[Point], width: int, height: int):
        self._name = name
        self._wide = width / height
        (ax, ay), (bx, by) = points
        self._a = (ax * self._wide, ay)
        self._d = ((bx - ax) * self._wide, by - ay)
        self._len = max(1e-6, (self._d[0] ** 2 + self._d[1] ** 2) ** 0.5)

    def _place(self, p: Point) -> tuple[float, float]:
        """How far past the line (above = positive) and how far along it (0 to 1)."""
        x, y = p[0] * self._wide - self._a[0], p[1] - self._a[1]
        return (self._d[1] * x - self._d[0] * y) / self._len, (x * self._d[0] + y * self._d[1]) / self._len**2

    def update(self, tracks: Sequence[Track]) -> tuple[int, int]:
        came_in = went_out = 0
        for t in tracks:
            past, along = self._place(t.feet)
            before = t.notes.get(self._name)
            if abs(past) < MARGIN:
                continue
            if isinstance(before, tuple) and (before[0] > 0) != (past > 0):
                k = before[0] / (before[0] - past)
                where = before[1] + (along - before[1]) * k
                # Walking around the end of the line isn't crossing it.
                if -0.05 <= where <= 1.05:
                    if past > 0:
                        came_in += 1
                    else:
                        went_out += 1
            t.notes[self._name] = (past, along)
        return came_in, went_out


class Flow:
    """Totals per minute. No moment of a single person is sent."""

    def __init__(self) -> None:
        self._from: float | None = None
        self._in = self._out = 0

    def update(self, came_in: int, went_out: int, now: float) -> dict[str, object] | None:
        if self._from is None:
            self._from = now
        self._in += came_in
        self._out += went_out
        return self.finish(now) if now - self._from >= FLOW_S * 1000 else None

    def finish(self, now: float) -> dict[str, object] | None:
        """The rest, for example when the program stops."""
        if self._from is None or now - self._from < 10_000:
            return None
        said = {"window_s": min(3600, round((now - self._from) / 1000)), "in": self._in, "out": self._out}
        self._from, self._in, self._out = now, 0, 0
        return said
