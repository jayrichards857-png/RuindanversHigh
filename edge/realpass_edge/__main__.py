"""The gateway's commands. `realpass-edge --help` lists them."""

from __future__ import annotations

import argparse
import getpass
import json
import os
import platform
import signal
import sys
import threading
import time
from pathlib import Path

from . import __version__, log
from .ai import detector as models
from .ai.registry import ModelProblem, Registry
from .ai.runtime import KINDS, RuntimeProblem, Session, offered
from .cloud import CloudError
from .store import Store, StoreError

FOLDER = "/var/lib/realpass-edge"


def run(store: Store, a: argparse.Namespace) -> int:
    from .gateway import Gateway
    from .setup_page import serve

    # Before any thread starts: only the last lines here wait for these. A signal that interrupts the work at a bad moment could leave it stuck.
    ends = {signal.SIGTERM, signal.SIGINT}
    signal.pthread_sigmask(signal.SIG_BLOCK, ends)
    g = Gateway(store, max(5, min(60, a.every)))
    if not a.no_page:
        if not store.settings.get("page_password"):
            print("The setup page is off until it has a password: realpass-edge password")
        else:
            _, where = serve(g, a.page_host, a.page_port)
            print(f"Setup page: {where}")
    work = threading.Thread(target=g.run, name="gateway")
    work.start()
    print(f"RealPass gateway {__version__} is running. Pictures are looked at in memory and never kept.")
    while work.is_alive() and not signal.sigtimedwait(ends, 1):
        pass
    asked = work.is_alive()
    g.stop()
    work.join(40)
    # Stopping by itself is trouble: say so, and whoever started this can start it again.
    return 0 if asked and not work.is_alive() else 1


def enroll(store: Store, a: argparse.Namespace) -> int:
    from .gateway import Gateway

    code = a.code or getpass.getpass("Sign-up code (not shown): ")
    print(f"Signed up as {Gateway(store).sign_up(a.server, code)}. It starts in test mode.")
    return 0


def password(store: Store, a: argparse.Namespace) -> int:
    from .setup_page import set_password

    first = getpass.getpass("New password for the setup page (12 characters or more): ")
    if getpass.getpass("Again: ") != first:
        print("The two are not the same.", file=sys.stderr)
        return 1
    set_password(store, first)
    print("Saved. Restart the gateway if the setup page was off.")
    return 0


def discover(store: Store, a: argparse.Namespace) -> int:
    from .cameras.onvif import discover as look

    found = look()
    for f in found:
        print(f"{f.host}:{f.port}  {f.name or f.hardware or 'camera'}  {', '.join(f.profiles)}")
    print(f"{len(found)} found. Nothing was added or switched on.")
    return 0


def model(store: Store, a: argparse.Namespace) -> int:
    r = Registry(store.folder / "models")
    if a.do == "add":
        m = r.add(Path(a.file), Path(a.manifest))
        print(f"Added {m.name} {m.version} ({m.licence}). Use it with: realpass-edge model use {m.name} {m.version}")
    elif a.do in ("use", "back"):
        before = r.active()
        m = r.find(a.name, a.version) if a.do == "use" else None
        if m:
            print(f"Trying {m.name} {m.version}…")
            models.try_model(r, m, store.settings.get("runtime", ""))
            r.use(m)
        else:
            m = r.back()
        print(f"{m.name} {m.version} is chosen{f' instead of {before.name} {before.version}' if before else ''}. Restart the gateway.")
        if not m.measured:
            print("Nobody wrote down how accurate it is, so its numbers count as medium at best. Compare it with your own count first.")
    else:
        now = r.active()
        for m in r.all():
            print(f"{'*' if now == m else ' '} {m.name} {m.version}  {m.licence}  {'measured' if m.measured else 'not measured'}")
        print("* = in use" if r.all() else "No models here. See docs/hardware.md.")
    return 0


def benchmark(store: Store, a: argparse.Namespace) -> int:
    """
    How many pictures a second this computer manages, and whether each way of
    running the model gives the same answers. Says nothing about how right they are.
    """
    import numpy as np

    from .cameras.picture import Picture

    r = Registry(store.folder / "models")
    m = r.active()
    if not m:
        raise ModelProblem("Choose a model first: realpass-edge model use NAME VERSION")
    p = Picture.of(np.random.default_rng(1).integers(0, 255, (720, 1280, 3), np.uint8), 0)
    path = r.verified(m)
    ways = [k for k in offered() if k.id in m.runtimes]
    plain = next(k for k in KINDS if k.id == "cpu")
    right = np.sort(models.RfDetr(Session(path, plain, r.folder), m).raw(p)[1])
    for k in ways:
        try:
            d = models.RfDetr(Session(path, k, r.folder / ".engines" / m.name / m.version), m)
        except RuntimeProblem as e:
            print(f"{k.label}: {e}")
            continue
        for _ in range(3):
            d.find(p, 0.5)
        times = []
        end = time.monotonic() + a.seconds
        while time.monotonic() < end or len(times) < 5:
            began = time.perf_counter()
            d.find(p, 0.5)
            times.append(time.perf_counter() - began)
        times.sort()
        print(f"{k.label}: {len(times) / sum(times):.1f} pictures a second, half of them within {times[len(times) // 2] * 1000:.0f} ms, 95% within {times[int(len(times) * 0.95)] * 1000:.0f} ms")
        if k.id != "cpu":
            off = float(np.abs(np.sort(d.raw(p)[1]) - right).max())
            print(f"  How sure it is differs from the processor's answer by up to {off:.3f}.{' That is a lot. Compare the numbers before you use it here.' if off > 0.05 else ''}")
    return 0


def doctor(store: Store, a: argparse.Namespace) -> int:
    import shutil

    import av

    from .clock import Clock
    from .cloud import Cloud
    from .load import hardware

    bad = 0

    def line(ok: bool | None, what: str, said: str) -> None:
        nonlocal bad
        bad += ok is False
        print(f"{'ok ' if ok else '-- ' if ok is None else 'BAD'} {what}: {said}")

    line(None, "Computer", f"{hardware()}, {platform.system()} {platform.release()}, Python {platform.python_version()}")
    tegra = Path("/etc/nv_tegra_release")
    if tegra.exists():
        line(None, "Jetson software", tegra.read_text("utf-8", "replace").split(",")[0].strip("# \n"))
    line("rtsp" in av.formats_available, "Reading camera streams", f"PyAV {av.__version__}")
    kinds = offered()
    line(bool(kinds), "ONNX Runtime", ", ".join(k.label for k in kinds) or f"not installed (one of: {', '.join(k.id for k in KINDS)})")
    det, problem = models.load(Registry(store.folder / "models"), store.settings.get("runtime", ""))
    line(det is not None, "Model for finding people", f"{det.name} {det.version}, runs on {det.runtime}" if det else problem)
    free = shutil.disk_usage(store.folder).free // 1_000_000
    line(free > 500, "Free disk space", f"{free} MB")
    swap = any(int(row.split()[2]) for row in Path("/proc/swaps").read_text().splitlines()[1:]) if Path("/proc/swaps").exists() else None
    line(None if swap else True, "Swap", "on. Parts of memory, pictures too, could be written to disk. Turn it off, or encrypt it." if swap else "off, so nothing in memory is written to disk")
    key, server = store.secret("key"), store.settings.get("server")
    if key and server:
        clock = Clock()
        cloud = Cloud(server, key, clock)
        try:
            cloud.call("/api/edge/config")
            line(True, "RealPass", "answers and knows this gateway")
        except CloudError as e:
            line(False, "RealPass", str(e))
    else:
        line(None, "RealPass", "not signed up yet")
    line(None, "Cameras", str(len(store.settings["cameras"])))
    return 1 if bad else 0


def compared(store: Store, a: argparse.Namespace) -> int:
    print(json.dumps(store.settings.get("compared", []), indent=2))
    return 0


def no_core_dumps() -> None:
    """A crash must not leave a copy of the memory, pictures included, on the disk."""
    try:
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    except (ImportError, ValueError, OSError):
        pass


def main() -> int:
    p = argparse.ArgumentParser(prog="realpass-edge", description="RealPass gateway: turns a school's own cameras into anonymous numbers, on site.")
    p.add_argument("--data", default=os.environ.get("REALPASS_EDGE_DATA", FOLDER), help=f"where settings are kept (default {FOLDER})")
    p.add_argument("--version", action="version", version=__version__)
    s = p.add_subparsers(dest="command", required=True)
    c = s.add_parser("run", help="start the gateway")
    c.add_argument("--page-host", default=os.environ.get("REALPASS_EDGE_PAGE_HOST", "127.0.0.1"), help="this gateway's address in the school's network, to open the setup page from another computer")
    c.add_argument("--page-port", type=int, default=8480)
    c.add_argument("--every", type=float, default=30, help="seconds between two contacts with RealPass, 5 to 60 (default 30)")
    c.add_argument("--no-page", action="store_true", help="no setup page. Best once everything is set up")
    c.set_defaults(do_it=run)
    c = s.add_parser("enroll", help="sign up with RealPass")
    c.add_argument("--server", required=True)
    c.add_argument("--code", help="better left out: then it is asked for and doesn't end up in the command history")
    c.set_defaults(do_it=enroll)
    s.add_parser("password", help="set the setup page's password").set_defaults(do_it=password)
    s.add_parser("discover", help="look for ONVIF cameras in this network").set_defaults(do_it=discover)
    s.add_parser("doctor", help="check this computer").set_defaults(do_it=doctor)
    s.add_parser("compared", help="the results of comparing with a person's own count").set_defaults(do_it=compared)
    c = s.add_parser("benchmark", help="how fast the chosen model runs here")
    c.add_argument("--seconds", type=float, default=10)
    c.set_defaults(do_it=benchmark)
    c = s.add_parser("model", help="models for finding people")
    m = c.add_subparsers(dest="do", required=True)
    m.add_parser("list")
    x = m.add_parser("add")
    x.add_argument("file")
    x.add_argument("manifest")
    x = m.add_parser("use")
    x.add_argument("name")
    x.add_argument("version")
    m.add_parser("back")
    c.set_defaults(do_it=model)
    a = p.parse_args()
    no_core_dumps()
    log.setup(os.environ.get("REALPASS_EDGE_LOG", "INFO"))
    try:
        return a.do_it(Store(a.data), a)
    except (StoreError, ModelProblem, RuntimeProblem, CloudError, ValueError, FileNotFoundError, PermissionError) as e:
        print(log.clean(str(e)), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
