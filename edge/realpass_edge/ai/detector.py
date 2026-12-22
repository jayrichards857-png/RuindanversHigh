"""Where people are in a picture: boxes and how sure the model is. Nothing about what anyone looks like."""

from __future__ import annotations

import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from ..cameras.picture import Picture
from .registry import Manifest, ModelProblem, Registry
from .runtime import KINDS, RuntimeProblem, Session, open_best

Box = tuple[float, float, float, float]
"""Left, top, right, bottom, as fractions of the picture."""


@dataclass(frozen=True)
class Person:
    box: Box
    sure: float


class Detector(Protocol):
    name: str
    version: str
    runtime: str
    ms: float

    def find(self, p: Picture, least: float) -> list[Person]: ...


def bilinear(img: np.ndarray, width: int, height: int) -> np.ndarray:
    """
    Makes a picture smaller exactly the way RF-DETR was measured: bilinear, half
    pixel centres, no smoothing first. Other ways change how sure it is.
    """
    h, w = img.shape[:2]
    y = np.clip((np.arange(height) + 0.5) * h / height - 0.5, 0, h - 1)
    x = np.clip((np.arange(width) + 0.5) * w / width - 0.5, 0, w - 1)
    y0, x0 = np.floor(y).astype(int), np.floor(x).astype(int)
    y1, x1 = np.minimum(y0 + 1, h - 1), np.minimum(x0 + 1, w - 1)
    fy, fx = (y - y0).astype(np.float32)[:, None, None], (x - x0).astype(np.float32)[None, :, None]
    top, low = img[y0].astype(np.float32), img[y1].astype(np.float32)
    top = top[:, x0] * (1 - fx) + top[:, x1] * fx
    low = low[:, x0] * (1 - fx) + low[:, x1] * fx
    return top * (1 - fy) + low * fy


MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


class RfDetr:
    """RF-DETR in the shape its own export makes: input -> dets (centre x, centre y, width, height), labels (one score per class)."""

    def __init__(self, session: Session, m: Manifest):
        if "input" not in session.inputs or not {"dets", "labels"} <= set(session.outputs):
            raise ModelProblem("This file isn't an RF-DETR model: its inputs or outputs have other names.")
        shape = session.inputs["input"]
        if [s for s in shape[2:] if isinstance(s, int)] not in ([], [m.height, m.width]):
            raise ModelProblem(f"The model wants pictures of {shape[3]} x {shape[2]}, the manifest says {m.width} x {m.height}.")
        self._session = session
        self._m = m
        self.name, self.version, self.runtime, self.ms = m.name, m.version, session.kind.id, 0.0
        self.passed_over: list[str] = []
        """Faster ways that were tried first, and why they aren't used."""

    def raw(self, p: Picture) -> tuple[np.ndarray, np.ndarray]:
        """Every box the model has an opinion on, and its score for "a person", as it comes out of the model."""
        small = bilinear(p.rgb(p.width, p.height), self._m.width, self._m.height)
        batch = ((small / 255 - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
        dets, labels = self._session.run({"input": batch}, ["dets", "labels"])
        boxes, scores = dets[0], labels[0]
        if scores.shape[1] <= self._m.person_class:
            raise ModelProblem("person_class isn't a class of this model.")
        return boxes, scores[:, self._m.person_class].astype(np.float64)

    def find(self, p: Picture, least: float) -> list[Person]:
        began = time.perf_counter()
        boxes, scores = self.raw(p)
        sure = 1 / (1 + np.exp(-np.clip(scores, -50, 50)))
        out = []
        for i in np.flatnonzero(sure >= least):
            cx, cy, w, h = (float(v) for v in boxes[i])
            if np.isfinite([cx, cy, w, h]).all() and w > 0 and h > 0:
                out.append(Person((max(0.0, cx - w / 2), max(0.0, cy - h / 2), min(1.0, cx + w / 2), min(1.0, cy + h / 2)), float(sure[i])))
        ms = (time.perf_counter() - began) * 1000
        self.ms = ms if not self.ms else 0.9 * self.ms + 0.1 * ms
        return without_copies(out)


def without_copies(people: list[Person], most: float = 0.65) -> list[Person]:
    """Two boxes that nearly cover each other are one person."""
    kept: list[Person] = []
    for p in sorted(people, key=lambda p: -p.sure):
        if all(overlap(p.box, k.box) < most for k in kept):
            kept.append(p)
    return kept


def overlap(a: Box, b: Box) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    both = w * h
    return both / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both)


class FigureFinder:
    """Finds the light figures that the made-up camera draws. No use on real pictures, so it never gets any."""

    name, version, runtime, ms = "drawn-figures", "1", "cpu", 0.0

    def find(self, p: Picture, least: float) -> list[Person]:
        g = p.gray(p.width, p.height) > 200
        # Columns with figures, then rows inside each. Figures in front of each other count as one: that happens with real people too.
        out = []
        for x0, x1 in _runs(g.any(axis=0)):
            for y0, y1 in _runs(g[:, x0:x1].any(axis=1)):
                if (x1 - x0) * (y1 - y0) >= 12:
                    out.append(Person((x0 / p.width, y0 / p.height, x1 / p.width, y1 / p.height), 0.95))
        return out


def _runs(on: np.ndarray) -> list[tuple[int, int]]:
    edges = np.flatnonzero(np.diff(np.concatenate(([0], on.astype(np.int8), [0]))))
    return list(zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True))


def load(registry: Registry, prefer: str = "") -> tuple[Detector | None, str]:
    """The chosen model, tried once. Or why there is none that works."""
    try:
        m = registry.active()
        if not m:
            return None, "No model was chosen on this gateway."
        return try_model(registry, m, prefer), ""
    except (ModelProblem, RuntimeProblem) as e:
        return None, str(e)


MOST_OFF = 0.2
"""
How far the scores may be from the processor's, on average. Measured with RF-DETR
Nano: up to 0.04 in half precision with the right people found, 0.8 and more with
an OpenVINO that finds one in four.
"""


def off_by(a: RfDetr, b: RfDetr) -> float:
    """
    How different two ways of running one model are. Pictures of people aren't
    needed: a wrong engine is wrong about everything. In order of size, because
    boxes the model doesn't care about change places.
    """
    blocks = np.random.default_rng(1).integers(0, 255, (9, 16, 3), np.uint8).repeat(40, 0).repeat(40, 1)
    worst = 0.0
    for img in (blocks, np.full((360, 640, 3), 90, np.uint8)):
        (boxes, scores), (boxes2, scores2) = a.raw(Picture.of(img, 0)), b.raw(Picture.of(img, 0))
        apart = max(float(np.abs(np.sort(scores) - np.sort(scores2)).mean()), 10 * float(np.abs(np.sort(boxes, 0) - np.sort(boxes2, 0)).mean()))
        worst = max(worst, apart if np.isfinite(apart) else float("inf"))
    return worst


def on_processor(registry: Registry, m: Manifest) -> RfDetr:
    return RfDetr(Session(registry.verified(m), next(k for k in KINDS if k.id == "cpu"), registry.folder), m)


def try_model(registry: Registry, m: Manifest, prefer: str = "") -> Detector:
    def check(s: Session) -> None:
        off = off_by(RfDetr(s, m), on_processor(registry, m))
        if off > MOST_OFF:
            raise RuntimeProblem(f"{s.kind.label} gives other answers than the processor with this model (off by {off:.2f}, at most {MOST_OFF} is accepted). It isn't used.")

    session, problems = open_best(registry.verified(m), registry.folder / ".engines" / m.name / m.version, list(m.runtimes), prefer, check)
    d = RfDetr(session, m)
    d.passed_over = problems
    d.find(Picture.of(np.full((180, 320, 3), 90, np.uint8), 0), 0.5)
    d.ms = 0.0
    return d


def drop_engines(folder: Path) -> None:
    """Engines built for a graphics card can be built again."""
    import shutil

    shutil.rmtree(folder / ".engines", ignore_errors=True)
