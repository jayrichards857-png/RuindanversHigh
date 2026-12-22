"""The gateway's connection to RealPass. HTTPS only, and only to the address it was signed up with."""

from __future__ import annotations

import http.client
import json
import ssl
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlsplit

from . import __version__
from .clock import Clock, iso, parse_iso
from .log import hide

SCHEMA = "1.0"
MOST_BYTES = 4_000_000


class CloudError(Exception):
    """status 0: no answer at all."""

    def __init__(self, status: int, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def check_server(url: str) -> str:
    """https://school.example. Plain http only for a server on this same computer, for trying things out."""
    u = urlsplit(url.strip().rstrip("/"))
    here = u.hostname in ("localhost", "127.0.0.1", "::1")
    if u.scheme != "https" and not (u.scheme == "http" and here):
        raise ValueError("The server's address must start with https://")
    if not u.hostname or u.username or u.password or u.path or u.query or u.fragment:
        raise ValueError("Give only the server's address, like https://realpass.example")
    return f"{u.scheme}://{u.netloc}"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address."""

    def redirect_request(self, *_: Any) -> None:
        return None


class Cloud:
    def __init__(self, server: str, key: str | None, clock: Clock, timeout: float = 15):
        self.server = check_server(server)
        self.key = key
        self.clock = clock
        self.timeout = timeout
        self._open = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def call(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        # The address was checked in check_server and can't be changed by an answer.
        req = urllib.request.Request(self.server + path, method="GET" if body is None else "POST", data=None if body is None else json.dumps(body, allow_nan=False).encode())  # noqa: S310
        req.add_header("content-type", "application/json")
        req.add_header("user-agent", f"realpass-edge/{__version__}")
        if self.key:
            req.add_header("authorization", f"Bearer {self.key}")
        sent = self.clock.steady()
        try:
            with self._open.open(req, timeout=self.timeout) as res:
                raw = res.read(MOST_BYTES)
        except urllib.error.HTTPError as e:
            with e:
                try:
                    said = json.loads(e.read(20_000)).get("error", "")
                except (ValueError, AttributeError, OSError, http.client.HTTPException):
                    said = ""
            wait = e.headers.get("retry-after", "")
            raise CloudError(e.code, str(said) or f"The server answered {e.code}", float(wait) if wait.isdigit() else None) from None
        except (OSError, http.client.HTTPException) as e:
            raise CloudError(0, f"No connection to the server ({type(e).__name__})") from None
        received = self.clock.steady()
        try:
            data = json.loads(raw)
        except ValueError:
            raise CloudError(0, "The answer was not from RealPass. Something in between may have changed it.") from None
        if isinstance(data, dict) and isinstance(data.get("server_time"), str):
            self.clock.sync(parse_iso(data["server_time"]), sent, received)
        return data

    def message(self, **more: Any) -> dict[str, Any]:
        return {"schema_version": SCHEMA, "sent_at": iso(self.clock.now()), **more}

    def enroll(self, code: str) -> dict[str, Any]:
        self.key = None
        got = self.call("/api/edge/enroll", {"code": code.strip()})
        hide(got["key"])
        return got

    def new_key(self) -> str:
        key = self.call("/api/edge/key", {})["key"]
        hide(key)
        return key
