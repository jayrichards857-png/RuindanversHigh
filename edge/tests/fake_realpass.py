"""A stand-in for the RealPass server that can fail on purpose. The real one is used in tests/e2e/gateway.cjs."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from realpass_edge.clock import iso


class FakeRealPass:
    def __init__(self):
        self.key = "rpd_first-key-of-the-test"
        self.now = lambda: __import__("time").time() * 1000
        self.config = {"schema_version": "1.0", "config_version": 1, "mode": "test", "cameras": []}
        self.events, self.heartbeats, self.lists, self.paths = {}, [], [], []
        self.doubles = 0
        self.fail = {}
        """path -> list of (status, body) to answer first"""
        self.lose_answers = 0
        self.poison = None
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def _answer(self, status, data, more=None):
                raw = data if isinstance(data, bytes) else json.dumps(data).encode()
                self.send_response(status)
                self.send_header("content-length", str(len(raw)))
                for k, v in (more or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self):
                self._do(None)

            def do_POST(self):
                self._do(json.loads(self.rfile.read(int(self.headers["content-length"]))))

            def _do(self, body):
                outer.paths.append(self.path)
                if outer.fail.get(self.path):
                    return self._answer(*outer.fail[self.path].pop(0))
                name = self.path.rsplit("/", 1)[1]
                if name == "enroll":
                    return self._answer(200, {"device_id": "dev_1", "device_name": "Test gateway", "key": outer.key})
                if self.headers["authorization"] != f"Bearer {outer.key}":
                    return self._answer(401, {"error": "This device isn't known."})
                answer = {"heartbeat": outer.on_heartbeat, "config": outer.on_config, "inventory": outer.on_inventory, "key": outer.on_key, "events": outer.on_events}[name](body)
                if name == "events" and outer.lose_answers:
                    # It arrived, but the sender never hears that.
                    outer.lose_answers -= 1
                    self.close_connection = True
                    return self.connection.close()
                self._answer(*answer)

        self._s = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self._s.daemon_threads = True
        self._s.handle_error = lambda *_: None
        self.url = f"http://127.0.0.1:{self._s.server_port}"
        threading.Thread(target=self._s.serve_forever, daemon=True).start()

    def on_heartbeat(self, body):
        self.heartbeats.append(body)
        return 200, {"server_time": iso(self.now()), "mode": self.config["mode"], "config_version": self.config["config_version"]}

    def on_config(self, _):
        return 200, self.config

    def on_inventory(self, body):
        self.lists.append(body)
        return 200, {"cameras": [{"key": c["key"], "camera_id": f"cam_{c['key'][4:]}"} for c in body["cameras"]]}

    def on_key(self, _):
        self.key = "rpd_second-key-of-the-test"
        return 200, {"key": self.key}

    def on_events(self, body):
        if self.poison and any(self.poison(e) for e in body["events"]):
            return 400, {"error": "This can't be read."}
        for e in body["events"]:
            self.doubles += e["event_id"] in self.events
            self.events[e["event_id"]] = e
        return 200, {"accepted": len(body["events"]), "duplicates": 0, "rejected": [], "server_time": iso(self.now())}

    def close(self):
        self._s.shutdown()
        self._s.server_close()
