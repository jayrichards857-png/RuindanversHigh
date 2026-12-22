import os
import sys
import time
from pathlib import Path

import pytest

os.environ["REALPASS_EDGE_ALLOW_LOOPBACK"] = "1"
sys.path.insert(0, str(Path(__file__).parent))

from realpass_edge import log  # noqa: E402
from realpass_edge.store import Store  # noqa: E402

log.setup("INFO")


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path / "data")


def until(what, seconds=15.0, step=0.05):
    """Waits for something to become true and gives it back."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        got = what()
        if got:
            return got
        time.sleep(step)
    raise AssertionError("It didn't happen in time")
