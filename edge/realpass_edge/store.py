"""
What the gateway keeps on disk: its settings, its secrets and the messages that
are still to be sent. There is no place for a picture here, and nothing in this
package writes one.

  settings.json   cameras (names, addresses, drawn areas), the server's address
  secrets.enc     camera passwords and the gateway's own key, encrypted
  secret.key      the key for that file, readable only by the gateway's user
  outbox.db       numbers waiting to be sent
  models/         models, see ai/registry.py
"""

from __future__ import annotations

import json
import os
import secrets
import threading
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from .log import hide


class StoreError(Exception):
    pass


def write_private(path: Path, data: bytes) -> None:
    """Replaces a file in one step, readable by the gateway's user only. A power cut leaves the old or the new one, never half."""
    tmp = path.with_name(f".{path.name}.{secrets.token_hex(4)}")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    folder = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


class Store:
    def __init__(self, folder: str | Path):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        self._lock = threading.RLock()
        self._settings: dict[str, Any] = self._read_settings()
        self._box = Fernet(self._key())
        self._secrets: dict[str, Any] = self._read_secrets()

    # ---------------------------------------------------------------- settings

    def _read_settings(self) -> dict[str, Any]:
        path = self.folder / "settings.json"
        if not path.exists():
            return {"version": 1, "server": "", "cameras": []}
        try:
            data = json.loads(path.read_text("utf-8"))
        except ValueError as e:
            raise StoreError(f"{path.name} can't be read. Restore it from a copy, or delete it and set the cameras up again.") from e
        if data.get("version") != 1:
            raise StoreError(f"{path.name} was written by another version of this program.")
        return data

    @property
    def settings(self) -> dict[str, Any]:
        with self._lock:
            return json.loads(json.dumps(self._settings))

    def change(self, **values: Any) -> None:
        with self._lock:
            new = {**self._settings, **values}
            write_private(self.folder / "settings.json", json.dumps(new, indent=2).encode())
            self._settings = new

    # ----------------------------------------------------------------- secrets

    def _key(self) -> bytes:
        given = os.environ.get("REALPASS_EDGE_SECRET_FILE")
        path = Path(given) if given else self.folder / "secret.key"
        if path.exists():
            return path.read_bytes().strip()
        if given:
            raise StoreError("REALPASS_EDGE_SECRET_FILE names a file that isn't there.")
        if (self.folder / "secrets.enc").exists():
            raise StoreError("secret.key is missing, so the saved passwords can't be read. Put it back, or delete secrets.enc and type the passwords in again.")
        key = Fernet.generate_key()
        write_private(path, key)
        return key

    def _read_secrets(self) -> dict[str, Any]:
        path = self.folder / "secrets.enc"
        if not path.exists():
            return {}
        try:
            data = json.loads(self._box.decrypt(path.read_bytes()))
        except InvalidToken as e:
            raise StoreError("secrets.enc doesn't belong to this secret.key.") from e
        for v in data.values():
            for text in v.values() if isinstance(v, dict) else [v]:
                hide(text if isinstance(text, str) else None)
        return data

    def secret(self, name: str) -> Any:
        with self._lock:
            return self._secrets.get(name)

    def keep_secret(self, name: str, value: Any) -> None:
        """None forgets it."""
        with self._lock:
            new = {k: v for k, v in self._secrets.items() if k != name}
            if value is not None:
                new[name] = value
                for text in value.values() if isinstance(value, dict) else [value]:
                    hide(text if isinstance(text, str) else None)
            write_private(self.folder / "secrets.enc", self._box.encrypt(json.dumps(new).encode()))
            self._secrets = new
