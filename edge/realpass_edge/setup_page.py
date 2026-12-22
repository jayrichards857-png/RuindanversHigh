"""
The gateway's own setup page, for whoever installs it. It is the only place
where camera addresses and passwords are typed in, and where areas are drawn.

  - A password, a few tries, and a session that ends by itself.
  - Only reachable on this computer, or over HTTPS inside the school's network.
  - For drawing, one still picture at a time. It is taken when somebody asks,
    goes from memory to the browser, and is never saved here, sent to RealPass
    or kept by the browser. It can't be used to watch a camera: a next one can
    only be asked for after a few seconds, and it doesn't renew itself.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import ssl
import threading
import time
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .cameras import onvif, recorder
from .cameras.address import NOT_LOCAL, check_host, check_port, stream_url
from .cameras.onvif import OnvifError
from .cameras.reader import look_once
from .cameras.synthetic import DEMO
from .cloud import CloudError
from .gateway import Gateway, clean_camera
from .log import log
from .places import REFUSED, sounds_private
from .store import Store, write_private

SESSION_S = 30 * 60
STILL_EVERY_S = 5
MOST_BODY = 100_000


class Refused(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- the password


def _scramble(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)


def set_password(store: Store, password: str) -> None:
    if len(password) < 12:
        raise ValueError("The password needs at least 12 characters.")
    salt = secrets.token_bytes(16)
    store.change(page_password={"salt": base64.b64encode(salt).decode(), "hash": base64.b64encode(_scramble(password, salt)).decode()})


def right_password(store: Store, password: str) -> bool:
    saved = store.settings.get("page_password")
    if not saved:
        return False
    return hmac.compare_digest(_scramble(password[:200], base64.b64decode(saved["salt"])), base64.b64decode(saved["hash"]))


# --------------------------------------------------------------- what it can do


class Page:
    def __init__(self, gateway: Gateway):
        self.g = gateway
        self._sessions: dict[str, float] = {}
        self._tries: dict[str, list[float]] = {}
        self._still_at = 0.0
        self._lock = threading.Lock()
        self._busy = threading.BoundedSemaphore(2)
        self._tally: dict[str, dict[str, Any]] = {}

    # ----- signing in

    def sign_in(self, who: str, password: str) -> str:
        now = time.monotonic()
        with self._lock:
            tries = [t for t in self._tries.get(who, []) if now - t < 300]
            everyone = [t for v in self._tries.values() for t in v if now - t < 300]
            if len(tries) >= 5 or len(everyone) >= 30:
                raise Refused(429, "Too many tries. Wait five minutes.")
            # Counted before the slow check, so that many at once don't get through.
            self._tries[who] = [*tries, now]
        if not right_password(self.g.store, password):
            raise Refused(401, "That isn't the password. It is set on the gateway with: realpass-edge password")
        with self._lock:
            self._tries.pop(who, None)
            token = secrets.token_urlsafe(32)
            self._sessions = {t: end for t, end in self._sessions.items() if end > now}
            self._sessions[token] = now + SESSION_S
        return token

    def signed_in(self, token: str) -> bool:
        now = time.monotonic()
        with self._lock:
            if self._sessions.get(token, 0) <= now:
                return False
            self._sessions[token] = now + SESSION_S
            return True

    def sign_out(self, token: str) -> None:
        with self._lock:
            self._sessions.pop(token, None)

    # ----- questions and orders

    def status(self) -> dict[str, Any]:
        g = self.g
        ids = g.store.settings.get("ids", {})
        workers = dict(g.workers)
        cams = []
        for c in g.cameras():
            w = workers.get(c["key"])
            secret = g.store.secret(f"camera:{c['key']}") or {}
            cams.append(
                {
                    **{k: c.get(k) for k in ("key", "name", "source", "host", "port", "path", "onvif_port", "details", "zones")},
                    "user": secret.get("user", ""),
                    "has_password": bool(secret.get("password")),
                    "known": c["key"] in ids,
                    "in_use": w is not None,
                    "status": (w.status if w else None) or ("answers" if g._reachable.get(c["key"]) else "not checked"),
                    "problem": w.reader.health().problem if w else "",
                    "people": w.numbers.last_people if w else None,
                    "fps": w.numbers.fps if w else None,
                }
            )
        d = g.detector
        return {
            "name": g.store.settings.get("name", ""),
            "server": g.store.settings.get("server", ""),
            "connection": g.connection,
            "mode": g.mode,
            "waiting": g.outbox.waiting(),
            "model": f"{d.name} {d.version} ({d.runtime})" if d else None,
            "model_problem": g.model_problem,
            "cameras": sorted(cams, key=lambda c: c["name"].lower()),
            "brands": {k: b.name for k, b in recorder.BRANDS.items()},
        }

    def sign_up(self, o: dict[str, Any]) -> dict[str, Any]:
        return {"name": self.g.sign_up(str(o.get("server", "")), str(o.get("code", "")))}

    def discover(self, _: dict[str, Any]) -> dict[str, Any]:
        return {"found": [{"host": f.host, "onvif_port": f.port, "name": f.name, "hardware": f.hardware, "profiles": f.profiles} for f in onvif.discover()]}

    def _typed(self, o: dict[str, Any]) -> tuple[str, str]:
        """User name and password: the ones just typed in, or the saved ones when the password box was left alone."""
        user, password = str(o.get("user", ""))[:100], o.get("password")
        if password is None and o.get("key"):
            old = self.g.camera(str(o["key"]))
            # A saved password only goes to the address it was saved for.
            if (old.get("host"), old.get("port")) != (o.get("host"), o.get("port")):
                raise ValueError("The address changed. Type the password again.")
            return user, (self.g.store.secret(f"camera:{o['key']}") or {}).get("password", "")
        return user, str(password or "")[:200]

    def ask_camera(self, o: dict[str, Any]) -> dict[str, Any]:
        """What an ONVIF camera is and which streams it has. The smallest one that is good enough comes first."""
        user, password = self._typed(o)
        cam = onvif.Camera(str(o.get("host", "")), check_port(o.get("onvif_port", 80)), user, password)
        about = cam.about()
        streams = []
        for p in cam.profiles():
            try:
                port, path = cam.stream(p)
            except OnvifError:
                continue
            streams.append({"name": p.name, "width": p.width, "height": p.height, "fps": p.fps, "codec": p.codec, "port": port, "path": path})
        if not streams:
            raise OnvifError("The camera offers no stream that can be used.")
        streams.sort(key=lambda s: ((s["width"] or 0) < 640, (s["width"] or 0) * (s["height"] or 0)))
        return {"details": about, "streams": streams}

    def channel(self, o: dict[str, Any]) -> dict[str, Any]:
        return {"path": recorder.channel_path(str(o.get("brand")), o.get("channel"), o.get("small", True) is not False)}

    def save(self, o: dict[str, Any]) -> dict[str, Any]:
        """Saves a camera, but only after a picture arrived. Saving switches nothing on."""
        cam = clean_camera(o)
        if sounds_private(cam["name"]):
            raise ValueError(REFUSED)
        user, password = self._typed(o)
        details = o.get("details") if isinstance(o.get("details"), dict) else {}
        if cam["source"] == "synthetic":
            details = {"width": DEMO.size[0], "height": DEMO.size[1]}
        else:
            _, seen = self._look(stream_url(cam["host"], cam["port"], cam["path"], user, password))
            details = {**{k: details[k] for k in ("manufacturer", "model", "firmware", "protocols", "analytics") if details.get(k)}, **seen}
        cam["details"] = {"protocols": ["rtsp"], **details} if cam["source"] != "synthetic" else details
        cam["key"] = o.get("key")
        return {"key": self.g.save_camera(cam, user, password)}

    def remove(self, o: dict[str, Any]) -> dict[str, Any]:
        self.g.remove_camera(str(o.get("key")))
        return {}

    def _look(self, url: str) -> tuple[Any, dict[str, Any]]:
        if not self._busy.acquire(timeout=20):
            raise Refused(429, "Other cameras are being checked. Try again in a moment.")
        try:
            return look_once(url, self.g.clock.steady)
        except ConnectionError as e:
            raise ValueError(str(e)) from None
        finally:
            self._busy.release()

    def still(self, o: dict[str, Any]) -> bytes:
        """One picture, for drawing. Straight from memory into the answer."""
        cam = self.g.camera(str(o.get("key")))
        with self._lock:
            now = time.monotonic()
            if now - self._still_at < STILL_EVERY_S:
                raise Refused(429, "Wait a few seconds before the next picture. This page isn't for watching a camera.")
            self._still_at = now
        if cam["source"] == "synthetic":
            from .cameras.picture import Picture

            return Picture.of(DEMO.draw(5), 0).jpeg()
        return self._look(self.g.url(cam))[0].jpeg()

    def draw(self, o: dict[str, Any]) -> dict[str, Any]:
        # A copy: the gateway compares with the old one to see what changed.
        cam = dict(self.g.camera(str(o.get("key"))))
        zones = o.get("zones")
        if not isinstance(zones, list) or len(zones) > 16:
            raise ValueError("Up to 16 areas and lines per camera.")
        cam["zones"] = [clean_zone(z) for z in zones]
        if len({z["key"] for z in cam["zones"]}) != len(zones):
            raise ValueError("Two areas have the same key.")
        s = self.g.store.secret(f"camera:{cam['key']}") or {}
        self.g.save_camera(cam, s.get("user", ""), s.get("password", ""))
        return {}

    # ----- comparing with a person's own count

    def compare(self, o: dict[str, Any]) -> dict[str, Any]:
        """
        Someone stands there and counts, the gateway counts too. That says how
        good it is at this school, without recording anything. Only the two
        numbers are kept.
        """
        key, zone = str(o.get("key")), str(o.get("zone"))
        w = self.g.workers.get(key)
        work = next((z for z in w.numbers.zones if z.name == zone), None) if w else None
        if not work:
            raise ValueError("Switch the camera on in RealPass first (test mode is best).")
        spot = f"{key}|{zone}"
        if o.get("do") == "start":
            work.totals = {"entry": 0, "exit": 0}
            self._tally[spot] = {"began": time.monotonic(), "pairs": []}
            return {"running": True}
        t = self._tally.get(spot)
        if not t:
            raise ValueError("Start first.")
        if work.plan["shape"] == "area":
            seen = o.get("people")
            if isinstance(seen, bool) or not isinstance(seen, int) or not 0 <= seen <= 2000:
                raise ValueError("Type how many people you see there right now.")
            t["pairs"].append((seen, work.area.count if work.area else 0))
        else:
            for k in ("in", "out"):
                if isinstance(o.get(k), bool) or not isinstance(o.get(k), int) or not 0 <= o[k] <= 10_000:
                    raise ValueError("Type how many went in and how many came out.")
            t["pairs"] = [(o["in"], work.totals["entry"]), (o["out"], work.totals["exit"])]
        pairs = t["pairs"]
        people = sum(a for a, _ in pairs)
        off = sum(abs(a - b) for a, b in pairs)
        got = {"when": datetime.now(timezone.utc).isoformat(timespec="seconds"), "camera": key, "zone": zone, "minutes": round((time.monotonic() - t["began"]) / 60, 1), "yours": people, "difference": off, "times": len(pairs)}
        if o.get("do") == "finish":
            self.g.store.change(compared=[*self.g.store.settings.get("compared", []), got][-200:])
            del self._tally[spot]
        return {**got, "percent": round(100 * off / people) if people else None}


KEY = re.compile(r"^[A-Za-z0-9_-]{1,60}$")
HOURS = re.compile(r"^(|always|([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d)$")


def clean_zone(z: Any) -> dict[str, Any]:
    if not isinstance(z, dict):
        raise ValueError("An area is missing something.")
    name = str(z.get("name", "")).strip()[:60]
    if not name:
        raise ValueError("Give every area and line a name.")
    if sounds_private(name):
        raise ValueError(REFUSED)
    if z.get("shape") not in ("area", "line") or z.get("run_on", "gateway") not in ("gateway", "camera"):
        raise ValueError("An area is missing something.")
    key = z.get("key") or f"z-{secrets.token_hex(4)}"
    if not isinstance(key, str) or not KEY.match(key):
        raise ValueError("An area is missing something.")
    out: dict[str, Any] = {"key": key, "name": name, "shape": z["shape"], "run_on": z.get("run_on", "gateway"), "points": []}
    if out["run_on"] == "camera":
        rules = {k: str(z.get(k, "")).strip()[:60] for k in ("rule_in", "rule_out", "rule_count")}
        if not any(rules.values()):
            raise ValueError("Say which rule in the camera gives the number.")
        return {**out, **{k: v for k, v in rules.items() if v}}
    points = z.get("points")
    fine = isinstance(points, list) and all(isinstance(p, list) and len(p) == 2 and all(isinstance(v, int | float) and not isinstance(v, bool) and 0 <= v <= 1 for v in p) for p in points)
    if not fine or not (len(points) == 2 if z["shape"] == "line" else 3 <= len(points) <= 20):
        raise ValueError("A line needs two points, an area 3 to 20.")
    out["points"] = [[round(float(x), 4), round(float(y), 4)] for x, y in points]
    closed = str(z.get("closed", ""))
    if not HOURS.match(closed):
        raise ValueError("Closed hours look like 18:00-06:30.")
    if closed:
        out["closed"] = closed
    return out


# -------------------------------------------------------------------- the server

HTML = Path(__file__).with_name("setup_page.html")
ORDERS = {"sign-up", "discover", "ask-camera", "channel", "save", "remove", "draw", "compare"}


def make_handler(page: Page, secure: bool) -> type[BaseHTTPRequestHandler]:
    cookie_name = "__Host-setup" if secure else "setup"

    class Handler(BaseHTTPRequestHandler):
        server_version = "RealPass"
        sys_version = ""
        protocol_version = "HTTP/1.1"
        timeout = 30

        def log_message(self, *_: Any) -> None:
            pass

        def _send(self, status: int, body: bytes, kind: str = "application/json", more: dict[str, str] | None = None) -> None:
            self.send_response(status)
            nonce = getattr(self, "_nonce", "")
            head = {
                "content-type": kind,
                "content-length": str(len(body)),
                "cache-control": "no-store",
                "x-content-type-options": "nosniff",
                "x-frame-options": "DENY",
                "referrer-policy": "no-referrer",
                "cross-origin-resource-policy": "same-origin",
                "content-security-policy": f"default-src 'none'; img-src blob:; connect-src 'self'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
                **(more or {}),
            }
            for k, v in head.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, data: Any, more: dict[str, str] | None = None) -> None:
            self._send(status, json.dumps(data).encode(), more=more)

        def _token(self) -> str:
            try:
                got = SimpleCookie(self.headers.get("cookie", "")).get(cookie_name)
            except Exception:
                return ""
            return got.value if got else ""

        def _check_name(self) -> None:
            """Only by number or as localhost. Otherwise a website could point its own name at this page."""
            name = re.sub(r":\d+$", "", self.headers.get("host", "")).strip("[]")
            if name == "localhost":
                return
            try:
                ipaddress.ip_address(name)
            except ValueError:
                raise Refused(421, "Open this page with the gateway's IP address.") from None

        def do_GET(self) -> None:
            try:
                self._check_name()
                if self.path == "/":
                    self._nonce = secrets.token_urlsafe(16)
                    self._send(200, HTML.read_bytes().replace(b"NONCE", self._nonce.encode()), "text/html; charset=utf-8")
                elif self.path == "/api/status":
                    if not page.signed_in(self._token()):
                        raise Refused(401, "Sign in first.")
                    self._json(200, page.status())
                else:
                    raise Refused(404, "There is nothing here.")
            except Refused as e:
                self._json(e.status, {"error": str(e)})

        def do_POST(self) -> None:
            try:
                size = int(self.headers.get("content-length", "0") or 0)
                if size > MOST_BODY or size < 0:
                    self.close_connection = True
                    raise Refused(413, "That is too much.")
                raw = self.rfile.read(size)
                self._check_name()
                # A page of another website can't add this without being asked for permission first.
                if self.headers.get("x-realpass-setup") != "1":
                    raise Refused(403, "Only the setup page can do this.")
                try:
                    o = json.loads(raw or b"{}")
                except ValueError:
                    raise Refused(400, "That can't be read.") from None
                if not isinstance(o, dict):
                    raise Refused(400, "That can't be read.")
                name = self.path.removeprefix("/api/")
                if name == "sign-in":
                    token = page.sign_in(self.client_address[0], str(o.get("password", "")))
                    return self._json(200, {}, {"set-cookie": f"{cookie_name}={token}; Path=/; HttpOnly; SameSite=Strict{'; Secure' if secure else ''}"})
                if not page.signed_in(self._token()):
                    raise Refused(401, "Sign in first.")
                if name == "sign-out":
                    page.sign_out(self._token())
                    return self._json(200, {})
                if name == "still":
                    return self._send(200, page.still(o), "image/jpeg")
                if name not in ORDERS:
                    raise Refused(404, "There is nothing here.")
                self._json(200, getattr(page, name.replace("-", "_"))(o))
            except Refused as e:
                self._json(e.status, {"error": str(e)})
            except CloudError as e:
                self._json(502, {"error": str(e)})
            except KeyError as e:
                self._json(404, {"error": str(e.args[0])})
            except (ValueError, OnvifError) as e:
                self._json(400, {"error": str(e)})
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                log.exception("The setup page had a problem")
                self._json(500, {"error": "Something went wrong. The gateway's log says more."})

    return Handler


def certificate(folder: Path, host: str) -> tuple[Path, str]:
    """A certificate the gateway makes for itself. Browsers warn about it; compare the fingerprint once."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    path = folder / "setup-page.pem"
    if path.exists():
        cert = x509.load_pem_x509_certificate(path.read_bytes().split(b"-----END PRIVATE KEY-----\n")[1])
        names = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        if cert.not_valid_after_utc > datetime.now(timezone.utc) + timedelta(days=7) and ipaddress.ip_address(host) in names.get_values_for_type(x509.IPAddress):
            return path, cert.fingerprint(hashes.SHA256()).hex(":").upper()
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "RealPass gateway")])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(host))]), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()) + cert.public_bytes(serialization.Encoding.PEM)
    write_private(path, pem)
    return path, cert.fingerprint(hashes.SHA256()).hex(":").upper()


def serve(gateway: Gateway, host: str = "127.0.0.1", port: int = 8480) -> tuple[ThreadingHTTPServer, str]:
    """Starts the page. On this computer only, unless an address inside the school's network is given. Then with HTTPS."""
    ip = ipaddress.ip_address(host)
    secure = not ip.is_loopback
    if secure:
        try:
            check_host(host)
        except ValueError:
            raise ValueError(NOT_LOCAL.replace("the camera's own", "this gateway's own")) from None
    server = ThreadingHTTPServer((host, port), make_handler(Page(gateway), secure))
    server.daemon_threads = True
    said = f"http://{host}:{server.server_port}"
    if secure:
        pem, fingerprint = certificate(gateway.store.folder, host)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(pem)
        server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        said = f"https://{host}:{server.server_port} (certificate fingerprint {fingerprint})"
    threading.Thread(target=server.serve_forever, name="setup-page", daemon=True).start()
    return server, said
