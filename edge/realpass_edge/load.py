"""How busy this computer is. Linux only; what can't be read is left out."""

from __future__ import annotations

import platform
import shutil
from pathlib import Path


def _read(path: str) -> str:
    try:
        return Path(path).read_text("utf-8", "replace").strip("\0\n ")
    except OSError:
        return ""


class Load:
    def __init__(self, folder: Path):
        self._folder = folder
        self._last = self._cpu()

    @staticmethod
    def _cpu() -> tuple[int, int]:
        parts = [int(v) for v in _read("/proc/stat").split("\n")[0].split()[1:9] if v.isdigit()]
        return (sum(parts), parts[3] + parts[4]) if len(parts) >= 5 else (0, 0)

    def now(self) -> dict[str, float]:
        out: dict[str, float] = {}
        total, idle = self._cpu()
        if total > self._last[0]:
            out["cpu_pct"] = round(100 * (1 - (idle - self._last[1]) / (total - self._last[0])), 1)
        self._last = (total, idle)
        mem = {line.split(":")[0]: int(line.split()[1]) for line in _read("/proc/meminfo").split("\n") if ":" in line and line.split()[1].isdigit()}
        if mem.get("MemTotal"):
            out["mem_pct"] = round(100 * (1 - mem.get("MemAvailable", 0) / mem["MemTotal"]), 1)
        # Jetson boards say here how busy the graphics part is, in tenths of a percent.
        for p in ("/sys/devices/gpu.0/load", "/sys/devices/platform/gpu.0/load"):
            if (v := _read(p)).isdigit():
                out["gpu_pct"] = min(100.0, int(v) / 10)
                break
        temps = [int(v) / 1000 for z in Path("/sys/class/thermal").glob("thermal_zone*/temp") if (v := _read(str(z))).lstrip("-").isdigit()]
        temps = [t for t in temps if -40 <= t <= 150]
        if temps:
            out["temp_c"] = round(max(temps), 1)
        out["disk_free_mb"] = shutil.disk_usage(self._folder).free // 1_000_000
        return {k: max(0.0, v) if k != "temp_c" else v for k, v in out.items()}


def hardware() -> str:
    """For example "NVIDIA Jetson Orin Nano" or "x86_64, 4 cores"."""
    import os

    board = _read("/proc/device-tree/model")
    text = board or f"{platform.machine()}, {os.cpu_count()} cores"
    return "".join(c for c in text if 32 <= ord(c) < 127 and c != "@")[:120]
