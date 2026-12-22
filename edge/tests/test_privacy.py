"""
Pictures stay in memory. This looks at what the program really opens for
writing while it reads a real stream, counts, and shows a still on the setup
page. And it looks through the code for what must not be there.
"""

import ast
import json
import re
import sys
import threading
from pathlib import Path

import pytest
import tiny_model
from conftest import until
from fake_realpass import FakeRealPass
from fake_rtsp import FakeRtsp

from realpass_edge.gateway import Gateway, clean_camera
from realpass_edge.setup_page import Page

CODE = Path(__file__).parents[1] / "realpass_edge"
opened: list[str] = []
connected: list[str] = []
listening = threading.Event()


def _hook(name, args):
    if not listening.is_set():
        return
    if name == "open":
        path, mode, flags = args
        # A number is a file that was opened by its name a moment before.
        if isinstance(path, int):
            return
        if "__pycache__" in str(path):  # Python keeps its own compiled code there
            return
        if (mode and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & 0o3):
            opened.append(str(path))
    elif name == "socket.connect":
        connected.append(str(args[1][0]))
    elif name in ("subprocess.Popen", "os.system"):
        opened.append(f"program {args[0]}")


sys.addaudithook(_hook)
JPEG, PNG, H264 = b"\xff\xd8\xff", b"\x89PNG", b"\x00\x00\x00\x01\x67"


def test_no_picture_is_ever_written(store, tmp_path):
    server, rtsp = FakeRealPass(), FakeRtsp()
    try:
        g = Gateway(store, 0.5)
        g.sign_up(server.url, "rpe_code")
        g.registry.use(g.registry.add(*tiny_model.make(tmp_path / "m")))
        cam = clean_camera({"name": "Hall", "source": "rtsp", "host": "127.0.0.1", "port": rtsp.port, "path": "/stream2"})
        points = [[0, 0.4], [1, 0.4], [1, 1], [0, 1]]
        cam["zones"] = [{"key": "z", "name": "Floor", "shape": "area", "run_on": "gateway", "points": points}]
        key = g.save_camera(cam, "viewer", "s3cret-pass")
        server.config = {"schema_version": "1.0", "config_version": 2, "mode": "live", "cameras": [{"camera_id": "cam_1", "key": key, "modules": ["camera-health", "obstruction"], "zones": [{"zone_id": "zn_1", "key": "z", "shape": "area", "run_on": "gateway", "points": points, "modules": ["area-occupancy"]}]}]}
        listening.set()
        t = threading.Thread(target=g.run, daemon=True)
        t.start()
        until(lambda: any(e["event_type"] == "area.occupancy" for e in list(server.events.values())), 30)
        assert Page(g).still({"key": key})[:3] == JPEG
        g.stop()
        t.join(20)
        listening.clear()
        files = [f for f in store.folder.rglob("*") if f.is_file()]
        allowed = {"settings.json", "secrets.enc", "secret.key", "outbox.db", "outbox.db-wal", "outbox.db-shm", "outbox.db-journal", "active.json", "model.onnx", "manifest.json"}
        assert {f.name for f in files} <= allowed, files
        for f in files:
            raw = f.read_bytes() if f.name != "model.onnx" else b""
            assert JPEG not in raw and PNG not in raw and H264 not in raw, f.name
            assert len(raw) < 200_000, f"{f.name} is too large for numbers only"
        wrote = {Path(p).name.lstrip(".").split(".")[0] for p in opened}
        assert not [p for p in opened if p.startswith("program")], "no other program is started"
        assert all(Path(p).is_relative_to(store.folder) or p.startswith(("/dev/null", "/proc")) for p in opened), opened
        assert wrote and wrote <= {"settings", "secrets", "secret", "outbox", "active", "null"}, wrote
        assert set(connected) <= {"127.0.0.1"}, "only this server and this camera"
        text = json.dumps([server.lists, server.heartbeats, list(server.events.values())])
        assert max(map(len, re.findall(r'"([^"]*)"', text))) < 200, "nothing long enough to be a picture"
    finally:
        listening.clear()
        server.close()
        rtsp.close()


def tree():
    for f in CODE.rglob("*.py"):
        yield f, ast.parse(f.read_text())


def test_the_code_has_no_way_to_save_a_picture_or_know_a_face():
    never = re.compile(r"face|embedding|reid|re_id|gallery|biometr|landmark|gender|ethnic|imwrite|VideoWriter|imsave|tofile", re.I)
    for f, t in tree():
        names = {n.id for n in ast.walk(t) if isinstance(n, ast.Name)} | {n.attr for n in ast.walk(t) if isinstance(n, ast.Attribute)} | {n.name for n in ast.walk(t) if isinstance(n, ast.FunctionDef | ast.ClassDef)}
        assert not [n for n in names if never.search(n) and "surface" not in n], f
    # av.open only ever reads a stream or fills memory.
    opens = [ast.unparse(n) for f, t in tree() for n in ast.walk(t) if isinstance(n, ast.Call) and ast.unparse(n.func) == "av.open"]
    assert opens and all('format="rtsp"' in o or "format='rtsp'" in o or "BytesIO" in o or "memory" in o or "out" in o for o in opens), opens


def test_only_one_place_makes_a_jpeg_and_one_place_asks_for_it():
    users = [f.name for f, t in tree() for n in ast.walk(t) if isinstance(n, ast.Attribute) and n.attr == "jpeg"]
    assert set(users) == {"setup_page.py"}


def test_only_known_places_talk_to_the_network():
    may = {"cloud.py", "onvif.py", "gateway.py", "setup_page.py"}
    for f, t in tree():
        used = {a.name.split(".")[0] for n in ast.walk(t) if isinstance(n, ast.Import) for a in n.names} | {(n.module or "").split(".")[0] for n in ast.walk(t) if isinstance(n, ast.ImportFrom) and not n.level}
        if used & {"socket", "urllib", "http", "requests", "ftplib", "smtplib"} - ({"urllib"} if f.name in ("address.py",) else set()):
            assert f.name in may, (f.name, used)


@pytest.mark.parametrize("word", ["cloud", "outbox"])
def test_what_is_sent_never_touches_a_picture(word):
    assert "Picture" not in (CODE / f"{word}.py").read_text() and "jpeg" not in (CODE / f"{word}.py").read_text()
