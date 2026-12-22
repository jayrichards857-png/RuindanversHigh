"""Connecting to cameras: over a real RTSP connection, and with a stand-in ONVIF camera."""

import time

import pytest
from conftest import until
from fake_onvif import FakeOnvif
from fake_rtsp import HAVE_FFMPEG, FakeRtsp

from realpass_edge.ai.detector import FigureFinder
from realpass_edge.cameras import onvif, recorder
from realpass_edge.cameras.address import check_host, check_path, stream_url
from realpass_edge.cameras.onvif import Camera, OnvifError, read_match, read_notice
from realpass_edge.cameras.reader import Reader, look_once
from realpass_edge.modules.native import NativeCounts

steady = lambda: time.monotonic() * 1000


def test_only_addresses_inside_the_school(monkeypatch):
    for ok in ("10.0.4.21", "192.168.1.5", "172.20.0.9", "fd00::12"):
        assert check_host(ok) == ok
    monkeypatch.delenv("REALPASS_EDGE_ALLOW_LOOPBACK")
    for bad in ("8.8.8.8", "169.254.169.254", "127.0.0.1", "::1", "0.0.0.0", "224.0.0.1", "camera.example", "10.0.0.1@evil.example", "10.1", "0x0a000001", "::ffff:169.254.169.254", "::ffff:8.8.8.8", "fe80::1", ""):
        with pytest.raises(ValueError):
            check_host(bad)


def test_paths_and_passwords():
    assert stream_url("10.0.0.4", 554, "/s1", "a b", "p@ss/wörd:1") == "rtsp://a%20b:p%40ss%2Fw%C3%B6rd%3A1@10.0.0.4:554/s1"
    assert check_path("/cam/realmonitor?channel=2&subtype=1")
    for bad in ("s1", "/a b", "/x\r\nDESCRIBE", "/../etc", "/s1?user=admin&password=x", "http://x/"):
        with pytest.raises(ValueError):
            check_path(bad)


def test_channels_of_a_recorder():
    assert recorder.channel_path("hikvision", 3) == "/Streaming/Channels/302" and recorder.channel_path("dahua", 3) == "/cam/realmonitor?channel=3&subtype=1"
    for bad in (("nobody", 1), ("hikvision", 0), ("hikvision", "1")):
        with pytest.raises(ValueError):
            recorder.channel_path(*bad)


# ---------------------------------------------------------------- real streams


@pytest.fixture(scope="module")
def rtsp():
    assert HAVE_FFMPEG, "These tests need ffmpeg"
    s = FakeRtsp()
    yield s
    s.close()


def test_a_stream_is_read_and_people_in_it_are_found(rtsp):
    p, details = look_once(stream_url("127.0.0.1", rtsp.port, "/stream2", "viewer", "s3cret-pass"), steady)
    assert (p.width, p.height) == (320, 180) and details["codec"] == "h264"
    assert len(FigureFinder().find(p, 0.5)) >= 1
    until(lambda: rtsp.viewers == 0, 5)


def test_what_goes_wrong_is_said_without_the_address(rtsp):
    for port, path, password, said in [(rtsp.port, "/stream2", "wrong-pass", "refused the user name"), (rtsp.port, "/nope", "s3cret-pass", "no stream at that path"), (1, "/s", "x", "Nothing answers")]:
        with pytest.raises(ConnectionError, match=said) as e:
            look_once(stream_url("127.0.0.1", port, path, "viewer", password), steady)
        assert "127.0.0.1" not in str(e.value) and password not in str(e.value).split()


def test_only_the_newest_picture_and_it_connects_again(rtsp):
    r = Reader("t", lambda: stream_url("127.0.0.1", rtsp.port, "/stream2", "viewer", "s3cret-pass"), steady)
    r.start()
    try:
        assert r.take(10)
        time.sleep(1.5)
        p = r.take(1)
        assert steady() - p.at < 400, "old pictures were skipped"
        assert r.health().status == "online" and r.health().fps > 5
        rtsp.drop_everyone()
        until(lambda: r.reconnects >= 1 and rtsp.viewers == 1, 15)
        r.take(0)
        assert r.take(10) and r.health().reconnects >= 1
    finally:
        r.stop()
    until(lambda: rtsp.viewers == 0, 10)
    r.join(10)
    assert not r.is_alive()


# ---------------------------------------------------------------------- ONVIF


@pytest.fixture
def cam():
    c = FakeOnvif()
    yield c
    c.close()


def test_onvif_asks_and_never_changes_anything(cam):
    c = Camera("127.0.0.1", cam.port, "viewer", "s3cret-pass")
    about = c.about()
    assert about["manufacturer"] == "Acme  Co" or about["manufacturer"] == "Acme & Co" or "Acme" in about["manufacturer"]
    assert "://" not in about["model"] and "SN-SECRET-1" not in str(about), "no serial number, no address"
    assert "onvif-t" in about["protocols"] and about["firmware"] == "1.2.3"
    small = [p for p in c.profiles() if p.width == 640][0]
    assert c.stream(small) == (554, "/stream2")
    assert all(what.startswith("Get") for what in cam.asked), cam.asked


def test_onvif_older_media_service():
    old = FakeOnvif(media2=False)
    try:
        c = Camera("127.0.0.1", old.port, "viewer", "s3cret-pass")
        assert [p.width for p in c.profiles()] == [1920, 640] and c.stream(c.profiles()[1]) == (554, "/stream2")
    finally:
        old.close()


def test_onvif_wrong_password_and_wrong_clock(cam):
    with pytest.raises(OnvifError, match="refused the user name"):
        Camera("127.0.0.1", cam.port, "viewer", "nope-nope").about()
    assert Camera("127.0.0.1", cam.port, "viewer", "s3cret-pass").about(), f"the camera thinks it is {cam.year}"


def test_onvif_an_answer_can_t_send_the_gateway_elsewhere(cam):
    cam.host_in_answers = "203.0.113.9"
    c = Camera("127.0.0.1", cam.port, "viewer", "s3cret-pass")
    assert c.stream(c.profiles()[1]) == (554, "/stream2"), "only the path is used, never another host"
    cam.answer = (302, b"", {"location": "http://203.0.113.9/"})
    with pytest.raises(OnvifError):
        Camera("127.0.0.1", cam.port).about()


@pytest.mark.parametrize("raw", [b"<!DOCTYPE x [<!ENTITY a 'aaaa'><!ENTITY b '&a;&a;'>]><x>&b;</x>", b"not xml", b"<x/>", b"<a>" * 3000, b"x" * 3_000_000])
def test_onvif_bad_answers_are_only_an_error(cam, raw):
    cam.answer = (200, raw, {})
    with pytest.raises(OnvifError):
        Camera("127.0.0.1", cam.port).profiles()


def test_discovery_reads_only_what_the_sender_says_about_itself():
    m = lambda x: f'<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery"><s:Body><d:ProbeMatches><d:ProbeMatch><d:Scopes>onvif://www.onvif.org/name/Acme%20Dome onvif://www.onvif.org/Profile/T</d:Scopes><d:XAddrs>{x}</d:XAddrs></d:ProbeMatch></d:ProbeMatches></s:Body></s:Envelope>'.encode()
    f = read_match(m("http://10.0.0.7:8080/onvif/device_service"), "10.0.0.7")
    assert (f.host, f.port, f.name) == ("10.0.0.7", 8080, "Acme Dome") and f.profiles
    other = read_match(m("http://10.0.0.99/onvif/device_service"), "10.0.0.7")
    assert other is None or other.host == "10.0.0.7"
    assert read_match(b"junk", "10.0.0.7") is None and read_match(m("http://10.0.0.7/"), "8.8.8.8") is None
    assert onvif.discover(0.2, ("127.0.0.1", 39)) == []


def test_numbers_the_camera_counted_itself(cam):
    c = Camera("127.0.0.1", cam.port, "viewer", "s3cret-pass")
    where = c.subscribe()
    said = []
    zones = [{"zone_id": "z1", "modules": ["doorway-count"], "rule_in": "Gym door in"}, {"zone_id": "z2", "modules": ["area-occupancy"], "rule_count": "Hall"}]
    n = NativeCounts(zones, lambda *a: said.append(a))
    cam.notices = [cam.notice("Gym door in", {"Count": 40}, "Initialized"), cam.notice("Gym door in", {"Count": 42, "ObjectId": 77, "Image": "abc"}), cam.notice("Someone else's rule", {"Count": 9}), cam.notice("Gym door in", {"Count": 1}), cam.notice("Gym door in", {"Count": 90000}), cam.notice("Hall", {"Count": 6})]
    got = c.pull(where, 1)
    assert "77" not in str(got) and "abc" not in str(got), "object numbers and pictures are dropped at once"
    for x in got:
        n.hear(x)
    assert said == [("z1", "doorway.crossing", {"direction": "entry"})] * 3 + [("z2", "area.occupancy", {"occupancy": 6, "reliability": "medium"})], "2 new, then 1 after its counter began again. A jump of thousands is not believed"
    assert read_notice(__import__("xml.etree.ElementTree").etree.ElementTree.fromstring("<x/>")) is None
