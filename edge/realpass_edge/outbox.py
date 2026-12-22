"""
Numbers waiting to be sent. They survive a power cut and a lost connection, and
are deleted only after the server said that it has them. Every event gets its
id once, here, so sending one again can't count twice.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
import threading
from pathlib import Path
from typing import Any

from .clock import Clock, iso

# The server refuses events older than a day. A bit less, so none arrives a moment too late.
MAX_AGE_MS = 23.5 * 3600_000
MAX_ROWS = 100_000
# Only the newest of these means anything. Crossings and totals are all kept.
NEWEST_ONLY = ("area.occupancy", "camera.status")


class Outbox:
    def __init__(self, path: Path | str, clock: Clock, max_rows: int = MAX_ROWS):
        self.clock = clock
        self.max_rows = max_rows
        self.dropped = 0
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.executescript(
            """
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            CREATE TABLE IF NOT EXISTS events (
              n INTEGER PRIMARY KEY AUTOINCREMENT,
              event_id TEXT NOT NULL UNIQUE,
              zone_id TEXT NOT NULL,
              type TEXT NOT NULL,
              at REAL NOT NULL,        -- real ms, as well as it was known then
              run TEXT NOT NULL,       -- which start of the program
              steady REAL,             -- the steady timer, when the real time wasn't known yet
              body TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS newest ON events (zone_id, type, n);
            """
        )

    def add(self, zone_id: str, kind: str, data: dict[str, Any], processing: dict[str, Any] | None = None, test: bool = False) -> str:
        event_id = secrets.token_hex(16)
        steady = self.clock.steady()
        body = {"event_data": data}
        if processing:
            body["processing"] = processing
        if test:
            body["test"] = True
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                self._db.execute(
                    "INSERT INTO events (event_id, zone_id, type, at, run, steady, body) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (event_id, zone_id, kind, self.clock.at(steady), self.clock.run, None if self.clock.synced else steady, json.dumps(body)),
                )
                self._make_room()
                self._db.execute("COMMIT")
            except BaseException:
                self._db.execute("ROLLBACK")
                raise
        return event_id

    def _make_room(self) -> None:
        over = self._db.execute("SELECT count(*) FROM events").fetchone()[0] - self.max_rows
        if over <= 0:
            return
        # First what the newest one replaces anyway. Then the oldest of everything.
        gone = self._db.execute(
            "DELETE FROM events WHERE type IN (?, ?) AND n NOT IN (SELECT max(n) FROM events WHERE type IN (?, ?) GROUP BY zone_id, type)", (*NEWEST_ONLY, *NEWEST_ONLY)
        ).rowcount
        if over - gone > 0:
            gone += self._db.execute("DELETE FROM events WHERE n IN (SELECT n FROM events ORDER BY n LIMIT ?)", (over - gone,)).rowcount
        self.dropped += gone

    def batch(self, most: int = 200) -> list[tuple[int, dict[str, Any]]]:
        """The oldest ones, ready to send."""
        now = self.clock.now()
        with self._lock:
            if self.clock.synced:
                # Written before the time was known. Now it can be worked out.
                for n, steady in self._db.execute("SELECT n, steady FROM events WHERE steady IS NOT NULL AND run = ?", (self.clock.run,)).fetchall():
                    self._db.execute("UPDATE events SET at = ?, steady = NULL WHERE n = ?", (self.clock.at(steady), n))
                self.dropped += self._db.execute("DELETE FROM events WHERE at < ?", (now - MAX_AGE_MS,)).rowcount
            rows = self._db.execute("SELECT n, event_id, zone_id, type, at, body FROM events ORDER BY n LIMIT ?", (most,)).fetchall()
        return [(n, {"event_id": eid, "zone_id": zone, "event_type": kind, "event_timestamp": iso(at), **json.loads(body)}) for n, eid, zone, kind, at, body in rows]

    def done(self, numbers: list[int]) -> None:
        with self._lock:
            self._db.executemany("DELETE FROM events WHERE n = ?", [(n,) for n in numbers])

    def waiting(self) -> dict[str, float]:
        with self._lock:
            n, oldest = self._db.execute("SELECT count(*), min(at) FROM events").fetchone()
        return {"depth": n, "oldest_s": round(max(0.0, (self.clock.now() - oldest) / 1000), 1) if n else 0}

    def close(self) -> None:
        with self._lock:
            self._db.close()
