"""
Running a model on whatever this computer has. All of them go through ONNX
Runtime, so one model file works everywhere.

ONNX Runtime quietly uses the processor when a graphics card doesn't work. Here
that is checked, so the status never says "TensorRT" while the processor does
the work.

Something faster can also be wrong without an error: onnxruntime-openvino 1.24.1
finds one person in four with RF-DETR. So whoever opens a model passes a check
that compares its answers with the processor's.

DeepStream is not here. It replaces the whole video path, not only this step,
and can only be built and tried on a Jetson. See docs/hardware.md.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from ..log import log


@dataclass(frozen=True)
class Kind:
    id: str
    provider: str
    label: str


# Best first.
KINDS = (
    Kind("tensorrt", "TensorrtExecutionProvider", "TensorRT (NVIDIA)"),
    Kind("cuda", "CUDAExecutionProvider", "CUDA (NVIDIA)"),
    Kind("openvino", "OpenVINOExecutionProvider", "OpenVINO (Intel)"),
    Kind("cpu", "CPUExecutionProvider", "Processor"),
)


class RuntimeProblem(Exception):
    pass


def offered() -> list[Kind]:
    """What the installed ONNX Runtime was built for. Whether it works here is only known after trying."""
    try:
        import onnxruntime
    except ImportError:
        return []
    have = onnxruntime.get_available_providers()
    return [k for k in KINDS if k.provider in have]


def _options(kind: Kind, cache: Path) -> dict[str, Any]:
    if kind.id == "tensorrt":
        cache.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Building the engine takes minutes, so it is kept. It holds the model, no pictures.
        return {"trt_fp16_enable": True, "trt_engine_cache_enable": True, "trt_engine_cache_path": str(cache)}
    if kind.id == "openvino":
        return {"device_type": "CPU"}
    return {}


class Session:
    """A loaded model. One at a time runs, whichever camera asked."""

    def __init__(self, model: Path, kind: Kind, cache: Path, threads: int = 0):
        import onnxruntime as ort

        ort.set_default_logger_severity(4)
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        try:
            self._s = ort.InferenceSession(str(model), so, providers=[(kind.provider, _options(kind, cache))], enable_fallback=0)
        except Exception as e:  # ONNX Runtime raises many kinds
            raise RuntimeProblem(f"{kind.label} can't run this model on this computer ({type(e).__name__}).") from e
        used = self._s.get_providers()[0]
        if used != kind.provider:
            raise RuntimeProblem(f"{kind.label} is installed but doesn't work on this computer.")
        self.kind = kind
        self.inputs = {i.name: i.shape for i in self._s.get_inputs()}
        self.outputs = [o.name for o in self._s.get_outputs()]
        self._lock = threading.Lock()

    def run(self, inputs: dict[str, np.ndarray], outputs: list[str]) -> list[np.ndarray]:
        with self._lock:
            return self._s.run(outputs, inputs)


def open_best(model: Path, cache: Path, allowed: list[str], prefer: str = "", check: Callable[[Session], None] | None = None) -> tuple[Session, list[str]]:
    """The fastest one that works and passes the check, and why the better ones don't."""
    kinds = [k for k in offered() if k.id in allowed]
    if prefer:
        kinds.sort(key=lambda k: k.id != prefer)
    if not kinds:
        raise RuntimeProblem("ONNX Runtime isn't installed." if not offered() else "This model isn't meant for what this computer has.")
    problems: list[str] = []
    for k in kinds:
        try:
            s = Session(model, k, cache)
            if check and k.id != "cpu":
                check(s)
            return s, problems
        except RuntimeProblem as e:
            log.warning("%s", e)
            problems.append(str(e))
    raise RuntimeProblem(problems[-1])
