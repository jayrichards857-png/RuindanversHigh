"""The setup page over real connections: who gets in, what it shows, and what it never does."""

import http.client
import json
import ssl
import time

import pytest
from conftest import until
from fake_onvif import FakeOnvif
from fake_rtsp import FakeRtsp

from realpass_edge import setup_page
from realpass_edge.gateway import Gateway
from realpass_edge.setup_page import clean_zone, serve, set_password

PASSWORD = "a-long-enough-password"


class Browser:
    def __init__(self, port, **head):
        self.port, self.cookie = port, ""
        self.head = {"host": f"127.0.0.1:{port}", "content-type": "application/json", "x-realpass-setup": "1", **head}

    def ask(self, method, path, body=None, **head):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        h = {k: v for k, v in {**self.head, "cookie": self.cookie, **head}.items() if v}
        c.request(method, path, None if body is None else (body if isinstance(body, bytes) else json.dumps(body)), h)
        r = c.getresponse()
        raw = r.read()
        if r.headers.get("set-cookie"):
            self.cookie = r.headers["set-cookie"].split(";")[0]
        c.close()
        return r, json.loads(raw) if "json" in r.headers["content-type"] else raw

    def do(self, what, **body):
        r, data = self.ask("POST", f"/api/{what}", body)
        return r.status, data


@pytest.fixture
def g(store):
    set_password(store, PASSWORD)
    return Gateway(store)


@pytest.fixture
def web(g):
    server, _ = serve(g, "127.0.0.1", 0)
    yield Browser(server.server_port)
    server.shutdown()
    server.server_close()


@pytest.fixture
def inside(web):
    assert web.do("sign-in", password=PASSWORD)[0] == 200
    return web


def test_nobody_gets_in_without_the_password(web, g):
    assert web.ask("GET", "/")[0].status == 200
    for what in ("status",):
        assert web.ask("GET", f"/api/{what}")[0].status == 401
    for what in [*setup_page.ORDERS, "still", "sign-out"]:
        assert web.do(what)[0] == 401, what
    assert [web.do("sign-in", password=f"wrong-{i}")[0] for i in range(6)] == [401] * 5 + [429]
    assert web.do("sign-in", password=PASSWORD)[0] == 429, "even the right one has to wait now"
    assert PASSWORD not in (g.store.folder / "settings.json").read_text()


def test_short_password_and_none_at_all(store):
    with pytest.raises(ValueError, match="12"):
        set_password(store, "short")
    assert not setup_page.right_password(store, "")


def test_a_session_ends(inside, monkeypatch):
    assert inside.ask("GET", "/api/status")[0].status == 200
    old = inside.cookie
    assert inside.do("sign-out")[0] == 200
    inside.cookie = old
    assert inside.ask("GET", "/api/status")[0].status == 401
    assert "HttpOnly" in inside.ask("POST", "/api/sign-in", {"password": PASSWORD})[0].headers["set-cookie"]
    real = time.monotonic
    monkeypatch.setattr(setup_page.time, "monotonic", lambda: real() + setup_page.SESSION_S + 5)
    assert inside.ask("GET", "/api/status")[0].status == 401


def test_other_websites_can_t_use_it(inside):
    assert inside.ask("POST", "/api/remove", {}, **{"x-realpass-setup": ""})[0].status == 403
    assert inside.ask("GET", "/", host="evil.example")[0].status == 421, "a name pointed at this address"
    assert inside.ask("POST", "/api/discover", {}, host="evil.example:8480")[0].status == 421
    head = inside.ask("GET", "/")[0].headers
    assert "default-src 'none'" in head["content-security-policy"] and head["x-frame-options"] == "DENY" and head["cache-control"] == "no-store"
    assert "unsafe-inline" not in head["content-security-policy"] and "access-control-allow-origin" not in head


def test_strange_requests_are_only_refused(inside):
    assert inside.ask("POST", "/api/save", b"{nope")[0].status == 400
    assert inside.ask("POST", "/api/save", b"[]")[0].status == 400
    assert inside.do("nothing")[0] == 404 and inside.do("__init__")[0] == 404 and inside.do("sign_in")[0] == 404
    assert inside.ask("GET", "/../../etc/passwd")[0].status == 404
    c = http.client.HTTPConnection("127.0.0.1", inside.port, timeout=5)
    c.request("POST", "/api/save", headers={**inside.head, "cookie": inside.cookie, "content-length": "999999999"})
    assert c.getresponse().status == 413
    c.close()


def test_a_camera_is_saved_only_after_a_picture_arrived(inside, g):
    rtsp = FakeRtsp()
    try:
        cam = {"name": "Hall", "source": "rtsp", "host": "127.0.0.1", "port": rtsp.port, "path": "/stream2", "user": "viewer"}
        status, said = inside.do("save", **cam, password="wrong-pass-word")
        assert status == 400 and "refused the user name" in said["error"] and not g.cameras()
        for bad in ({"host": "8.8.8.8"}, {"host": "169.254.169.254"}, {"name": "Boys bathroom entrance"}, {"path": "file:///etc/passwd"}, {"source": "usb"}):
            assert inside.do("save", **{**cam, **bad}, password="s3cret-pass")[0] == 400, bad
        assert not g.cameras()
        status, said = inside.do("save", **cam, password="s3cret-pass")
        assert status == 200
        key = said["key"]
        shown = inside.ask("GET", "/api/status")[1]
        assert "s3cret-pass" not in json.dumps(shown) and shown["cameras"][0]["has_password"] and shown["cameras"][0]["details"]["width"] == 320 and not shown["cameras"][0]["in_use"]
        assert inside.do("save", **{**cam, "name": "Hall 2"}, key=key)[1]["key"] == key, "the saved password is used again"
        # Somebody who got in can't have the saved password sent to a computer of their own.
        assert inside.do("save", **{**cam, "port": 1}, key=key)[0] == 400 and inside.do("ask-camera", **{**cam, "host": "10.0.0.66"}, key=key)[0] == 400
        r, picture = inside.ask("POST", "/api/still", {"key": key})
        assert r.status == 200 and r.headers["content-type"] == "image/jpeg" and r.headers["cache-control"] == "no-store" and picture[:2] == b"\xff\xd8"
        assert inside.do("still", key=key)[0] == 429, "not for watching"
        assert inside.do("draw", key=key, zones=[{"name": "Floor", "shape": "area", "points": [[0, 0], [1, 0], [1, 1]]}])[0] == 200
        assert inside.do("draw", key=key, zones=[{"name": "Girls restroom door", "shape": "line", "points": [[0, 0], [1, 0]]}])[0] == 400
        assert inside.ask("GET", "/api/status")[1]["cameras"][0]["zones"][0]["name"] == "Floor"
        until(lambda: rtsp.viewers == 0, 10)
        assert inside.do("remove", key=key)[0] == 200 and not g.cameras() and g.store.secret(f"camera:{key}") is None
        assert inside.do("remove", key=key)[0] == 404
    finally:
        rtsp.close()


def test_asking_an_onvif_camera(inside):
    cam = FakeOnvif()
    try:
        status, said = inside.do("ask-camera", host="127.0.0.1", onvif_port=cam.port, user="viewer", password="s3cret-pass")
        assert status == 200 and [s["width"] for s in said["streams"]] == [640, 1920], "the smallest that is good enough first"
        assert "SN-SECRET" not in json.dumps(said)
        assert inside.do("ask-camera", host="127.0.0.1", onvif_port=cam.port, user="viewer", password="nope-nope")[0] == 400
    finally:
        cam.close()


def test_areas_and_lines_are_checked():
    ok = {"name": "Door", "shape": "line", "points": [[0, 0.5], [1, 0.5]]}
    assert clean_zone(ok)["run_on"] == "gateway"
    assert clean_zone({"name": "Gym", "shape": "line", "run_on": "camera", "rule_in": "In", "points": [[0, 0]]})["points"] == []
    for bad in ({"points": [[0, 0]]}, {"points": [[0, 0], [2, 0]]}, {"points": [[0, 0], [True, 0]]}, {"name": ""}, {"shape": "circle"}, {"key": "a b"}, {"run_on": "camera"}, {"closed": "at night"}, {"name": "Locker room"}):
        with pytest.raises(ValueError):
            clean_zone({**ok, **bad})


def test_only_changed_hours_also_restart_the_camera(inside, g):
    key = inside.do("save", name="Drawn", source="synthetic")[1]["key"]
    area = {"key": "z-1", "name": "Floor", "shape": "area", "points": [[0, 0], [1, 0], [1, 1]]}
    inside.do("draw", key=key, zones=[area])
    config = {"config_version": 1, "mode": "test", "cameras": [{"camera_id": "cam_1", "key": key, "modules": ["obstruction"], "zones": [{"zone_id": "zn_1", "key": "z-1", "shape": "area", "run_on": "gateway", "points": area["points"], "modules": ["area-occupancy", "safety-events"]}]}]}
    g.apply(config)
    first = g.workers[key]
    g.apply(config)
    assert g.workers[key] is first, "nothing changed"
    inside.do("draw", key=key, zones=[{**area, "closed": "always"}])
    g.apply(config)
    assert g.workers[key] is not first
    assert inside.do("compare", key=key, zone="z-1", do="start")[0] == 200
    until(lambda: g.workers[key].numbers.zones[0].area and g.workers[key].numbers.zones[0].area.count, 15)
    there = g.workers[key].numbers.zones[0].area.count
    status, got = inside.do("compare", key=key, zone="z-1", people=there + 1, do="finish")
    assert status == 200 and got["times"] == 1 and got["yours"] == there + 1
    assert set(g.store.settings["compared"][0]) == {"when", "camera", "zone", "minutes", "yours", "difference", "times"}
    g.stop_looking()


def test_in_the_school_s_network_only_with_https(g, tmp_path):
    for bad in ("8.8.8.8", "0.0.0.0"):
        with pytest.raises(ValueError):
            serve(g, bad, 0)
    pem, fingerprint = setup_page.certificate(tmp_path, "10.0.0.5")
    assert pem.stat().st_mode & 0o77 == 0 and setup_page.certificate(tmp_path, "10.0.0.5")[1] == fingerprint
    assert setup_page.certificate(tmp_path, "10.0.0.6")[1] != fingerprint
    ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(pem)
