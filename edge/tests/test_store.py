"""What is kept, and what never is."""

import json
import logging
import os
import sqlite3
import stat

import pytest

from realpass_edge import log
from realpass_edge.clock import Clock, parse_iso
from realpass_edge.cloud import check_server
from realpass_edge.outbox import Outbox
from realpass_edge.store import Store, StoreError


def test_passwords_are_encrypted_and_private(store):
    store.keep_secret("camera:a", {"user": "viewer", "password": "Tr0ub4dor&3x"})
    store.change(server="https://example.test")
    for f in store.folder.iterdir():
        if f.is_file():
            assert stat.S_IMODE(f.stat().st_mode) == 0o600, f.name
            assert b"Tr0ub4dor" not in f.read_bytes(), f.name
    assert Store(store.folder).secret("camera:a")["password"] == "Tr0ub4dor&3x"
    store.keep_secret("camera:a", None)
    assert Store(store.folder).secret("camera:a") is None


def test_a_lost_or_wrong_key_is_noticed(store):
    store.keep_secret("key", "rpd_abcdefgh")
    key = store.folder / "secret.key"
    old = key.read_bytes()
    key.unlink()
    with pytest.raises(StoreError, match="missing"):
        Store(store.folder)
    key.write_bytes(b"A" * 43 + b"=")
    with pytest.raises(StoreError, match="belong"):
        Store(store.folder)
    key.write_bytes(old)
    assert Store(store.folder).secret("key") == "rpd_abcdefgh"


def test_log_lines_hide_addresses_and_passwords(capsys):
    log.setup()
    log.hide("hunter22hunter")
    logging.getLogger("x").warning("open rtsp://admin:hunter22hunter@10.0.0.4:554/s1 failed, rpd_AAAABBBBCCCC at 10.0.0.4, hunter22hunter")
    try:
        raise OSError("rtsp://admin:hunter22hunter@10.0.0.4/s1")
    except OSError:
        logging.getLogger("x").exception("trouble")
    said = capsys.readouterr().err
    assert "trouble" in said and "[address]" in said
    for bad in ("hunter22", "10.0.0.4", "admin", "rpd_AAAA"):
        assert bad not in said


def test_messages_survive_a_restart_with_the_same_id(tmp_path):
    clock = Clock()
    clock.sync(1_800_000_000_000, clock.steady(), clock.steady())
    box = Outbox(tmp_path / "o.db", clock)
    ids = [box.add("z", "doorway.crossing", {"direction": "entry"}) for _ in range(3)]
    first = box.batch()
    box.close()
    again = Outbox(tmp_path / "o.db", clock)
    assert [e["event_id"] for _, e in again.batch()] == ids and again.batch() == first
    again.done([first[0][0]])
    assert [e["event_id"] for _, e in again.batch()] == ids[1:]
    assert again.waiting()["depth"] == 2


def test_a_wrong_clock_is_put_right_before_sending(tmp_path):
    clock = Clock()
    box = Outbox(tmp_path / "o.db", clock)
    box.add("z", "doorway.crossing", {"direction": "entry"})
    was = clock.steady()
    real = 1_900_000_000_000  # years away from this computer's clock
    clock.sync(real, was, was)
    at = parse_iso(box.batch()[0][1]["event_timestamp"])
    assert abs(at - real) < 1000


def test_old_ones_and_too_many(tmp_path):
    clock = Clock()
    clock.sync(1_800_000_000_000, clock.steady(), clock.steady())
    box = Outbox(tmp_path / "o.db", clock, max_rows=50)
    for i in range(60):
        box.add("z", "area.occupancy", {"occupancy": i, "reliability": "low"})
    for _ in range(45):
        box.add("z", "doorway.crossing", {"direction": "exit"})
    rows = [e for _, e in box.batch()]
    assert sum(e["event_type"] == "doorway.crossing" for e in rows) == 45, "crossings are kept, numbers a newer one replaces go first"
    assert [e["event_data"]["occupancy"] for e in rows if e["event_type"] == "area.occupancy"][-1] == 59
    assert box.waiting()["depth"] <= 50 and box.dropped > 0
    clock.sync(1_800_000_000_000 + 24 * 3600_000, clock.steady(), clock.steady())
    assert box.batch() == [], "RealPass would refuse them"


def test_the_queue_has_no_place_for_a_picture(tmp_path):
    box = Outbox(tmp_path / "o.db", Clock())
    box.add("z", "area.occupancy", {"occupancy": 1, "reliability": "low"})
    with pytest.raises(TypeError):
        box.add("z", "area.occupancy", {"occupancy": 1, "picture": b"\xff\xd8"})
    assert box.waiting()["depth"] == 1
    kinds = {r[2] for r in sqlite3.connect(tmp_path / "o.db").execute("PRAGMA table_info(events)")}
    assert "BLOB" not in kinds


def test_only_https_to_realpass():
    assert check_server("https://realpass.example/") == "https://realpass.example"
    assert check_server("http://localhost:3000") == "http://localhost:3000"
    for bad in ("http://realpass.example", "https://a:b@realpass.example", "https://realpass.example/x", "ftp://x", "https://", "http://localhost.evil.example"):
        with pytest.raises(ValueError):
            check_server(bad)


def test_settings_never_hold_a_password(store):
    from realpass_edge.gateway import Gateway, clean_camera

    g = Gateway(store)
    key = g.save_camera(clean_camera({"name": "Hall", "source": "rtsp", "host": "10.0.0.4", "port": 554, "path": "/s1"}), "viewer", "Tr0ub4dor&3x")
    text = (store.folder / "settings.json").read_text()
    assert "Tr0ub4dor" not in text and "viewer" not in text and json.loads(text)["cameras"][0]["key"] == key
    assert os.path.getsize(store.folder / "secrets.enc") > 0
