"""
Is the camera still showing what it should? Looks at a tiny gray copy (96 x 54)
once a second. How the view normally looks is only in memory, so after a restart
the gateway takes the view it finds as the normal one.

A still hallway is not a problem. Only a picture that is exactly the same, down
to the last dot, for five minutes counts as frozen: real cameras always have a
little noise.
"""

from __future__ import annotations

import collections

import numpy as np

from ..cameras.picture import Picture

DARK = 14
FLAT = 7
CORNER = 400.0
"""A tile with less than this is too plain to show a shift."""
SURE_MS = {"dark": 10_000, "obstructed": 10_000, "moved": 20_000}
FROZEN_MS = 300_000
BACK_MS = 5_000


W, H, TILE_W, TILE_H = 96, 54, 12, 9


def _tiles(g: np.ndarray) -> np.ndarray:
    """The picture cut into 8 x 6 tiles, one per row."""
    return g.reshape(H // TILE_H, TILE_H, W // TILE_W, TILE_W).transpose(0, 2, 1, 3).reshape(-1, TILE_H * TILE_W)


def _distinct(g: np.ndarray) -> np.ndarray:
    """
    How well each tile can show a shift, in any direction. A bare wall looks the
    same after a camera turned, and so does one straight edge along its way. A
    corner of a door doesn't.
    """
    gy, gx = np.gradient(g)
    xx, yy, xy = (_tiles(v).sum(axis=1) for v in (gx * gx, gy * gy, gx * gy))
    return (xx + yy) / 2 - np.sqrt(((xx - yy) / 2) ** 2 + xy**2)


def _same(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """How alike each pair of tiles is, -1 to 1. Brighter or darker lamps don't matter."""
    a, b = _tiles(a), _tiles(b)
    a, b = a - a.mean(axis=1, keepdims=True), b - b.mean(axis=1, keepdims=True)
    size = np.sqrt((a * a).sum(axis=1) * (b * b).sum(axis=1))
    return np.where(size > 0, (a * b).sum(axis=1) / np.maximum(size, 1e-6), 0)


class PictureWatch:
    def __init__(self) -> None:
        self.status = "online"
        self.bright = 0.0
        self._bad: tuple[str, float] | None = None
        self._good_since: float | None = None
        self._print: tuple[int, float] | None = None
        self._samples: collections.deque[np.ndarray] = collections.deque(maxlen=12)
        self._normal: np.ndarray | None = None
        self._strength = 0.0
        self._spots = np.zeros(0, bool)

    def _seems(self, p: Picture, now: float) -> str:
        g = p.gray(W, H).astype(np.float32)
        self.bright = float(g.mean())
        mark = p.fingerprint()
        if not self._print or self._print[0] != mark:
            self._print = (mark, now)
        if self.bright < DARK:
            return "dark"
        strength = float(np.abs(np.diff(g, axis=1)).mean() + np.abs(np.diff(g, axis=0)).mean())
        if float(g.std()) < FLAT or (self._normal is not None and strength < 0.25 * self._strength):
            return "obstructed"
        if now - self._print[1] >= FROZEN_MS:
            return "frozen"
        self._samples.append(g)
        if len(self._samples) < 6:
            return "moved" if self.status == "moved" else "online"
        # The middle of the last samples: people walking through are gone from it.
        view = np.median(np.stack(self._samples), axis=0)
        if self._normal is None:
            self._normal, self._strength = view, strength
            self._spots = _distinct(view) > CORNER
            return "online"
        if self._spots.sum() < 4:
            # Too plain a view to notice that it changed. Better to say nothing than to guess.
            return "online"
        # A crowd that stands still hides part of the view. A camera that turned changes all of it.
        still_there = float((_same(view, self._normal) > 0.6)[self._spots].mean())
        if still_there < (0.65 if self.status == "moved" else 0.5):
            return "moved"
        if still_there > 0.7:
            # Daylight and new posters change a view slowly. That isn't a moved camera.
            self._normal = 0.998 * self._normal + 0.002 * view
            self._strength = 0.998 * self._strength + 0.002 * strength
        return "online"

    def look(self, p: Picture, now: float) -> str:
        seems = self._seems(p, now)
        if seems == "online":
            self._bad = None
            if self.status != "online":
                self._good_since = self._good_since if self._good_since is not None else now
                if now - self._good_since >= BACK_MS:
                    self.status = "online"
            return self.status
        self._good_since = None
        if not self._bad or self._bad[0] != seems:
            self._bad = (seems, now)
        if now - self._bad[1] >= SURE_MS.get(seems, 0):
            self.status = seems
        return self.status

    def trust(self) -> bool:
        """Can the picture be used for counting this very moment?"""
        return self.status == "online" and self._bad is None

    def new_view(self) -> None:
        """Someone turned the camera on purpose and drew the areas again."""
        self.__init__()  # type: ignore[misc]
