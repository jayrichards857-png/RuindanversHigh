"""The whole gateway against a stand-in server that fails on purpose, with real streams."""

import json
import signal
import subprocess
import sys
import threading
import time

import pytest
import tiny_model
from conftest import until
from fake_onvif import FakeOnvif
from fake_realpass import FakeRealPass
from fake_rtsp import FakeRtsp

from realpass_edge.ai.runtime import offered
from realpass_edge.gateway import Gateway, clean_camera
from realpass_edge.store import Store

HALL = [[0, 0.4], [1, 0.4], [1, 1], [0, 1]]
LINE = [[0.5, 1.0], [0.5, 0.5]]


@pytest.fixture
def server():
    s = FakeRealPass()
    yield s
    s.close()


class Running:
    def __init__(self, store, server, heartbeat_s=0.5):
        self.g = Gateway(store, heartbeat_s)
        self.server = server
        self.t = threading.Thread(target=self.g.run, daemon=True)

    def __enter__(self):
        self.t.start()
        return self.g

    def __exit__(self, *_):
        self.g.stop()
        self.t.join(30)
        assert not self.t.is_alive()


def add(g, name="Hall", source="synthetic", zones=(), **more):
    cam = clean_camera({"name": name, "source": source, **more})
    cam["zones"] = list(zones)
    return g.save_camera(cam, more.get("user", ""), more.get("password", ""))


def zone(key, shape="area", points=HALL, run_on="gateway", **more):
    return {"key": key, "name": key, "shape": shape, "run_on": run_on, "points": points, **more}


def plan(key, zones, modules=("camera-health", "obstruction"), version=2, mode="live"):
    return {"schema_version": "1.0", "config_version": version, "mode": mode, "cameras": [{"camera_id": f"cam_{key[4:]}", "key": key, "modules": list(modules), "zones": zones}]}


def z(key, modules, shape="area", points=HALL, run_on="gateway"):
    return {"zone_id": f"zn_{key}", "key": key, "shape": shape, "run_on": run_on, "points": points, "modules": modules}


def seen(server, kind):
    return [e for e in list(server.events.values()) if e["event_type"] == kind]


def test_nothing_is_looked_at_until_it_is_switched_on_and_it_stops_when_told(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    key = add(g, zones=[zone("z-hall"), zone("z-line", "line", LINE)])
    with Running(store, server) as g:
        until(lambda: server.lists and len(server.heartbeats) > 1)
        assert g.workers == {} and not server.events, "listed, but not looked at"
        assert "127.0.0.1" not in json.dumps(server.lists)
        server.config = plan(key, [z("z-hall", ["area-occupancy"]), z("z-line", ["doorway-count", "movement-flow"], "line", LINE)])
        until(lambda: seen(server, "area.occupancy") and seen(server, "doorway.crossing"), 30)
        assert server.heartbeats[-1]["config_version"] == 2
        assert {m["status"] for m in server.heartbeats[-1]["modules"]} == {"running"}
        server.config = {**server.config, "config_version": 3, "cameras": []}
        until(lambda: not g.workers)
        until(lambda: server.heartbeats[-1]["config_version"] == 3)
        n = len(server.events)
        time.sleep(1.5)
        assert len(server.events) == n
    for e in server.events.values():
        assert set(e) <= {"event_id", "zone_id", "event_type", "event_timestamp", "event_data", "processing", "test"}


def test_a_lost_answer_a_crash_and_an_outage_count_nobody_twice_and_lose_nobody(tmp_path, server):
    store = Store(tmp_path / "d")
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    ids = {g.outbox.add("zn_1", "doorway.crossing", {"direction": "entry"}) for _ in range(250)}
    g.outbox.close()
    server.lose_answers = 1
    server.fail["/api/edge/events"] = [(500, {"error": "x"}), (503, b"<html>"), (429, {"error": "slow"}, {"retry-after": "1"})]
    with Running(store, server) as g:
        until(lambda: set(server.events) == ids and g.outbox.waiting()["depth"] == 0, 40)
    assert server.doubles == 200, "sent again with the same ids, so the server can tell"


def test_one_bad_message_doesn_t_hold_up_the_rest(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    ids = [g.outbox.add("zn_1", "doorway.crossing", {"direction": "entry"}) for _ in range(20)]
    g.outbox.close()
    server.poison = lambda e: e["event_id"] == ids[7]
    with Running(store, server):
        until(lambda: len(server.events) == 19)
        until(lambda: server.paths.count("/api/edge/events") > 3)
    assert ids[7] not in server.events


def test_turned_off_in_realpass_means_stop_looking_at_once(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    key = add(g, zones=[zone("z-hall")])
    server.config = plan(key, [z("z-hall", ["area-occupancy"])])
    with Running(store, server) as g:
        until(lambda: g.workers)
        server.key = "rpd_other"
        until(lambda: not g.workers and "no longer accepts" in g.connection)
    assert Store(store.folder).settings["plan"] is None, "and it doesn't start again after a restart"


def test_without_a_connection_it_keeps_counting_and_sends_later(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    key = add(g, zones=[zone("z-hall")])
    server.config = plan(key, [z("z-hall", ["area-occupancy"])])
    with Running(store, server) as g:
        until(lambda: seen(server, "area.occupancy"))
    server.fail = {p: [(502, b"")] * 10_000 for p in ("/api/edge/events", "/api/edge/heartbeat", "/api/edge/config", "/api/edge/inventory")}
    before = len(server.events)
    with Running(Store(store.folder), server) as g:
        until(lambda: g.outbox.waiting()["depth"] >= 2, 20)
        assert g.workers and len(server.events) == before
        server.fail = {}
        until(lambda: len(server.events) > before, 30)


def test_a_new_key_every_month(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    store.change(key_at=time.time() - 40 * 24 * 3600)
    with Running(store, server) as g:
        until(lambda: store.secret("key") == "rpd_second-key-of-the-test")
        n = len(server.heartbeats)
        until(lambda: len(server.heartbeats) > n + 1)
        assert g.connection == "Connected."


def test_an_answer_can_t_send_the_key_elsewhere(store, server):
    other = FakeRealPass()
    try:
        g = Gateway(store)
        g.sign_up(server.url, "rpe_code")
        server.fail["/api/edge/heartbeat"] = [(302, b"", {"location": f"{other.url}/api/edge/heartbeat"}), (307, b"", {"location": f"{other.url}/api/edge/heartbeat"})]
        with Running(store, server):
            until(lambda: len(server.heartbeats) > 0, 20)
        assert other.paths == []
    finally:
        other.close()


def test_a_real_stream_a_real_model_and_a_camera_that_goes_away(store, server, tmp_path):
    rtsp = FakeRtsp()
    try:
        g = Gateway(store)
        g.sign_up(server.url, "rpe_code")
        m = g.registry.add(*tiny_model.make(tmp_path))
        g.registry.use(m)
        key = add(g, "Real hall", "rtsp", host="127.0.0.1", port=rtsp.port, path="/stream2", user="viewer", password="s3cret-pass", zones=[zone("z-hall"), zone("z-line", "line", LINE)])
        server.config = plan(key, [z("z-hall", ["area-occupancy"]), z("z-line", ["doorway-count"], "line", LINE)])
        with Running(store, server) as g:
            until(lambda: seen(server, "area.occupancy"), 30)
            until(lambda: seen(server, "doorway.crossing"), 30)
            assert seen(server, "area.occupancy")[0]["processing"] == {"location": "edge-gateway", "model": "tiny", "model_version": "1.0.0"}
            assert all(e["event_data"]["reliability"] != "high" for e in seen(server, "area.occupancy")), "nobody measured this model"
            assert g.detector.runtime == offered()[0].id == server.heartbeats[-1]["runtime"]
            rtsp.paused = True
            until(lambda: [e for e in seen(server, "camera.status") if e["event_data"]["status"] == "offline"], 30)
            n = len(seen(server, "area.occupancy"))
            time.sleep(1)
            assert len(seen(server, "area.occupancy")) == n, "no picture, no number"
            rtsp.paused = False
            until(lambda: seen(server, "camera.status")[-1]["event_data"]["status"] == "online", 60)
        assert "s3cret-pass" not in json.dumps([server.lists, server.heartbeats, list(server.events.values())])
    finally:
        rtsp.close()


def test_numbers_from_the_camera_itself_need_no_picture(store, server):
    cam = FakeOnvif()
    try:
        g = Gateway(store)
        g.sign_up(server.url, "rpe_code")
        key = add(g, "Gym", "onvif", host="127.0.0.1", port=1, path="/s", onvif_port=cam.port, user="viewer", password="s3cret-pass", zones=[zone("z-gym", "line", [], "camera", rule_in="Gym door in")])
        server.config = plan(key, [z("z-gym", ["doorway-count"], "line", [], "camera")])
        with Running(store, server):
            until(lambda: "PullMessages" in cam.asked, 20)
            cam.notices = [cam.notice("Gym door in", {"Count": 5}, "Initialized"), cam.notice("Gym door in", {"Count": 7})]
            until(lambda: len(seen(server, "doorway.crossing")) == 2, 20)
        assert seen(server, "doorway.crossing")[0]["processing"] == {"location": "camera"}
    finally:
        cam.close()


def test_a_new_address_is_a_new_camera_and_the_old_one_stops(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    key = add(g, zones=[zone("z-hall")])
    server.config = plan(key, [z("z-hall", ["area-occupancy"])])
    with Running(store, server) as g:
        until(lambda: key in g.workers)
        first = g.workers[key]
        g.save_camera({**g.camera(key), "name": "New name"})
        until(lambda: g.workers.get(key) not in (None, first))
        cam = clean_camera({"name": "Hall", "source": "rtsp", "host": "10.9.9.9", "port": 554, "path": "/s"})
        new = g.save_camera({**cam, "key": key}, "u", "p-assword")
        assert new != key and key not in g.workers
        time.sleep(1)
        assert new not in g.workers, "an administrator has to confirm the new view first"


def test_no_model_no_numbers(store, server):
    rtsp = FakeRtsp(user="")
    try:
        g = Gateway(store)
        g.sign_up(server.url, "rpe_code")
        key = add(g, "Hall", "rtsp", host="127.0.0.1", port=rtsp.port, path="/stream2", zones=[zone("z-hall")])
        server.config = plan(key, [z("z-hall", ["area-occupancy"])])
        with Running(store, server):
            until(lambda: seen(server, "camera.status"), 20)
            until(lambda: server.heartbeats[-1].get("modules"))
            time.sleep(1.5)
        assert not seen(server, "area.occupancy")
        assert {m["status"] for m in server.heartbeats[-1]["modules"]} == {"no-model"}
    finally:
        rtsp.close()


def test_safety_signals_are_always_marked_as_a_test(store, server):
    g = Gateway(store)
    g.sign_up(server.url, "rpe_code")
    key = add(g, zones=[zone("z-hall", closed="always")])
    server.config = plan(key, [z("z-hall", ["safety-events"])])
    with Running(store, server):
        until(lambda: seen(server, "safety.signal"), 30)
    assert all(e["test"] is True for e in seen(server, "safety.signal"))


@pytest.mark.parametrize("again", range(3))
def test_the_program_ends_cleanly_while_it_reads_a_stream(tmp_path, server, again):
    """The real program, stopped the way a service is stopped."""
    rtsp = FakeRtsp(user="")
    p = None
    try:
        store = Store(tmp_path / "d")
        g = Gateway(store)
        g.sign_up(server.url, "rpe_code")
        m = g.registry.add(*tiny_model.make(tmp_path))
        g.registry.use(m)
        key = add(g, "Hall", "rtsp", host="127.0.0.1", port=rtsp.port, path="/stream2", zones=[zone("z-hall")])
        g.outbox.close()
        server.config = plan(key, [z("z-hall", ["area-occupancy"])])
        p = subprocess.Popen([sys.executable, "-m", "realpass_edge", "--data", str(store.folder), "run", "--no-page", "--every", "5"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        until(lambda: seen(server, "area.occupancy"), 30)
        began = time.monotonic()
        p.send_signal(signal.SIGTERM)
        said, _ = p.communicate(timeout=30)
        assert p.returncode == 0, said[-800:]
        assert time.monotonic() - began < 12 and "Traceback" not in said and "Fatal" not in said, said[-800:]
    finally:
        if p and p.poll() is None:
            p.kill()
        rtsp.close()
