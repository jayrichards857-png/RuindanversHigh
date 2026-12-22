"""
Follows boxes from one picture to the next, only to know that a line was crossed
once. Boxes are matched by where they are, never by what someone looks like.

A number lasts 30 seconds at most, belongs to one camera, is in memory only, and
is never sent. Nothing here can say that two sightings are the same person.
"""

from __future__ import annotations

import itertools
from collections.abc import Iterable
from dataclasses import dataclass, field

from .detector import Box, Person, overlap

LONGEST_MS = 30_000
GONE_MS = 1_200


@dataclass
class Track:
    id: int
    box: Box
    born: float
    seen: float
    sure: float
    hits: int = 1
    notes: dict[str, object] = field(default_factory=dict)
    """What a use remembers about this box, like the side of a line. Forgotten together with it."""

    @property
    def feet(self) -> tuple[float, float]:
        return ((self.box[0] + self.box[2]) / 2, self.box[3])


class Tracker:
    def __init__(self) -> None:
        self._ids = itertools.count(1)
        self.tracks: list[Track] = []

    def update(self, people: Iterable[Person], now: float) -> list[Track]:
        people = list(people)
        self.tracks = [t for t in self.tracks if now - t.seen <= GONE_MS]
        pairs = sorted(((s, i, j) for i, t in enumerate(self.tracks) for j, p in enumerate(people) if (s := self._fit(t, p.box)) > 0), reverse=True)
        used_t: set[int] = set()
        used_p: set[int] = set()
        for _, i, j in pairs:
            if i in used_t or j in used_p:
                continue
            used_t.add(i)
            used_p.add(j)
            t, p = self.tracks[i], people[j]
            t.box, t.seen, t.sure, t.hits = p.box, now, p.sure, t.hits + 1
        for i, t in enumerate(self.tracks):
            if i in used_t and now - t.born > LONGEST_MS:
                # From here on it is somebody new. Only the uses' notes on this moment go along, so that nobody is counted twice.
                self.tracks[i] = Track(next(self._ids), t.box, now, now, t.sure, t.hits, dict(t.notes))
        for j, p in enumerate(people):
            if j not in used_p:
                self.tracks.append(Track(next(self._ids), p.box, now, now, p.sure))
        return [t for t in self.tracks if t.seen == now]

    @staticmethod
    def _fit(t: Track, b: Box) -> float:
        """How likely it is the same box a moment later. 0 = no."""
        same = overlap(t.box, b)
        if same > 0.1:
            return 1 + same
        # Someone quick may not overlap at all between two pictures.
        w, h = max(t.box[2] - t.box[0], b[2] - b[0]), max(t.box[3] - t.box[1], b[3] - b[1])
        dx = abs((t.box[0] + t.box[2]) - (b[0] + b[2])) / 2
        dy = abs(t.box[3] - b[3])
        far = max(dx / (w * 1.6), dy / (h * 0.5))
        return 1 - far if far < 1 else 0
