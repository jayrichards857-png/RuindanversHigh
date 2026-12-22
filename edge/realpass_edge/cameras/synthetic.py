"""
A made-up camera for trying the gateway without a real one: a drawn hallway with
light figures that walk along given paths. Because it is drawn, it is known
exactly how many figures there are, so the counting can be checked against it.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from .picture import Picture
from .reader import Health

Box = tuple[float, float, float, float]


@dataclass(frozen=True)
class Walker:
    """Goes from one spot to another. Spots are where the feet are, as fractions of the picture."""

    start_s: float
    seconds: float
    a: tuple[float, float]
    b: tuple[float, float]
    width: float = 0.05
    height: float = 0.22

    def box(self, t: float) -> Box | None:
        if not self.start_s <= t < self.start_s + self.seconds:
            return None
        k = (t - self.start_s) / self.seconds
        x, y = self.a[0] + (self.b[0] - self.a[0]) * k, self.a[1] + (self.b[1] - self.a[1]) * k
        return (x - self.width / 2, y - self.height, x + self.width / 2, y)


class Scene:
    def __init__(self, walkers: list[Walker], repeat_s: float | None = None, size: tuple[int, int] = (320, 180), noise: int = 3):
        self.walkers = walkers
        self.repeat_s = repeat_s
        self.size = size
        self.noise = noise
        self._random = np.random.default_rng(7)

    def boxes(self, t: float) -> list[Box]:
        t = t % self.repeat_s if self.repeat_s else t
        return [b for w in self.walkers if (b := w.box(t))]

    def draw(self, t: float) -> np.ndarray:
        w, h = self.size
        img = np.empty((h, w, 3), np.uint8)
        img[:] = np.linspace(70, 110, h, dtype=np.uint8)[:, None, None]
        # Doors and a skirting line, so that the picture has edges like a real hallway.
        for x in (0.12, 0.45, 0.78):
            img[int(h * 0.2) : int(h * 0.62), int(w * x) : int(w * (x + 0.08))] = (60, 45, 35)
        img[int(h * 0.62) : int(h * 0.64)] = 130
        for x0, y0, x1, y1 in self.boxes(t):
            img[max(0, int(y0 * h)) : max(0, int(y1 * h)), max(0, int(x0 * w)) : max(0, int(x1 * w))] = 245
        if self.noise:
            img = np.clip(img.astype(np.int16) + self._random.integers(-self.noise, self.noise + 1, (h, w, 1), np.int16), 0, 255).astype(np.uint8)
        return img


DEMO = Scene(
    [
        Walker(1, 9, (-0.03, 0.80), (1.03, 0.80)),
        Walker(6, 11, (1.03, 0.92), (-0.03, 0.92)),
        Walker(14, 8, (-0.03, 0.88), (1.03, 0.88)),
        Walker(0, 40, (0.30, 0.75), (0.31, 0.75)),
    ],
    repeat_s=40,
)


class SyntheticReader(threading.Thread):
    """Behaves like a Reader, but draws its pictures."""

    def __init__(self, name: str, steady: Callable[[], float], scene: Scene = DEMO, fps: float = 10):
        super().__init__(name=f"camera-{name}", daemon=True)
        self._steady = steady
        self._scene = scene
        self._fps = fps
        self._stop_now = threading.Event()
        self._began = steady()
        self.expected_fps = fps
        self.details = {"width": scene.size[0], "height": scene.size[1], "fps": fps, "codec": "drawn"}

    def take(self, wait_s: float) -> Picture | None:
        if self._stop_now.wait(min(wait_s, 1 / self._fps)):
            return None
        now = self._steady()
        return Picture.of(self._scene.draw((now - self._began) / 1000), now)

    def health(self) -> Health:
        return Health("online", self._fps, 0.0, 0, "")

    def run(self) -> None:
        self._stop_now.wait()

    def stop(self) -> None:
        self._stop_now.set()
