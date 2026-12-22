"""
Makes the two files the gateway needs from RF-DETR: the model and its manifest.
Run it on any computer, not on the gateway: it needs several GB of packages.

    python -m venv export && export/bin/pip install 'rfdetr[onnx]==1.13.2'
    export/bin/python tools/export_rf_detr.py nano out/

Then, on the gateway:

    realpass-edge model add out/rf-detr-nano.onnx out/rf-detr-nano.json

Only Nano, Small, Medium and Large are offered: their code and weights are
Apache 2.0. The others have a licence that doesn't allow this use without a
contract with Roboflow.
"""

import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

SIZES = {"nano": ("RFDETRNano", 384), "small": ("RFDETRSmall", 512), "medium": ("RFDETRMedium", 576), "large": ("RFDETRLarge", 704)}

p = argparse.ArgumentParser()
p.add_argument("size", choices=SIZES)
p.add_argument("out", type=Path)
p.add_argument("--untrained", action="store_true", help="random weights, only for testing the format and the speed")
a = p.parse_args()

from importlib.metadata import version  # noqa: E402

import rfdetr  # noqa: E402 - takes long, so only after the arguments were checked

name, side = SIZES[a.size]
model = getattr(rfdetr, name)(device="cpu", **({"pretrain_weights": None} if a.untrained else {}))
title = f"rf-detr-{a.size}{'-untrained' if a.untrained else ''}"
a.out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    model.export(output_dir=tmp, format="onnx")
    (made,) = Path(tmp).rglob("*.onnx")
    shutil.copyfile(made, a.out / f"{title}.onnx")
manifest = {
    "name": title,
    "version": version("rfdetr"),
    "file": "model.onnx",
    "sha256": hashlib.sha256((a.out / f"{title}.onnx").read_bytes()).hexdigest(),
    "licence": "Apache-2.0",
    "source": f"rfdetr {version('rfdetr')}, {'random weights, not trained' if a.untrained else 'weights trained on COCO by Roboflow'}",
    "format": "rf-detr",
    "input": {"width": side, "height": side},
    "person_class": 1,
}
(a.out / f"{title}.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(f"{a.out / title}.onnx and .json are ready.")
