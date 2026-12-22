"""
A small RTSP camera for tests. FFmpeg encodes a drawn scene to H.264, and this
sends it to whoever asks, over TCP, like a real camera. It asks for a user name
and password, and counts who is connected.
"""

import base64
import re
import shutil
import socket
import subprocess
import threading
import time

from realpass_edge.cameras.synthetic import DEMO

HAVE_FFMPEG = shutil.which("ffmpeg") is not None


class FakeRtsp:
    def __init__(self, scene=DEMO, fps=10, user="viewer", password="s3cret-pass", path="/stream2"):
        self.scene, self.fps, self.user, self.password, self.path = scene, fps, user, password, path
        self.viewers = 0
        self.refused = 0
        self.asked = []
        self.paused = False
        self._clients = {}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._rtp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._rtp.bind(("127.0.0.1", 0))
        self._listen = socket.create_server(("127.0.0.1", 0))
        self.port = self._listen.getsockname()[1]
        w, h = scene.size
        self._ff = subprocess.Popen(
            ["ffmpeg", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-", "-an", "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-g", str(fps), "-pix_fmt", "yuv420p", "-f", "rtp", f"rtp://127.0.0.1:{self._rtp.getsockname()[1]}?pkt_size=1200"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
        )
        self.began = time.monotonic()
        for f in (self._feed, self._spread, self._accept):
            threading.Thread(target=f, daemon=True).start()

    def _feed(self):
        n = 0
        while not self._stop.is_set():
            if not self.paused:
                try:
                    self._ff.stdin.write(self.scene.draw(time.monotonic() - self.began).tobytes())
                    self._ff.stdin.flush()
                except (BrokenPipeError, ValueError):
                    return
            n += 1
            time.sleep(max(0, self.began + n / self.fps - time.monotonic()))

    def _spread(self):
        self._rtp.settimeout(0.5)
        while not self._stop.is_set():
            try:
                packet = self._rtp.recv(65000)
            except TimeoutError:
                continue
            except OSError:
                return
            with self._lock:
                clients = list(self._clients)
            for c in clients:
                try:
                    c.sendall(b"$\x00" + len(packet).to_bytes(2, "big") + packet)
                except OSError:
                    self._forget(c)

    def _forget(self, c):
        with self._lock:
            if self._clients.pop(c, None):
                self.viewers -= 1

    def _accept(self):
        while not self._stop.is_set():
            try:
                c, _ = self._listen.accept()
            except OSError:
                return
            threading.Thread(target=self._talk, args=(c,), daemon=True).start()

    def _talk(self, c):
        f = c.makefile("rb")
        try:
            while line := f.readline():
                if line[:1] == b"$":
                    continue
                verb, uri = (line.decode("latin1").split() + ["", ""])[:2]
                head = {}
                while (h := f.readline().decode("latin1").strip()) != "":
                    k, _, v = h.partition(":")
                    head[k.lower()] = v.strip()
                self.asked.append(verb)
                cseq = head.get("cseq", "1")
                say = lambda code, more="", body="", cseq=cseq: c.sendall(f"RTSP/1.0 {code}\r\nCSeq: {cseq}\r\n{more}{f'Content-Length: {len(body)}' + chr(13) + chr(10) if body else ''}\r\n{body}".encode())
                want = "Basic " + base64.b64encode(f"{self.user}:{self.password}".encode()).decode()
                if verb == "OPTIONS":
                    say("200 OK", "Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n")
                elif self.user and head.get("authorization") != want:
                    self.refused += 1
                    say("401 Unauthorized", 'WWW-Authenticate: Basic realm="camera"\r\n')
                elif verb == "DESCRIBE":
                    if not re.sub(r"^rtsp://[^/]+", "", uri).startswith(self.path):
                        say("404 Not Found")
                        continue
                    sdp = "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=camera\r\nc=IN IP4 0.0.0.0\r\nt=0 0\r\na=control:*\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1\r\na=control:trackID=0\r\n"
                    say("200 OK", f"Content-Base: {uri}/\r\nContent-Type: application/sdp\r\n", sdp)
                elif verb == "SETUP":
                    say("200 OK", "Session: 1\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n")
                elif verb == "PLAY":
                    say("200 OK", "Session: 1\r\n")
                    with self._lock:
                        self._clients[c] = True
                        self.viewers += 1
                elif verb == "TEARDOWN":
                    say("200 OK", "Session: 1\r\n")
                    return
                else:
                    say("200 OK", "Session: 1\r\n")
        except (OSError, ValueError):
            pass
        finally:
            self._forget(c)
            c.close()

    def drop_everyone(self):
        with self._lock:
            clients = list(self._clients)
        for c in clients:
            c.shutdown(socket.SHUT_RDWR)
            self._forget(c)

    def close(self):
        self._stop.set()
        self._listen.close()
        self._rtp.close()
        self._ff.stdin.close()
        self._ff.kill()
        self._ff.wait()
