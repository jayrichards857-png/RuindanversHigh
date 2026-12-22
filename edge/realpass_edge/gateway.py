"""
Everything together: signs in to RealPass, does what an administrator switched
on there, and sends the numbers.

  - Only cameras in the server's setup are looked at. No setup, no pictures.
  - When the server says this gateway is no longer wanted, it stops looking.
  - Without a connection it keeps counting with the last setup, and sends later.
"""

from __future__ import annotations

import concurrent.futures
import random
import secrets
import socket
import threading
import time
from typing import Any

from . import __version__
from .ai import detector as models
from .ai.registry import Registry
from .ai.runtime import offered
from .cameras.address import check_host, check_path, check_port, stream_url
from .cameras.onvif import Camera as OnvifCamera
from .cameras.reader import Reader
from .cameras.synthetic import SyntheticReader
from .clock import Clock
from .cloud import Cloud, CloudError
from .load import Load, hardware
from .log import log
from .outbox import Outbox
from .store import Store
from .words import check_name, plain, word, words
from .worker import CameraWorker

HEARTBEAT_S = 30
"""Also how soon the gateway notices that an administrator took a camera back."""
KEY_AGE_S = 30 * 24 * 3600


class Gateway:
    def __init__(self, store: Store, heartbeat_s: float = HEARTBEAT_S):
        self.store = store
        self.clock = Clock()
        self.outbox = Outbox(store.folder / "outbox.db", self.clock)
        self.registry = Registry(store.folder / "models")
        self.load = Load(store.folder)
        self.heartbeat_s = heartbeat_s
        self.detector: models.Detector | None = None
        self.model_problem = "Not looked at yet."
        self.cloud: Cloud | None = None
        self.mode = "test"
        self.version = 0
        self.connection = "Not signed up yet."
        self.workers: dict[str, CameraWorker] = {}
        self._plans: dict[str, Any] = {}
        self._reachable: dict[str, bool] = {}
        self._lock = threading.RLock()
        self._stop_now = threading.Event()
        self._changed = threading.Event()
        self._resend_list = True
        self._began = time.monotonic()

    # ----------------------------------------------------------------- cameras

    def cameras(self) -> list[dict[str, Any]]:
        return self.store.settings["cameras"]

    def camera(self, key: str) -> dict[str, Any]:
        for c in self.cameras():
            if c["key"] == key:
                return c
        raise KeyError("There is no such camera on this gateway.")

    def save_camera(self, cam: dict[str, Any], user: str = "", password: str = "") -> str:
        """
        A camera at a new address is a new camera: it gets a new key, and
        somebody has to confirm its view again before RealPass uses it.
        """
        with self._lock:
            cams = self.cameras()
            old = next((c for c in cams if c["key"] == cam.get("key")), None)
            where = ("source", "host", "port", "path", "onvif_port")
            key = old["key"] if old and all(old.get(k) == cam.get(k) for k in where) else f"cam-{secrets.token_hex(5)}"
            new = {**cam, "key": key, "zones": cam.get("zones", old["zones"] if old else [])}
            self.store.keep_secret(f"camera:{key}", {"user": user, "password": password} if user else None)
            self.store.change(cameras=[c for c in cams if not old or c["key"] != old["key"]] + [new])
            if old and old["key"] != key:
                self.store.keep_secret(f"camera:{old['key']}", None)
                self._stop_worker(old["key"])
            self.list_changed()
            return key

    def remove_camera(self, key: str) -> None:
        with self._lock:
            self.camera(key)
            self.store.change(cameras=[c for c in self.cameras() if c["key"] != key])
            self.store.keep_secret(f"camera:{key}", None)
            self._stop_worker(key)
            self.list_changed()

    def list_changed(self) -> None:
        self._resend_list = True
        self._changed.set()

    def url(self, cam: dict[str, Any]) -> str:
        s = self.store.secret(f"camera:{cam['key']}") or {}
        return stream_url(cam["host"], cam["port"], cam["path"], s.get("user", ""), s.get("password", ""))

    def onvif(self, cam: dict[str, Any]) -> OnvifCamera | None:
        if not cam.get("onvif_port"):
            return None
        s = self.store.secret(f"camera:{cam['key']}") or {}
        return OnvifCamera(cam["host"], cam["onvif_port"], s.get("user", ""), s.get("password", ""))

    # ------------------------------------------------------------ doing the setup

    def load_model(self) -> None:
        self.detector, self.model_problem = models.load(self.registry, self.store.settings.get("runtime", ""))
        if self.detector:
            log.info("Model %s %s is ready (%s)", self.detector.name, self.detector.version, self.detector.runtime)
        else:
            log.warning("No people can be counted by this gateway: %s", self.model_problem)

    def apply(self, config: dict[str, Any]) -> None:
        """Starts, stops and restarts exactly what changed."""
        with self._lock:
            wanted = {c["key"]: c for c in config["cameras"] if c["modules"] or c["zones"]}
            here = {c["key"]: c for c in self.cameras()}
            for key in [k for k in self.workers if k not in wanted or k not in here or self._plans.get(k) != (wanted[k], here[k])]:
                self._stop_worker(key)
            for key, plan in wanted.items():
                if key in self.workers or key not in here:
                    continue
                cam = here[key]
                self._plans[key] = (plan, cam)
                drawn = cam["source"] == "synthetic"
                reader = SyntheticReader(key, self.clock.steady) if drawn else Reader(key, lambda cam=cam: self.url(cam), self.clock.steady)
                det = models.FigureFinder() if drawn else self.detector
                active = self.registry.active() if self.detector and not drawn else None
                measured = drawn or bool(active and active.measured)
                self.workers[key] = CameraWorker(plan, cam, reader, det, measured, self.clock, self._emit, None if drawn else self.onvif(cam))
                self.workers[key].start()
                log.info("Started %s", key)
            self.version = config["config_version"]
            self.mode = config["mode"]

    def _emit(self, zone_id: str, kind: str, data: dict[str, Any], processing: dict[str, Any] | None = None, test: bool = False) -> None:
        self.outbox.add(zone_id, kind, data, processing, test)

    def _stop_worker(self, key: str) -> None:
        w = self.workers.pop(key, None)
        self._plans.pop(key, None)
        if w:
            w.stop()
            w.join(12)
            # Also the one that reads the stream. Ending the program while it is inside the video library would crash.
            w.reader.join(12)
            log.info("Stopped %s", key)

    def stop_looking(self) -> None:
        with self._lock:
            for w in self.workers.values():
                w.stop()  # all at once, then wait for each
            for key in list(self.workers):
                self._stop_worker(key)
            self.version = 0

    # ---------------------------------------------------------------- RealPass

    def sign_up(self, server: str, code: str) -> str:
        cloud = Cloud(server, None, self.clock)
        got = cloud.enroll(code)
        self.store.keep_secret("key", got["key"])
        self.store.change(server=cloud.server, name=got["device_name"], key_at=time.time(), plan=None)
        self.cloud = None
        self.connection = "Signed up. Connecting."
        self.list_changed()
        return got["device_name"]

    def _connect(self) -> Cloud | None:
        key, server = self.store.secret("key"), self.store.settings.get("server")
        if not key or not server:
            return None
        if not self.cloud or self.cloud.key != key:
            self.cloud = Cloud(server, key, self.clock)
        return self.cloud

    def inventory(self) -> list[dict[str, Any]]:
        """What RealPass is told about the cameras. Built field by field, so an address can't slip in."""
        out = []
        for c in self.cameras():
            zones = [{"key": z["key"], "name": plain(z["name"]) or z["key"], "shape": z["shape"], "run_on": z["run_on"], "points": [] if z["run_on"] == "camera" else z["points"]} for z in c["zones"]]
            d = c.get("details", {})
            details: dict[str, Any] = {k: plain(d[k]) for k in ("manufacturer", "model") if d.get(k)}
            details |= {"firmware": word(d.get("firmware", ""), "+"), "codec": word(d.get("codec", ""))[:20]}
            details |= {k: words(d[k]) for k in ("protocols", "analytics") if d.get(k)}
            details |= {k: d[k] for k in ("width", "height", "fps") if isinstance(d.get(k), int | float)}
            details = {k: v for k, v in details.items() if v}
            out.append({"key": c["key"], "name": plain(c["name"]) or c["key"], "source": c["source"], "details": details, "zones": zones})
        return out

    def ability(self) -> dict[str, Any]:
        found = []
        active = None
        try:
            active = self.registry.active()
        except Exception as e:
            log.warning("%s", e)
        for m in self.registry.all():
            now = active is not None and (m.name, m.version) == (active.name, active.version)
            ready = now and self.detector is not None
            found.append({"name": m.name, "version": m.version, "ready": ready, **({} if ready else {"problem": plain(self.model_problem, 200) if now and self.model_problem else "Not chosen."})})
        cams = self.cameras()
        if cams and all(c["source"] == "synthetic" for c in cams):
            found.insert(0, {"name": models.FigureFinder.name, "version": models.FigureFinder.version, "ready": True})
        return {"runtimes": [k.id for k in offered()], "models": found[:20]}

    def _send_list(self, cloud: Cloud) -> None:
        self._resend_list = False
        try:
            got = cloud.call("/api/edge/inventory", cloud.message(ability=self.ability(), cameras=self.inventory()))
        except CloudError:
            self._resend_list = True
            raise
        self.store.change(ids={c["key"]: c["camera_id"] for c in got["cameras"]})

    def heartbeat_body(self) -> dict[str, Any]:
        with self._lock:
            workers = dict(self.workers)
        cams = [w.camera_health() for w in workers.values()]
        ids = self.store.settings.get("ids", {})
        # Cameras nobody switched on are not looked at. It is only checked that something answers there.
        cams += [{"camera_id": ids[k], "status": "online" if ok else "offline"} for k, ok in self._reachable.items() if k in ids and k not in workers]
        d = self.detector
        return {
            "software": f"realpass-edge {__version__}",
            "hardware": hardware(),
            "runtime": d.runtime if d else "none",
            "uptime_s": round(time.monotonic() - self._began),
            "config_version": self.version,
            "queue": self.outbox.waiting(),
            "load": self.load.now(),
            "throughput_fps": round(sum(w.numbers.fps for w in workers.values()), 1),
            "cameras": cams,
            "modules": [m for w in workers.values() for m in w.module_health()],
        }

    def _knock(self) -> None:
        """Does anything answer at the cameras that aren't in use? No picture is asked for."""

        def one(c: dict[str, Any]) -> tuple[str, bool]:
            if c["source"] == "synthetic":
                return c["key"], True
            try:
                with socket.create_connection((check_host(c["host"]), check_port(c["port"])), timeout=2):
                    return c["key"], True
            except (OSError, ValueError):
                return c["key"], False

        idle = [c for c in self.cameras() if c["key"] not in self.workers]
        with concurrent.futures.ThreadPoolExecutor(16) as pool:
            self._reachable = dict(pool.map(one, idle))

    def _beat(self, cloud: Cloud) -> None:
        self._knock()
        cloud.call("/api/edge/heartbeat", cloud.message(**self.heartbeat_body()))
        # Asked for every time, not only for a new version: an administrator can also take a camera back.
        config = cloud.call("/api/edge/config")
        before = (self.version, self.mode)
        self.apply(config)
        self.store.change(plan=config)
        if (self.version, self.mode) != before:
            cloud.call("/api/edge/heartbeat", cloud.message(**self.heartbeat_body()))

    def _flush(self, cloud: Cloud, most: int = 200) -> bool:
        """Sends what waits. False when there is nothing left."""
        rows = self.outbox.batch(most)
        if not rows:
            return False
        try:
            got = cloud.call("/api/edge/events", cloud.message(events=[e for _, e in rows]))
        except CloudError as e:
            if e.status in (400, 413, 422):
                # The server can't use this message as a whole. Find the one that spoils it, so that the others get through.
                if len(rows) == 1:
                    log.error("One message was refused and is dropped: %s", e)
                    self.outbox.done([rows[0][0]])
                    return True
                return self._flush(cloud, len(rows) // 2)
            raise
        for r in got.get("rejected", [])[:5]:
            log.warning("Not used by RealPass (%s): %s", r.get("code"), r.get("message"))
        self.outbox.done([n for n, _ in rows])
        return len(rows) == most

    def _renew_key(self, cloud: Cloud) -> None:
        if time.time() - self.store.settings.get("key_at", 0) < KEY_AGE_S:
            return
        key = cloud.new_key()
        # Saved before it is used. If the power fails in between, the old one still works for a day.
        self.store.keep_secret("key", key)
        self.store.change(key_at=time.time())
        cloud.key = key

    def run(self) -> None:
        """Until stop(). Never ends because of the network."""
        self.load_model()
        plan = self.store.settings.get("plan")
        if plan and self.store.secret("key"):
            self.apply(plan)
        next_beat = 0.0
        wait = 1.0
        while not self._stop_now.is_set():
            cloud = self._connect()
            if not cloud:
                self._changed.wait(2)
                self._changed.clear()
                continue
            try:
                if self._resend_list:
                    self._send_list(cloud)
                    next_beat = 0
                if time.monotonic() >= next_beat:
                    self._beat(cloud)
                    self._renew_key(cloud)
                    next_beat = time.monotonic() + self.heartbeat_s
                while self._flush(cloud) and not self._stop_now.is_set():
                    pass
                self.connection = "Connected."
                wait = 1.0
                pause = 1.0
            except CloudError as e:
                self.connection = str(e)
                if e.status == 401:
                    # Turned off or replaced in RealPass. Stop looking at once.
                    log.error("RealPass no longer accepts this gateway. All cameras are switched off here.")
                    self.stop_looking()
                    self.store.change(plan=None)
                    self.connection = "RealPass no longer accepts this gateway. Sign it up again with a new code."
                    pause, next_beat = 60.0, 0.0
                else:
                    if e.status:
                        log.warning("RealPass answered %s: %s", e.status, e)
                    wait = min(60.0, wait * 2)
                    pause = max(e.retry_after or 0, wait * random.uniform(0.7, 1.3))  # noqa: S311
            except Exception:
                log.exception("Unexpected trouble while talking to RealPass")
                pause = 10.0
            self._changed.wait(pause)
            self._changed.clear()
        self.stop_looking()
        cloud = self._connect()
        if cloud:
            try:
                self._flush(cloud)
            except CloudError:
                pass
        self.outbox.close()

    def stop(self) -> None:
        self._stop_now.set()
        self._changed.set()


def clean_camera(o: dict[str, Any]) -> dict[str, Any]:
    """Checks what somebody typed in for a camera."""
    name = check_name(o.get("name"), "the camera")
    source = o.get("source")
    if source not in ("onvif", "rtsp", "dvr", "encoder", "synthetic"):
        raise ValueError("Choose what kind of camera it is.")
    out: dict[str, Any] = {"name": name, "source": source, "details": {}}
    if source != "synthetic":
        out |= {"host": check_host(str(o.get("host", ""))), "port": check_port(o.get("port", 554)), "path": check_path(str(o.get("path", "/")))}
        if o.get("onvif_port"):
            out["onvif_port"] = check_port(o["onvif_port"])
    return out
