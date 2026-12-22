# The RealPass gateway

Runs on a computer at the school, reads the school's own cameras, and sends RealPass numbers. Pictures stay in memory and are never saved.

- Installing and using it: [docs/cameras-and-sensors.md](../docs/cameras-and-sensors.md)
- Which hardware, which model: [docs/hardware.md](../docs/hardware.md)
- What it may send: [contract](contract/README.md)

## How it is built

| File | What it does |
|---|---|
| `gateway.py` | Everything together: gets the setup, starts and stops cameras, sends what waits |
| `worker.py` | One camera: newest picture, look, count, forget |
| `cameras/` | Reading streams (`reader.py`), asking ONVIF cameras, recorders' paths, a made-up camera |
| `ai/` | Models and their licences (`registry.py`), what they run on (`runtime.py`), finding people, following them for at most 30 seconds |
| `modules/` | One file per use: areas, lines, blocked or moved cameras, safety events, cameras that count by themselves |
| `outbox.py` | Messages wait here on disk until RealPass has them |
| `setup_page.py`, `.html` | The page for whoever installs it |
| `store.py` | Settings, and encrypted passwords |

**Rules that must stay true.** Each has a test.

1. Only cameras in RealPass's setup are looked at. No setup, no pictures.
2. A picture never reaches a disk, a log or RealPass (`tests/test_privacy.py`).
3. Only `setup_page.py` can turn a picture into a file format, for one person who asked.
4. Following goes by position and direction. Nothing about looks, nothing across cameras, 30 seconds at most.
5. When a picture can't be trusted, no number is sent. Never a zero.
6. An address or password never leaves the gateway or gets into a log.
7. A fast engine is used only while it gives the processor's answers.

## Working on it

Needs Python 3.10 or newer and FFmpeg (only for the tests).

```bash
python -m venv .venv && .venv/bin/pip install -e '.[cpu,test]'
```

```bash
.venv/bin/ruff check . && .venv/bin/pytest
```

The tests start a small RTSP camera with a real H.264 stream, an ONVIF stand-in and a RealPass that fails on purpose. For everything together with a real RealPass, in the main folder:

```bash
npm run build && REALPASS_EDGE_PYTHON=edge/.venv/bin/python npm run test:e2e -- gateway
```

To try it by hand without a camera, add a "made-up camera" on the setup page.

### Adding a use

Copy a short file from `modules/`, start it in `worker.py`, and add it to `src/lib/cameras.ts` (its name and what it needs) and, if it sends something new, to the contract. A use whose accuracy nobody has measured belongs in test mode only, like `safety.py`.

### Updating packages

```bash
uv pip compile requirements.in --python-version 3.12 --python-platform x86_64-manylinux_2_28 --generate-hashes --no-annotate --custom-compile-command "see edge/README.md" -o requirements.txt
```
