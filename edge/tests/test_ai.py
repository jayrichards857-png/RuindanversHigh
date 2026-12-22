"""Finding, following and counting, against scenes where the right answer is known."""

import random
from datetime import datetime

import numpy as np
import pytest
import tiny_model

from realpass_edge.ai import detector as models
from realpass_edge.ai.detector import FigureFinder, Person, bilinear
from realpass_edge.ai.registry import ModelProblem, Registry, read_manifest
from realpass_edge.ai.runtime import KINDS, RuntimeProblem, Session, offered
from realpass_edge.ai.tracker import LONGEST_MS, Tracker
from realpass_edge.cameras.picture import Picture
from realpass_edge.cameras.synthetic import Scene, Walker
from realpass_edge.modules.areas import AreaCount, inside
from realpass_edge.modules.lines import Flow, LineCount
from realpass_edge.modules.safety import SafetyWatch, is_closed
from realpass_edge.modules.watch import PictureWatch

LINE = [(0.2, 0.5), (0.8, 0.5)]
LINE_UP = [(0.5, 0.1), (0.5, 0.95)]


def people(*boxes, sure=0.9):
    return [Person(b, sure) for b in boxes]


def walk(walkers, seconds, fps=6, line=LINE, jitter=0.0, miss=0.0, ghosts=0.0, seed=1):
    """Runs a known scene through following and line counting. Returns (in, out)."""
    r = random.Random(seed)
    scene, t, count, got = Scene(walkers), Tracker(), LineCount("L", line, 16, 9), [0, 0]
    for i in range(int(seconds * fps)):
        boxes = [tuple(v + r.gauss(0, jitter) for v in b) for b in scene.boxes(i / fps) if r.random() >= miss]
        if r.random() < ghosts:
            x, y = r.random(), r.uniform(0.3, 1)
            boxes.append((x, y - 0.2, x + 0.05, y))
        came, went = count.update(t.update(people(*boxes), i / fps * 1000))
        got[0] += came
        got[1] += went
    return tuple(got)


def test_line_counts_each_way_once():
    assert walk([Walker(0, 4, (0.5, 0.9), (0.5, 0.2))], 5) == (1, 0)
    assert walk([Walker(0, 4, (0.5, 0.2), (0.5, 0.9))], 5) == (0, 1)
    assert walk([Walker(0, 4, (0.5, 0.9), (0.5, 0.2)), Walker(1, 4, (0.35, 0.2), (0.35, 0.95)), Walker(6, 3, (0.7, 0.95), (0.7, 0.1))], 10) == (2, 1)


def test_turned_line_counts_the_other_way():
    assert walk([Walker(0, 4, (0.5, 0.9), (0.5, 0.2))], 5, line=LINE[::-1]) == (0, 1)


def test_not_counted_when_it_isn_t_a_crossing():
    assert walk([Walker(0, 5, (0.0, 0.7), (1.0, 0.7))], 6) == (0, 0), "walking past"
    assert walk([Walker(0, 5, (0.05, 0.9), (0.05, 0.1))], 6) == (0, 0), "around the end of the line"
    assert walk([Walker(0, 30, (0.5, 0.505), (0.5, 0.505))], 30, jitter=0.004) == (0, 0), "standing on the line"


def test_there_and_back_is_one_each():
    assert walk([Walker(0, 3, (0.5, 0.9), (0.5, 0.3)), Walker(3, 3, (0.5, 0.3), (0.5, 0.9))], 7) == (1, 1)


def test_counting_with_a_bad_detector_stays_close():
    """One in seven boxes missed, shaky boxes and boxes from nowhere. The bound is what this code reaches, on drawn scenes. It says nothing about a real hallway."""
    r = random.Random(5)
    walkers = []
    for i in range(60):
        x = r.uniform(0.25, 0.75)
        up = r.random() < 0.5
        walkers.append(Walker(i * 3.5, r.uniform(2.5, 5), (x, 0.95 if up else 0.2), (x + r.uniform(-0.05, 0.05), 0.2 if up else 0.95)))
    up = sum(w.b[1] < w.a[1] for w in walkers)
    came, went = walk(walkers, 215, jitter=0.003, miss=0.14, ghosts=0.05)
    assert abs(came - up) <= 3 and abs(went - (60 - up)) <= 3, (came, up, went, 60 - up)


def test_two_people_passing_each_other():
    assert walk([Walker(0, 4, (0.42, 0.95), (0.42, 0.2)), Walker(0, 4, (0.55, 0.2), (0.55, 0.95))], 5) == (1, 1)


@pytest.mark.parametrize("meet", [0.47, 0.5, 0.53])
@pytest.mark.parametrize(("quick", "slow"), [(0.03, 0.03), (0.03, 0.015), (0.015, 0.015)])
def test_two_people_who_pass_each_other_right_on_the_line(meet, quick, slow):
    """One hides the other for up to a second. By nearness alone they change places, and crossings are lost or doubled."""
    for first in (-3, -2, -1, 0, 1):
        for gone in (0, 2, 4, 5):
            for behind in (0, 1):
                t, count, total = Tracker(), LineCount("l", LINE_UP, 640, 360), [0, 0]
                for step in range(-20, 20):
                    feet = [(meet + quick * step, 0.8), (meet - slow * step, 0.78)]
                    if first <= step < first + gone:
                        feet.pop(behind)
                    came_in, went_out = count.update(t.update(people(*[(x - 0.04, y - 0.4, x + 0.04, y) for x, y in feet if 0 < x < 1]), (step + 20) * 200.0))
                    total = [total[0] + came_in, total[1] + went_out]
                assert total == [1, 1], (first, gone, behind)


def test_track_numbers_end_after_30_seconds():
    t = Tracker()
    ids = {tr.id for i in range(0, 95_000, 200) for tr in t.update(people((0.4, 0.4, 0.5, 0.8)), i)}
    assert len(ids) == 4
    first = Tracker().update(people((0, 0, 0.1, 0.2)), 0)[0]
    assert LONGEST_MS == 30_000 and set(vars(first)) == {"id", "box", "born", "seen", "sure", "hits", "notes", "speed"}, "where, when and how fast. Nothing about looks"


def test_someone_who_waits_at_the_line_for_long_is_counted_once():
    assert walk([Walker(0, 40, (0.5, 0.8), (0.5, 0.8)), Walker(40, 3, (0.5, 0.8), (0.5, 0.2))], 44) == (1, 0)


def test_area_counts_feet_not_heads():
    a = [(0, 0.5), (1, 0.5), (1, 1), (0, 1)]
    assert inside((0.5, 0.7), a) and not inside((0.5, 0.3), a)
    c = AreaCount(a)
    for i in range(5):
        c.update(people((0.1, 0.4, 0.2, 0.8), (0.5, 0.1, 0.6, 0.4)), i * 400, "medium")
    assert c.count == 1


def test_area_ignores_a_blink_and_repeats_itself():
    c = AreaCount([(0, 0), (1, 0), (1, 1), (0, 1)])
    one, two = people((0.1, 0.1, 0.2, 0.5)), people((0.1, 0.1, 0.2, 0.5), (0.5, 0.1, 0.6, 0.5))
    said = [(t, m) for t, who in [(0, one), (500, one), (1000, two), (1500, one), (2000, two), (2500, two), (3000, two)] if (m := c.update(who, t, "medium"))]
    assert [m["occupancy"] for _, m in said] == [1, 2]
    quiet = [t for t in range(3500, 60_000, 500) if c.update(two, t, "medium")]
    assert len(quiet) == 1, "said again within a minute although nothing changed"


def test_flow_is_totals_only():
    f = Flow()
    said = [m for t in range(0, 125_000, 1000) if (m := f.update(1 if t % 10_000 == 0 else 0, 0, t))]
    assert len(said) == 2 and said[0] == {"window_s": 60, "in": 7, "out": 0}


# ------------------------------------------------------------ blocked or moved


def watch_for(w, make, seconds, start=0.0):
    for i in range(seconds):
        w.look(Picture.of(make(i), 0), (start + i) * 1000)
    return w.status


def hall(seed=1, shift=0, lamp=0, noise=3):
    s = Scene([], noise=noise)
    s._random = np.random.default_rng(seed)
    img = np.roll(s.draw(0), shift, axis=1).astype(np.int16) + lamp
    return np.clip(img, 0, 255).astype(np.uint8)


def test_a_still_hallway_is_fine():
    w = PictureWatch()
    assert watch_for(w, lambda i: hall(i), 700) == "online"


def test_covered_dark_frozen_and_moved():
    for make, expected in [(lambda i: np.full((180, 320, 3), 120, np.uint8), "obstructed"), (lambda i: hall(i) // 20, "dark"), (lambda i: hall(i, shift=90), "moved")]:
        w = PictureWatch()
        assert watch_for(w, lambda i: hall(i), 40) == "online"
        assert watch_for(w, make, 5, 40) == "online", "not at the first moment"
        assert not w.trust() or expected == "moved", "but the picture isn't used for counting any more"
        assert watch_for(w, make, 45, 45) == expected
        assert watch_for(w, lambda i: hall(i), 40, 90) == "online", "and it recovers"
    w = PictureWatch()
    same = hall(1)
    assert watch_for(w, lambda i: same, 290) == "online" and watch_for(w, lambda i: same, 15, 290) == "frozen"


def test_lamps_and_people_are_not_a_moved_camera():
    w = PictureWatch()
    watch_for(w, lambda i: hall(i), 40)
    assert watch_for(w, lambda i: hall(i, lamp=40), 40, 40) == "online", "lamps on"
    crowd = Scene([Walker(0, 100, (0.05 + 0.06 * k, 0.9), (0.1 + 0.06 * k, 0.8)) for k in range(12)])
    assert watch_for(w, crowd.draw, 60, 80) == "online", "a full hallway"


# -------------------------------------------------------------------- safety


def test_safety_rules_say_what_they_see_and_wait():
    area = [(0, 0), (1, 0), (1, 1), (0, 1)]
    day = datetime(2027, 1, 12, 12)
    s, t = SafetyWatch(area, 16, 9), Tracker()
    kinds = lambda boxes, at: [m["kind"] for m in s.update(t.update(people(*boxes), at), at, day)]
    crowd = [(0.05 + 0.09 * i, 0.4, 0.1 + 0.09 * i, 0.8) for i in range(9)]
    assert kinds(crowd[:2], 0) == [] and kinds(crowd, 1000) == ["crowd-formation"] and kinds(crowd, 2000) == []
    s, t = SafetyWatch(area, 16, 9), Tracker()
    assert kinds([(0.4, 0.5, 0.45, 0.8)], 0) == []
    said = [k for at in range(200, 14_000, 200) for k in kinds([(0.36, 0.7, 0.5, 0.8)], at)]
    assert said == ["fall-candidate"]
    s, t = SafetyWatch(area, 16, 9), Tracker()
    assert [k for at in range(0, 14_000, 200) for k in kinds([(0.36, 0.7, 0.5, 0.8)], at)] == [], "a bench was never standing"
    s, t = SafetyWatch(area, 16, 9, "always"), Tracker()
    assert [k for at in range(0, 9000, 200) for k in kinds([(0.4, 0.5, 0.45, 0.8)], at)] == ["zone-violation"]
    assert is_closed("18:00-06:30", datetime(2027, 1, 1, 23)) and is_closed("18:00-06:30", datetime(2027, 1, 1, 5)) and not is_closed("18:00-06:30", day) and not is_closed("", day)


# -------------------------------------------------------------------- models


def test_bilinear_is_the_plain_kind():
    img = np.arange(16, dtype=np.uint8).reshape(4, 4)[:, :, None].repeat(3, 2) * 10
    out = bilinear(img, 2, 2)
    assert np.allclose(out[:, :, 0], [[25, 45], [105, 125]])


def test_a_real_onnx_model_finds_the_figures(tmp_path, store):
    r = Registry(store.folder / "models")
    m = r.add(*tiny_model.make(tmp_path))
    r.use(m)
    d, problem = models.load(r)
    assert d and not problem and d.runtime == offered()[0].id, "the best one that is installed, and it really runs"
    scene = Scene([Walker(0, 10, (0.2, 0.7), (0.8, 0.7)), Walker(0, 10, (0.8, 0.95), (0.2, 0.95))])
    for t in (0.0, 2.0, 8.0):
        found = sorted(p.box for p in d.find(Picture.of(scene.draw(t), 0), 0.5))
        truth = sorted(scene.boxes(t))
        assert len(found) == 2
        for a, b in zip(found, truth, strict=True):
            assert max(abs(x - y) for x, y in zip(a, b, strict=True)) < 0.03
    assert d.ms > 0
    assert len(FigureFinder().find(Picture.of(scene.draw(2), 0), 0.5)) == 2


def test_the_registry_refuses_what_it_can_t_stand_behind(tmp_path, store):
    r = Registry(store.folder / "models")
    model, manifest = tiny_model.make(tmp_path)
    with pytest.raises(ModelProblem, match="SHA-256"):
        r.add(*[tiny_model.make(tmp_path / "x", sha256="0" * 64)[i] for i in (0, 1)])
    for bad in ({"licence": ""}, {"name": "../up"}, {"file": "../../x.onnx"}, {"format": "yolo"}, {"person_class": -1}, {"runtimes": ["magic"]}, {"faces": True}):
        data = {**__import__("json").loads(manifest.read_text()), **bad}
        with pytest.raises(ModelProblem):
            read_manifest(data)
    m = r.add(model, manifest)
    with pytest.raises(ModelProblem, match="already"):
        r.add(model, manifest)
    r.use(m)
    r.path(m).write_bytes(r.path(m).read_bytes() + b"x")
    d, problem = models.load(r)
    assert d is None and "changed or is damaged" in problem


def test_wrong_shapes_and_going_back(tmp_path, store):
    r = Registry(store.folder / "models")
    first = r.add(*tiny_model.make(tmp_path))
    odd = r.add(*tiny_model.make(tmp_path, version="1.1.0", outputs=("boxes", "scores")))
    second = r.add(*tiny_model.make(tmp_path, version="2.0.0", measured={"where": "a test"}))
    models.try_model(r, first)
    with pytest.raises(ModelProblem, match="isn't an RF-DETR"):
        models.try_model(r, odd)
    r.use(first)
    r.use(second)
    assert r.active() == second and r.back() == first and r.active() == first and r.back() == second


def test_a_runtime_that_isn_t_there_says_so(tmp_path):
    model, _ = tiny_model.make(tmp_path)
    for k in KINDS[:3]:
        import onnxruntime

        if k.provider not in onnxruntime.get_available_providers():
            with pytest.raises(RuntimeProblem):
                Session(model, k, tmp_path)


def test_benchmark_compares_every_way_with_the_processor(tmp_path, store, capsys):
    from argparse import Namespace

    from realpass_edge.__main__ import benchmark

    with pytest.raises(ModelProblem, match="Choose a model first"):
        benchmark(store, Namespace(seconds=0))
    r = Registry(store.folder / "models")
    r.use(r.add(*tiny_model.make(tmp_path)))
    assert benchmark(store, Namespace(seconds=0)) == 0
    said = capsys.readouterr().out
    assert "Processor: " in said and said.count("pictures a second") == len(offered())
    assert said.count("The same answers as the processor: off by 0.0") == len(offered()) - 1


@pytest.mark.parametrize("wrong", [lambda boxes, scores: (boxes, scores + 0.5), lambda boxes, scores: (boxes * 0.8, scores), lambda boxes, scores: (boxes, scores * np.nan)])
def test_a_fast_engine_with_wrong_answers_is_never_used(tmp_path, store, monkeypatch, wrong):
    """It happened: OpenVINO in onnxruntime-openvino 1.24.1 finds one person in four with RF-DETR, without any error."""
    from realpass_edge.ai import runtime

    fast, plain = next(k for k in KINDS if k.id == "tensorrt"), next(k for k in KINDS if k.id == "cpu")

    class Pretends(Session):
        def __init__(self, model, kind, cache, threads=0):
            super().__init__(model, plain, cache, threads)
            self.kind = kind

        def run(self, inputs, outputs):
            out = super().run(inputs, outputs)
            return list(wrong(*out)) if self.kind is fast and broken else out

    monkeypatch.setattr(runtime, "offered", lambda: [fast, plain])
    monkeypatch.setattr(runtime, "Session", Pretends)
    r = Registry(store.folder / "models")
    r.use(r.add(*tiny_model.make(tmp_path)))
    broken = False
    d, problem = models.load(r)
    assert d.runtime == "tensorrt" and not problem and not d.passed_over
    broken = True
    d, problem = models.load(r)
    assert d.runtime == "cpu" and not problem and "gives other answers than the processor" in d.passed_over[0]
    d, problem = models.load(r, "tensorrt")
    assert d.runtime == "cpu", "not even when somebody asks for it"
