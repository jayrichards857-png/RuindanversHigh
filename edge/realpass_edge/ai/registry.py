"""
The models this gateway may use. RealPass ships none: which one a school uses is
a choice with a licence and a measured accuracy behind it.

A model is a folder models/<name>/<version>/ with the model file and a
manifest.json. It is used only when the file is exactly the one the manifest
describes, the licence is written down, and it ran here once without an error.
The one before stays, so going back takes one command.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..store import write_private

NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,40}$")
FORMATS = ("rf-detr",)
RUNTIMES = ("tensorrt", "cuda", "openvino", "cpu")
FIELDS = {"name", "version", "file", "sha256", "licence", "source", "format", "input", "person_class", "runtimes", "measured", "note"}


class ModelProblem(Exception):
    pass


@dataclass(frozen=True)
class Manifest:
    name: str
    version: str
    file: str
    sha256: str
    licence: str
    source: str
    format: str
    width: int
    height: int
    person_class: int
    runtimes: tuple[str, ...]
    measured: dict[str, Any] | None
    """How accurate it was, and where that was measured. None = nobody measured it, and the status says so."""


def read_manifest(data: Any) -> Manifest:
    def text(key: str, most: int = 200) -> str:
        v = data.get(key)
        if not isinstance(v, str) or not v.strip() or len(v) > most:
            raise ModelProblem(f"The manifest needs {key}.")
        return v.strip()

    if not isinstance(data, dict):
        raise ModelProblem("The manifest must be an object.")
    unknown = set(data) - FIELDS
    if unknown:
        raise ModelProblem(f"The manifest has a field nobody knows: {sorted(unknown)[0]}")
    name, version, file, sha = text("name", 41), text("version", 41), text("file", 100), text("sha256", 64)
    if not NAME.match(name) or not NAME.match(version):
        raise ModelProblem("Name and version may have small letters, numbers, dots and dashes.")
    if "/" in file or "\\" in file or file.startswith("."):
        raise ModelProblem("file must be a plain file name.")
    if not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise ModelProblem("sha256 must be 64 characters, 0-9 and a-f.")
    if data.get("format") not in FORMATS:
        raise ModelProblem(f"format must be one of: {', '.join(FORMATS)}")
    size = data.get("input")
    if not isinstance(size, dict) or not all(isinstance(size.get(k), int) and 64 <= size[k] <= 2048 for k in ("width", "height")):
        raise ModelProblem("input must give width and height.")
    person = data.get("person_class")
    if isinstance(person, bool) or not isinstance(person, int) or not 0 <= person < 1000:
        raise ModelProblem("person_class must be the number of the class for people.")
    runtimes = data.get("runtimes", list(RUNTIMES))
    if not isinstance(runtimes, list) or not runtimes or not set(runtimes) <= set(RUNTIMES):
        raise ModelProblem(f"runtimes must be from: {', '.join(RUNTIMES)}")
    measured = data.get("measured")
    if measured is not None and not isinstance(measured, dict):
        raise ModelProblem("measured must be an object, or left out.")
    return Manifest(name, version, file, sha, text("licence"), text("source"), data["format"], size["width"], size["height"], person, tuple(runtimes), measured)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


class Registry:
    def __init__(self, folder: Path):
        self.folder = folder
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        self._active = folder / "active.json"

    def _choice(self) -> dict[str, Any]:
        try:
            return json.loads(self._active.read_text("utf-8"))
        except (FileNotFoundError, ValueError):
            return {}

    def all(self) -> list[Manifest]:
        out = []
        for path in sorted(self.folder.glob("*/*/manifest.json")):
            try:
                m = read_manifest(json.loads(path.read_text("utf-8")))
            except (ModelProblem, ValueError):
                continue
            if path.parent == self.folder / m.name / m.version:
                out.append(m)
        return out

    def path(self, m: Manifest) -> Path:
        return self.folder / m.name / m.version / m.file

    def add(self, model: Path, manifest: Path) -> Manifest:
        try:
            m = read_manifest(json.loads(manifest.read_text("utf-8")))
        except ValueError as e:
            raise ModelProblem("The manifest isn't valid JSON.") from e
        if sha256(model) != m.sha256:
            raise ModelProblem("This isn't the file the manifest describes: its SHA-256 is different.")
        target = self.folder / m.name / m.version
        if target.exists():
            raise ModelProblem(f"{m.name} {m.version} is already here. A changed model needs a new version.")
        tmp = target.with_name(f".{m.version}.new")
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir(parents=True, mode=0o700)
        shutil.copyfile(model, tmp / m.file)
        shutil.copyfile(manifest, tmp / "manifest.json")
        tmp.rename(target)
        return m

    def find(self, name: str, version: str) -> Manifest:
        for m in self.all():
            if (m.name, m.version) == (name, version):
                return m
        raise ModelProblem(f"There is no model {name} {version} here.")

    def active(self) -> Manifest | None:
        c = self._choice().get("now")
        return self.find(*c) if c else None

    def use(self, m: Manifest) -> None:
        now = self._choice().get("now")
        new = [m.name, m.version]
        if now != new:
            write_private(self._active, json.dumps({"now": new, "before": now}).encode())

    def back(self) -> Manifest:
        before = self._choice().get("before")
        if not before:
            raise ModelProblem("There is no earlier model to go back to.")
        m = self.find(*before)
        self.use(m)
        return m

    def verified(self, m: Manifest) -> Path:
        """The file, after checking again that nobody changed it."""
        path = self.path(m)
        if not path.exists() or sha256(path) != m.sha256:
            raise ModelProblem(f"The file of {m.name} {m.version} was changed or is damaged. It isn't used.")
        return path
