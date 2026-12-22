"""Logging that can't give away a camera's address, user name or password."""

from __future__ import annotations

import logging
import re

_SECRETS: set[str] = set()
_URL = re.compile(r"\b(rtsps?|https?)://\S+", re.I)
_CLOUD = re.compile(r"\brp[de]_[A-Za-z0-9_-]+")
_IP = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")


def hide(secret: str | None) -> None:
    """Never let this text into a log line, whatever writes it."""
    if secret and len(secret) >= 4:
        _SECRETS.add(secret)


def clean(text: str) -> str:
    for s in sorted(_SECRETS, key=len, reverse=True):
        text = text.replace(s, "[hidden]")
    text = _CLOUD.sub("[key]", text)
    text = _URL.sub(lambda m: f"{m[1].lower()}://[address]", text)
    return _IP.sub("[address]", text)


class _Cleaner(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        # The finished line is cleaned, tracebacks included.
        return clean(super().format(record))


def setup(level: str = "INFO") -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(_Cleaner("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)


log = logging.getLogger("realpass")
