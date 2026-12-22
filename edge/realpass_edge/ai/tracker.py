"""
Follows boxes from one picture to the next, only to know that a line was crossed
once. Boxes are matched by where they are and which way they were going, never by
what someone looks like.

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
STEADY = 0.35
"""How much of a new speed is believed at once. The rest comes from before, because boxes shake."""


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
    speed: tuple[float, float] = (0.0, 0.0)
    """Sideways and up or down, in parts of the picture per millisecond."""

    @property
    def feet(self) -> tuple[float, float]:
        return ((self.box[0] + self.box[2]) / 2, self.box[3])

    def expected(self, now: float) -> Box:
        """Where the box is if the person kept walking. Two people who pass each other are told apart by this alone."""
        x, y = self.speed[0] * (now - self.seen), self.speed[1] * (now - self.seen)
        return (self.box[0] + x, self.box[1] + y, self.box[2] + x, self.box[3] + y)

    def moved_to(self, p: Person, now: float) -> None:
        if (ms := now - self.seen) > 0:
            new = ((p.box[0] + p.box[2] - self.box[0] - self.box[2]) / 2 / ms, (p.box[3] - self.box[3]) / ms)
            self.speed = (self.speed[0] + STEADY * (new[0] - self.speed[0]), self.speed[1] + STEADY * (new[1] - self.speed[1]))
        self.box, self.seen, self.sure, self.hits = p.box, now, p.sure, self.hits + 1


class Tracker:
    def __init__(self) -> None:
        self._ids = itertools.count(1)
        self.tracks: list[Track] = []

    def update(self, people: Iterable[Person], now: float) -> list[Track]:
        people = list(people)
        self.tracks = [t for t in self.tracks if now - t.seen <= GONE_MS]
        pairs = sorted(((s, i, j) for i, t in enumerate(self.tracks) for j, p in enumerate(people) if (s := self._fit(t.expected(now), p.box)) > 0), reverse=True)
        used_t: set[int] = set()
        used_p: set[int] = set()
        for _, i, j in pairs:
            if i in used_t or j in used_p:
                continue
            used_t.add(i)
            used_p.add(j)
            self.tracks[i].moved_to(people[j], now)
        for i, t in enumerate(self.tracks):
            if i in used_t and now - t.born > LONGEST_MS:
                # From here on it is somebody new. Only the uses' notes on this moment go along, so that nobody is counted twice.
                self.tracks[i] = Track(next(self._ids), t.box, now, now, t.sure, t.hits, dict(t.notes))
        for j, p in enumerate(people):
            if j not in used_p:
                self.tracks.append(Track(next(self._ids), p.box, now, now, p.sure))
        return [t for t in self.tracks if t.seen == now]

    @staticmethod
    def _fit(a: Box, b: Box) -> float:
        """How likely the box expected at `a` is the one found at `b`. 0 = no."""
        same = overlap(a, b)
        if same > 0.1:
            return 1 + same
        # Someone quick may not overlap at all between two pictures.
        w, h = max(a[2] - a[0], b[2] - b[0]), max(a[3] - a[1], b[3] - b[1])
        dx = abs((a[0] + a[2]) - (b[0] + b[2])) / 2
        dy = abs(a[3] - b[3])
        far = max(dx / (w * 1.6), dy / (h * 0.5))
        return 1 - far if far < 1 else 0
