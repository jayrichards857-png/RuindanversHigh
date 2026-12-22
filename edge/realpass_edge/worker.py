"""One camera: take the newest picture, look at it, send numbers, forget it."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .ai.detector import Detector, Person
from .ai.tracker import Tracker
from .cameras.onvif import Camera as OnvifCamera
from .cameras.onvif import OnvifError
from .cameras.reader import Health
from .clock import Clock
from .log import log
from .modules.areas import AreaCount
from .modules.lines import Flow, LineCount
from .modules.native import NativeCounts
from .modules.safety import SafetyWatch
from .modules.watch import PictureWatch

AREA_FPS, LINE_FPS = 2.0, 6.0
LEAST_SURE = 0.5
COUNTING = {"area-occupancy", "crowd-density", "doorway-count", "movement-flow", "safety-events"}

Emit = Callable[..., None]


@dataclass
class ZoneWork:
    plan: dict[str, Any]
    name: str
    area: AreaCount | None = None
    line: LineCount | None = None
    flow: Flow | None = None
    safety: SafetyWatch | None = None
    totals: dict[str, int] = field(default_factory=lambda: {"entry": 0, "exit": 0})
    """For comparing with a person's own count on the setup page."""

    @property
    def modules(self) -> set[str]:
        return set(self.plan["modules"])

    @property
    def sure(self) -> float:
        return float(self.plan.get("min_confidence") or LEAST_SURE)


@dataclass
class Numbers:
    """For the heartbeat."""

    looked: int = 0
    since: float = 0.0
    fps: float = 0.0
    last_people: int = 0
    latency_ms: float = 0.0
    slow_since: float | None = None
    failed: str = ""
    zones: list[ZoneWork] = field(default_factory=list)


class CameraWorker(threading.Thread):
    """
    plan: one camera of the server's setup. here: what this gateway knows about
    it. Runs until stop(). Trouble with one camera stays with that camera.
    """

    def __init__(
        self,
        plan: dict[str, Any],
        here: dict[str, Any],
        reader: Any,
        detector: Detector | None,
        measured: bool,
        clock: Clock,
        emit: Emit,
        onvif: OnvifCamera | None = None,
    ):
        super().__init__(name=f"work-{here['key']}", daemon=True)
        self.plan = plan
        self.here = here
        self.reader = reader
        self.detector = detector
        self.measured = measured
        self.clock = clock
        self.emit = emit
        self.numbers = Numbers(since=clock.steady())
        self.watch = PictureWatch()
        self.tracker = Tracker()
        self.status: str | None = None
        self._stop_now = threading.Event()
        self._onvif = onvif
        self._gave: dict[str, float] = {}
        zones = [z for z in plan["zones"] if z["run_on"] == "gateway"]
        for z in zones:
            self.numbers.zones.append(ZoneWork(z, z["key"]))
        self._native = [z for z in plan["zones"] if z["run_on"] == "camera"]
        counting = [z for z in self.numbers.zones if z.modules & COUNTING]
        self.fps = max([float(z.plan.get("fps") or (LINE_FPS if z.plan["shape"] == "line" else AREA_FPS)) for z in counting], default=1.0)
        self._watching = "obstruction" in plan["modules"]

    def stop(self) -> None:
        self._stop_now.set()
        self.reader.stop()

    # --------------------------------------------------------------- the thread

    def run(self) -> None:
        self.reader.start()
        native = None
        if self._native and self._onvif:
            native = threading.Thread(target=self._hear_camera, name=f"events-{self.here['key']}", daemon=True)
            native.start()
        due = looked = 0.0
        while not self._stop_now.is_set():
            try:
                p = self.reader.take(1.0)
                now = self.clock.steady()
                health = self.reader.health()
                if p is None:
                    self._tell(health)
                    continue
                if now < due:
                    continue
                # Without falling behind: the next one is due from now, not from when it should have been.
                due = max(due + 1000 / self.fps, now)
                if now - looked >= 1000:
                    self.watch.look(p, now)
                    looked = now
                self._tell(health)
                self._count(p, now, health)
                self.numbers.latency_ms = self.clock.steady() - p.at
                self.numbers.failed = ""
            except Exception as e:
                if not self.numbers.failed:
                    log.exception("%s: could not look at a picture", self.name)
                self.numbers.failed = type(e).__name__
                self._stop_now.wait(1)
            finally:
                p = None
        for z in self.numbers.zones:
            if z.flow and (said := z.flow.finish(self.clock.steady())):
                self.emit(z.plan["zone_id"], "flow.totals", said, self._by())

    def _by(self) -> dict[str, str]:
        d = self.detector
        return {"location": "edge-gateway", **({"model": d.name, "model_version": d.version} if d else {})}

    def _tell(self, health: Health) -> None:
        """Says when the camera's state changed. The picture check is only reported when it was switched on, but always used."""
        status = health.status
        if status != "offline" and self._watching and self.watch.status != "online":
            status = self.watch.status
        if status != self.status:
            self.status = status
            self.emit(self.plan["camera_id"], "camera.status", {"status": status}, {"location": "edge-gateway"})

    def _prepare(self, z: ZoneWork, width: int, height: int) -> None:
        pts, on = z.plan["points"], z.modules
        if z.plan["shape"] == "line":
            z.line = LineCount(z.name, pts, width, height)
            z.flow = Flow() if "movement-flow" in on else None
        else:
            z.area = AreaCount(pts) if on & {"area-occupancy", "crowd-density"} else None
            closed = next((x.get("closed", "") for x in self.here["zones"] if x["key"] == z.name), "")
            z.safety = SafetyWatch(pts, width, height, closed) if "safety-events" in on else None

    def _count(self, p: Any, now: float, health: Health) -> None:
        zones = [z for z in self.numbers.zones if z.modules & COUNTING]
        n = self.numbers
        n.looked += 1
        if now - n.since >= 10_000:
            n.fps, n.looked, n.since = round(n.looked / (now - n.since) * 1000, 1), 0, now
            slow = bool(zones) and n.fps < 0.5 * min(self.fps, health.fps or self.fps)
            n.slow_since = (n.slow_since or now) if slow else None
        if not zones or not self.detector:
            return
        if not self.watch.trust():
            # Covered, dark, frozen or turned away: no number is better than a wrong one.
            for z in zones:
                if z.area:
                    z.area.pause()
            self.tracker.tracks.clear()
            return
        people = self.detector.find(p, min(z.sure for z in zones))
        n.last_people = len(people)
        lines = [z for z in zones if z.plan["shape"] == "line" or "safety-events" in z.modules]
        tracks = self.tracker.update([q for q in people if q.sure >= min(z.sure for z in lines)], now) if lines else []
        for z in zones:
            if not (z.area or z.line or z.safety):
                self._prepare(z, p.width, p.height)
            zone_id = z.plan["zone_id"]
            if z.area and (said := z.area.update([q for q in people if q.sure >= z.sure], now, self._reliability(people, health))):
                self.emit(zone_id, "area.occupancy", said, self._by())
            if z.line:
                came_in, went_out = z.line.update(tracks)
                z.totals["entry"] += came_in
                z.totals["exit"] += went_out
                if "doorway-count" in z.modules:
                    for direction, times in (("entry", came_in), ("exit", went_out)):
                        for _ in range(times):
                            self.emit(zone_id, "doorway.crossing", {"direction": direction}, self._by())
                if z.flow and (said := z.flow.update(came_in, went_out, now)):
                    self.emit(zone_id, "flow.totals", said, self._by())
            if z.safety:
                for said in z.safety.update(tracks, now, datetime.now()):
                    self.emit(zone_id, "safety.signal", said, self._by(), test=True)

    def _reliability(self, people: list[Person], health: Health) -> str:
        """
        A rule, not a measurement. "High" needs a model whose accuracy somebody
        measured. Slow pictures, little light or a doubtful model make it "low".
        """
        doubtful = bool(people) and sum(q.sure for q in people) / len(people) < 0.6
        if health.status == "degraded" or self.numbers.slow_since or self.watch.bright < 30 or doubtful:
            return "low"
        return "high" if self.measured else "medium"

    # ------------------------------------------------ what the camera counts itself

    def _hear_camera(self) -> None:
        last: dict[str, dict[str, Any]] = {}

        def say(zone_id: str, kind: str, data: dict[str, Any]) -> None:
            if kind == "area.occupancy":
                last[zone_id] = data
            self.emit(zone_id, kind, data, {"location": "camera"})

        local = {z["key"]: z for z in self.here["zones"]}
        counts = NativeCounts([{**{k: v for k, v in local.get(z["key"], {}).items() if k.startswith("rule_")}, **z} for z in self._native], say)
        wait = 2.0
        while not self._stop_now.is_set():
            try:
                where = self._onvif.subscribe()
                renewed = repeated = time.monotonic()
                wait = 2.0
                while not self._stop_now.is_set():
                    for n in self._onvif.pull(where):
                        if not self._stop_now.is_set():
                            counts.hear(n)
                    if time.monotonic() - renewed > 300:
                        self._onvif.renew(where)
                        renewed = time.monotonic()
                    if time.monotonic() - repeated > 45:
                        for zone_id, data in last.items():
                            self.emit(zone_id, "area.occupancy", data, {"location": "camera"})
                        repeated = time.monotonic()
            except OnvifError as e:
                log.warning("%s: the camera's own counts can't be read: %s", self.name, e)
                last.clear()
                self._stop_now.wait(wait)
                wait = min(120.0, wait * 2)

    # -------------------------------------------------------------- for heartbeats

    def camera_health(self) -> dict[str, Any]:
        h = self.reader.health()
        out: dict[str, Any] = {"camera_id": self.plan["camera_id"], "status": self.status or h.status, "fps": h.fps}
        out |= {"reconnects": h.reconnects, "latency_ms": round(self.numbers.latency_ms)}
        if h.age_s is not None:
            out["frame_age_s"] = h.age_s
        return out

    def module_health(self) -> list[dict[str, Any]]:
        d = self.detector
        if not d:
            status = "no-model"
        elif self.numbers.failed:
            status = "failed"
        elif self.status not in ("online", "degraded") or not self.watch.trust():
            status = "stopped"
        else:
            status = "too-slow" if self.numbers.slow_since else "running"
        model = {"model": d.name, "model_version": d.version, "inference_ms": round(d.ms, 1)} if d else {}
        out = [{"zone_id": z.plan["zone_id"], "module": m, "status": status, **model} for z in self.numbers.zones for m in sorted(z.modules)]
        out += [{"zone_id": z["zone_id"], "module": m, "status": "running" if self._onvif else "stopped"} for z in self._native for m in sorted(z["modules"])]
        return out
