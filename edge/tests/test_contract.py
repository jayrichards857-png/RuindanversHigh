"""The gateway's half of the contract. The server's half is tests/unit/contract.test.mjs."""

import json
from pathlib import Path

import jsonschema
import pytest

from realpass_edge.clock import Clock
from realpass_edge.cloud import Cloud
from realpass_edge.gateway import Gateway, clean_camera
from realpass_edge.modules import safety, watch
from realpass_edge.outbox import Outbox

ROOT = Path(__file__).parents[1] / "contract"
schema = lambda kind: jsonschema.Draft202012Validator(json.loads((ROOT / f"{kind}.schema.json").read_text()))
examples = lambda folder: sorted((ROOT / "examples" / folder).glob("*.json"))


@pytest.mark.parametrize("path", examples("valid"), ids=lambda p: p.stem)
def test_valid(path):
    schema(path.stem.split(".")[0]).validate(json.loads(path.read_text()))


@pytest.mark.parametrize("path", examples("refused"), ids=lambda p: p.stem)
def test_refused(path):
    assert not schema(path.stem.split(".")[0]).is_valid(json.loads(path.read_text()))


def test_everything_the_gateway_builds_fits(store, tmp_path):
    g = Gateway(store)
    cloud = Cloud("https://realpass.example", "rpd_x", g.clock)
    cam = clean_camera({"name": "Hall", "source": "onvif", "host": "10.0.0.4", "port": 554, "path": "/s1", "onvif_port": 80})
    cam["details"] = {"manufacturer": "Acme", "model": "C1", "protocols": ["rtsp", "onvif-t"], "width": 640, "height": 360, "codec": "h264", "fps": 10.0, "serial": "SN1"}
    cam["zones"] = [
        {"key": "z-1", "name": "Floor", "shape": "area", "run_on": "gateway", "points": [[0, 0], [1, 0], [1, 1]], "closed": "always"},
        {"key": "z-2", "name": "Door", "shape": "line", "run_on": "camera", "points": [], "rule_in": "Gym in"},
    ]
    g.save_camera(cam, "viewer", "a-long-password")
    body = cloud.message(ability=g.ability(), cameras=g.inventory())
    schema("inventory").validate(body)
    text = json.dumps(body)
    for secret in ("10.0.0.4", "/s1", "viewer", "a-long-password", "SN1", "Gym in"):
        assert secret not in text, secret
    schema("heartbeat").validate(cloud.message(**g.heartbeat_body()))
    box = Outbox(tmp_path / "o.db", Clock())
    by = {"location": "edge-gateway", "model": "tiny", "model_version": "1.0.0"}
    box.add("zn_1", "doorway.crossing", {"direction": "entry"}, by)
    box.add("zn_1", "area.occupancy", {"occupancy": 2, "reliability": "high"}, by)
    box.add("zn_1", "flow.totals", {"window_s": 60, "in": 1, "out": 0}, by)
    for status in ("online", "offline", "degraded", *watch.SURE_MS, "frozen"):
        box.add("cam_1", "camera.status", {"status": status}, {"location": "edge-gateway"})
    s = safety.SafetyWatch([(0, 0), (1, 0), (1, 1)], 16, 9)
    for kind in ("crowd-formation", "fall-candidate", "zone-violation"):
        box.add("zn_1", "safety.signal", s._say(kind, 0.7, 0), by, test=True)
    schema("events").validate(cloud.message(events=[e for _, e in box.batch()]))
