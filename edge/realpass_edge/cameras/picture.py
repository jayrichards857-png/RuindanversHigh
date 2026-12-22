"""One picture, in memory. It can give smaller copies for looking at. It has no way to be saved."""

from __future__ import annotations

from fractions import Fraction

import av
import numpy as np


class Picture:
    __slots__ = ("_frame", "at", "height", "width")

    def __init__(self, frame: av.VideoFrame, at: float):
        self._frame = frame
        self.at = at
        self.width = frame.width
        self.height = frame.height

    @classmethod
    def of(cls, rgb: np.ndarray, at: float) -> Picture:
        return cls(av.VideoFrame.from_ndarray(rgb, format="rgb24"), at)

    def rgb(self, width: int, height: int) -> np.ndarray:
        return self._frame.reformat(width=width, height=height, format="rgb24").to_ndarray()

    def gray(self, width: int, height: int) -> np.ndarray:
        return self._frame.reformat(width=width, height=height, format="gray8").to_ndarray()

    def fingerprint(self) -> int:
        """Changes when anything in the picture does. Used to notice a camera that repeats the same picture."""
        return hash(self._frame.reformat(format="gray8").to_ndarray()[::2, ::2].tobytes())

    def jpeg(self, most: int = 1280) -> bytes:
        """For drawing areas on the setup page. The bytes go straight to that page and nowhere else."""
        scale = min(1.0, most / max(self.width, self.height))
        w, h = (max(2, int(v * scale) // 2 * 2) for v in (self.width, self.height))
        codec = av.CodecContext.create("mjpeg", "w")
        codec.width, codec.height, codec.pix_fmt = w, h, "yuvj420p"
        codec.time_base = Fraction(1, 1)
        small = self._frame.reformat(width=w, height=h, format="yuvj420p")
        small.pts = 0
        return b"".join(bytes(p) for p in [*codec.encode(small), *codec.encode(None)])
