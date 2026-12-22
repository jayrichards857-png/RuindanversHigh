"""
Makes a real, very small ONNX model with the inputs and outputs of an RF-DETR
export. It finds the light figures that the drawn camera shows. It is for tests:
it knows nothing about real people.
"""

import hashlib
import json
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

W, H = 160, 96
FIG_W, FIG_H = 8, 21


def make(folder: Path, name="tiny", version="1.0.0", outputs=("dets", "labels"), **manifest) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    ny, nx = H - FIG_H + 1, W - FIG_W + 1
    n = ny * nx
    ys, xs = np.mgrid[0:ny, 0:nx]
    boxes = np.stack([(xs + FIG_W / 2) / W, (ys + FIG_H / 2) / H, np.full(xs.shape, FIG_W / W), np.full(xs.shape, FIG_H / H)], -1).reshape(1, n, 4).astype(np.float32)
    const = lambda k, v: numpy_helper.from_array(np.array(v), k)
    init = [
        const("std", np.array([0.229, 0.224, 0.225], np.float32).reshape(1, 3, 1, 1)),
        const("mean", np.array([0.485, 0.456, 0.406], np.float32).reshape(1, 3, 1, 1)),
        const("axis", np.array([1], np.int64)),
        const("flat", np.array([1, n, 1], np.int64)),
        const("cut", np.float32(228 / 255)),
        const("every", np.array([0, 1, 2, 3], np.int64)),
        const("zero", np.float32(0)),
        const("steep", np.float32(120)),
        const("no", np.full((1, n, 1), -12, np.float32)),
        const("all_boxes", boxes),
    ]
    nodes = [
        helper.make_node("Mul", ["input", "std"], ["a"]),
        helper.make_node("Add", ["a", "mean"], ["b"]),
        helper.make_node("ReduceMean", ["b", "axis"], ["c"], keepdims=1),
        helper.make_node("AveragePool", ["c"], ["d"], kernel_shape=[FIG_H, FIG_W]),
        helper.make_node("Reshape", ["d", "flat"], ["e"]),
        helper.make_node("Sub", ["e", "cut"], ["f"]),
        helper.make_node("Mul", ["f", "steep"], ["person"]),
        helper.make_node("Concat", ["no", "person", "no"], [outputs[1]], axis=2),
        # The boxes never change, but a model whose output doesn't depend on the picture is refused by OpenVINO.
        helper.make_node("ReduceMean", ["c", "every"], ["g"], keepdims=0),
        helper.make_node("Mul", ["g", "zero"], ["h"]),
        helper.make_node("Add", ["all_boxes", "h"], [outputs[0]]),
    ]
    f = TensorProto.FLOAT
    graph = helper.make_graph(nodes, "tiny", [helper.make_tensor_value_info("input", f, [1, 3, H, W])], [helper.make_tensor_value_info(outputs[0], f, [1, n, 4]), helper.make_tensor_value_info(outputs[1], f, [1, n, 3])], init)
    model = folder / f"{name}-{version}.onnx"
    onnx.save(helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=10), str(model))
    data = {"name": name, "version": version, "file": "model.onnx", "sha256": hashlib.sha256(model.read_bytes()).hexdigest(), "licence": "MIT", "source": "made by tests/tiny_model.py", "format": "rf-detr", "input": {"width": W, "height": H}, "person_class": 1, **manifest}
    path = folder / f"{name}-{version}.json"
    path.write_text(json.dumps(data))
    return model, path
