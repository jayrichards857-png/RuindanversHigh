"""Starts a stand-in camera with ONVIF and a live stream, for the browser test. Says its ports, then takes orders: status, pause, go, quit."""

import json
import sys

from fake_onvif import FakeOnvif
from fake_rtsp import FakeRtsp

rtsp = FakeRtsp()
onvif = FakeOnvif(rtsp_port=rtsp.port)
print(json.dumps({"rtsp": rtsp.port, "onvif": onvif.port}), flush=True)
for order in sys.stdin:
    match order.strip():
        case "status":
            print(json.dumps({"viewers": rtsp.viewers}), flush=True)
        case "pause":
            rtsp.paused = True
        case "go":
            rtsp.paused = False
        case _:
            break
rtsp.close()
onvif.close()
