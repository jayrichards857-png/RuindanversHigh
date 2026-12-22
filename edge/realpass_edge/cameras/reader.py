"""
Keeps one camera connected and holds its newest picture. Only that one: a slow
gateway skips pictures instead of falling behind, and nothing piles up.
"""

from __future__ import annotations

import collections
import random
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

import av
import av.error
import av.logging

from ..log import log
from .picture import Picture

# FFmpeg writes addresses with passwords in its own messages. It stays silent.
av.logging.set_level(av.logging.PANIC)

OPEN_S = 8.0
READ_S = 8.0
LOST_S = 12.0
"""Without a new picture for this long, the camera counts as offline."""


@dataclass
class Health:
    status: str
    fps: float
    age_s: float | None
    reconnects: int
    problem: str


def explain(e: Exception) -> str:
    """Why a camera can't be reached, without its address."""
    if isinstance(e, av.error.HTTPUnauthorizedError | av.error.HTTPForbiddenError):
        return "The camera refused the user name or password."
    if isinstance(e, av.error.HTTPNotFoundError):
        return "The camera has no stream at that path."
    if isinstance(e, av.error.ConnectionRefusedError):
        return "Nothing answers at that address and port."
    if isinstance(e, av.error.TimeoutError | av.error.ExitError | TimeoutError):
        return "The camera didn't answer in time."
    if isinstance(e, OSError):
        return "The camera can't be reached."
    return "What the camera sends can't be read."


class Reader(threading.Thread):
    """Reads a stream until told to stop, and connects again when it breaks."""

    def __init__(self, name: str, url: Callable[[], str], steady: Callable[[], float]):
        super().__init__(name=f"camera-{name}", daemon=True)
        self._url = url
        self._steady = steady
        self._stop_now = threading.Event()
        self._new = threading.Condition()
        self._picture: Picture | None = None
        self._times: collections.deque[float] = collections.deque(maxlen=300)
        self._last: float | None = None
        self._since = steady()
        self.expected_fps: float | None = None
        self.details: dict[str, object] = {}
        self.reconnects = 0
        self.problem = ""

    # ------------------------------------------------------------- for others

    def take(self, wait_s: float) -> Picture | None:
        """The newest picture, once. None when there was no new one."""
        with self._new:
            if self._picture is None:
                self._new.wait(wait_s)
            p, self._picture = self._picture, None
            return p

    def health(self) -> Health:
        now = self._steady()
        recent = [t for t in list(self._times) if now - t < 10_000]
        # From the first picture of this connection on. Connecting takes a moment and isn't slowness.
        span = min(10_000.0, max(1000.0, now - self._since))
        fps = len(recent) / span * 1000
        age = None if self._last is None else (now - self._last) / 1000
        if age is None or age > LOST_S:
            status = "offline"
        else:
            slow = self.expected_fps and now - self._since > 30_000 and fps < 0.4 * self.expected_fps
            status = "degraded" if slow else "online"
        return Health(status, round(fps, 1), None if age is None else round(age, 1), self.reconnects, self.problem)

    def stop(self) -> None:
        self._stop_now.set()
        with self._new:
            self._new.notify_all()

    # ------------------------------------------------------------ the thread

    def _show(self, p: Picture) -> None:
        self._last = self._steady()
        if not self._times:
            self._since = self._last
        self._times.append(self._last)
        with self._new:
            self._picture = p
            self._new.notify_all()

    def run(self) -> None:
        wait = 1.0
        while not self._stop_now.is_set():
            began = time.monotonic()
            try:
                self._read()
                self.problem = "The camera ended the stream."
            except Exception as e:  # one camera's trouble never stops the program
                self.problem = explain(e)
                log.warning("%s: %s", self.name, self.problem)
            if self._stop_now.is_set():
                return
            # Longer and longer between tries, and not all cameras at the same moment.
            wait = 1.0 if time.monotonic() - began > 60 else min(60.0, wait * 2)
            self._stop_now.wait(wait * random.uniform(0.7, 1.3))  # noqa: S311
            self.reconnects += 1

    def _read(self) -> None:
        self._times.clear()
        # "protocol_whitelist": a camera can't send this program to a file or a website.
        options = {"rtsp_transport": "tcp", "allowed_media_types": "video", "fflags": "nobuffer", "max_delay": "500000", "protocol_whitelist": "rtsp,rtp,tcp"}
        with av.open(self._url(), format="rtsp", options=options, timeout=(OPEN_S, READ_S)) as box:
            if not box.streams.video:
                raise ValueError("no video")
            stream = box.streams.video[0]
            stream.codec_context.thread_type = "SLICE"
            rate = stream.average_rate or stream.guessed_rate
            self.expected_fps = float(rate) if rate and 0 < rate <= 120 else None
            self.details = {"width": stream.codec_context.width, "height": stream.codec_context.height, "codec": stream.codec_context.name, **({"fps": round(self.expected_fps, 1)} if self.expected_fps else {})}
            broken = 0
            for packet in box.demux(stream):
                if self._stop_now.is_set():
                    return
                try:
                    for frame in packet.decode():
                        broken = 0
                        self.problem = ""
                        self._show(Picture(frame, self._steady()))
                except av.error.InvalidDataError:
                    # A few damaged pictures are normal on a busy network.
                    broken += 1
                    if broken > 200:
                        raise


def look_once(url: str, steady: Callable[[], float], wait_s: float = 15) -> tuple[Picture, dict[str, object]]:
    """Connects, takes one picture, disconnects. For checking a camera and for drawing on the setup page."""
    r = Reader("check", lambda: url, steady)
    r.start()
    try:
        end = time.monotonic() + wait_s
        while time.monotonic() < end:
            p = r.take(0.5)
            if p:
                return p, r.details
            if r.problem:
                raise ConnectionError(r.problem)
        raise ConnectionError("The camera didn't send a picture in time.")
    finally:
        r.stop()
