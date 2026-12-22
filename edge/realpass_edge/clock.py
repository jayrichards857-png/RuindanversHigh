"""
The time of an event decides if it still counts, so it has to be right. Small
computers often start with a wrong clock. The gateway takes the time from the
server's answers and from then on only adds what its own steady timer measured.
"""

from __future__ import annotations

import secrets
import threading
import time
from datetime import datetime, timezone


def iso(ms: float) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_iso(text: str) -> float:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() * 1000


class Clock:
    def __init__(self) -> None:
        self.run = secrets.token_hex(6)
        self._lock = threading.Lock()
        self._base: tuple[float, float] | None = None

    @staticmethod
    def steady() -> float:
        """Milliseconds that only ever go forward."""
        return time.monotonic() * 1000

    @property
    def synced(self) -> bool:
        return self._base is not None

    def sync(self, server_ms: float, sent: float, received: float) -> None:
        """The server's time was read somewhere between sent and received. The middle is the best guess."""
        if received - sent > 10_000 and self.synced:
            return
        with self._lock:
            self._base = (server_ms, (sent + received) / 2)

    def at(self, steady: float) -> float:
        """Real time of a moment on the steady timer."""
        with self._lock:
            base = self._base
        if base is None:
            return time.time() * 1000 - (self.steady() - steady)
        return base[0] + (steady - base[1])

    def now(self) -> float:
        return self.at(self.steady())
