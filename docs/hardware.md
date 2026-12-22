# Hardware: what works, what was tested

**Short answer: nothing here was tested on a real camera, a real recorder, a graphics card or a Jetson.** The software for them is written and tested against stand-ins. This page says exactly how far that goes, so that you can decide what to buy and what to try first.

🟢 tested here · 🟡 written, never tried on the real thing · 🔴 not built

## Computers

| | State | What was really done |
|---|---|---|
| Intel or AMD processor | 🟢 | All tests, and trained RF-DETR Nano on a real video, live |
| Intel processor with OpenVINO | 🔴 | **Wrong answers.** With `onnxruntime-openvino` 1.24.1, the newest in December 2026, RF-DETR Nano found 19 of 73 people instead of 68, without any error. The gateway notices and uses the plain processor. Install the extra `cpu`, not `openvino` |
| Intel graphics | 🔴 | The gateway asks OpenVINO for the processor only |
| ARM processor | 🟡 | All packages exist for it. Not started on one |
| NVIDIA graphics card (CUDA, TensorRT) | 🟡 | The option names were checked against ONNX Runtime's own files. Never ran on a card |
| **NVIDIA Jetson** | 🟡 | A recipe exists ([`Dockerfile.jetson`](../edge/deploy/Dockerfile.jetson)). **Never built, never ran** |
| NVIDIA DeepStream | 🔴 | See below |

**What starts isn't what runs.** ONNX Runtime likes to fall back to the processor without a word. The gateway checks after loading what is really used, says so (`realpass-edge doctor`), and reports it to RealPass.

**What runs isn't always right.** The OpenVINO case above gave no error at all. So at every start the gateway shows two made-up pictures to the fast engine and to the processor, and refuses the fast one if their answers differ. `doctor` and `benchmark` say so. This will matter most on the first Jetson.

### How fast

`realpass-edge benchmark` on 4 cores of a cloud server (Intel Xeon), December 2026, plain processor:

| Model | Pictures a second |
|---|---|
| RF-DETR Nano (384 × 384) | 8 to 11 |
| RF-DETR Small (512 × 512) | 5 |

An area needs about 2 pictures a second, a line 6. So a computer like that handles **about four cameras with areas, or one with a line**, with Nano. One camera with two lines and an area was tried live: two thirds of the computer were busy. Four cameras at once were not tried. A small office computer will be slower. **We have no number for a Jetson.** Measure before you buy more than one.

### Jetson: check these first

- NVIDIA's own pages disagree about which DeepStream belongs to which JetPack 7 version. Go by the release notes of the version you install.
- JetPack 6 comes with Python 3.10 and JetPack 7 with 3.12. The gateway is tested on both (on an ordinary computer).
- ONNX Runtime from PyPI has no TensorRT for Jetson. You need a build made for your JetPack.
- The first start builds the TensorRT engine. That can take minutes. It is kept for the next start.
- TensorRT runs in half precision here. `benchmark` says how far its answers are from the processor's.

### Why no DeepStream

It is built for many streams on one NVIDIA device and could be faster there. But its trackers include ones that go by what people look like, its licence and versions are tied to NVIDIA's software, and none of it can be built or tested without the hardware. If a Jetson with the current software is too slow for a school, that is the moment to add it, as another engine in `edge/realpass_edge/ai/runtime.py`.

## Cameras

| | State | What was really done |
|---|---|---|
| RTSP with H.264 | 🟢 | A real RTSP connection to a stand-in camera with a real H.264 stream: sign-in, wrong password, lost connection, a camera that stops |
| RTSP with H.265, MJPEG | 🟡 | FFmpeg reads them. Not tried |
| RTSP over TLS, SRTP | 🔴 | Camera and gateway belong in their own part of the network |
| ONVIF: what are you, which streams | 🟡 | Against a stand-in written from the standard, with the older and the newer media service |
| ONVIF: finding cameras | 🟡 | Reading answers is tested. Never tried with a camera in a network |
| ONVIF: counts the camera makes itself | 🟡 | Against a stand-in. Makers name these differently. Expect to adjust it |
| Hikvision, Dahua, Axis recorders and encoders | 🟡 | The usual path for a channel, from their documentation |
| USB cameras | 🔴 | |

**ONVIF profiles.** Ask for **Profile T**: ONVIF stops certifying the older Profile S in March 2027. Profile M is about data from the camera's own analytics. A camera with it is more likely to work with "counts itself", but that isn't a promise. RealPass reads what a camera says about its profiles and shows it.

**Sign-in.** ONVIF asks for an old kind of signature (SHA-1) and most cameras talk plain HTTP. That is the standard's weakness, and the reason for a separate network and a camera user with few rights.

## Doorway sensors

🟡 Anything that can send HTTPS with a key works in principle, if it follows [`edge/contract`](../edge/contract). **No product was tried.** It must not have a camera. Ask the maker: Does it make pictures at any moment? Can it send an id with each count and a heartbeat? How accurate is it when two people walk side by side?

## The model that finds people

None is included: which one a school uses is a choice with a licence and an accuracy behind it, and somebody has to stand behind both.

**Recommended to try first: RF-DETR Nano.** Its code and weights (Nano, Small, Medium, Large) are Apache 2.0. The gateway's result was compared with RF-DETR's own code, number by number: the same. Get it with [`edge/tools/export_rf_detr.py`](../edge/tools/export_rf_detr.py); the top of the file says how. Then:

```bash
realpass-edge model add rf-detr-nano.onnx rf-detr-nano.json
```

```bash
realpass-edge model use rf-detr-nano 1.13.2
```

**Not used, on purpose:** Ultralytics YOLO (its licence needs a contract for a product like this), RF-DETR's other sizes (a licence that doesn't allow this), and anything that recognizes people again by their looks.

### What one video showed

Trained RF-DETR Nano in the gateway, on a public test video: 80 seconds outdoors, from a fixed camera above, 2 to 9 people walking in daylight (`vtest.avi` from OpenCV). People were counted by eye first, then by the gateway.

| | By eye | The gateway |
|---|---|---|
| People in view, at 12 moments | 73 | 68 found (93%). The five it missed were all hidden behind a pole or another person |
| Crossing the first line | 17, and one person on the line at the end | 18, each at the right moment |
| Crossing the second line | 33 | 33, each at the right moment |

**Read this carefully before you quote it.** It is *one easy video*. It is not a hallway, not dark, not crowded. The person who counted by eye also wrote the program. And the first line was used to improve it: before that it had missed 4 of 17, whenever two people passed each other right on the line. The second line was counted before the program saw it.

It shows that the parts work together with real people. **It doesn't tell you how good it is at your school.** 200 students at the bell are a different thing: people hide each other, and it will count too few. That is what test mode and "Compare with your own count" are for. If somebody measured a model properly, write it into the manifest under `measured`. Only then can RealPass call its numbers "high" reliable.

## Licences to look at before selling this

- **FFmpeg.** The gateway reads video with PyAV. Its ready-made package contains FFmpeg *with x264 and x265, which are GPL*. The gateway doesn't use those two, but whoever gives the finished program to others passes them on. Ask a lawyer, or build PyAV with an FFmpeg without them.
- **H.264 and H.265** are patented in some countries. Ask the same lawyer.
- **RF-DETR** and ONNX Runtime allow commercial use. Keep their licence texts.

## What to try first, in this order

1. One IP camera with Profile T, one ordinary computer, in an office. Not at a school.
2. The same on a Jetson: does `doctor` say TensorRT? How many pictures a second?
3. One recorder with analog cameras.
4. One doorway sensor at an office door, with someone counting for an hour.
5. Only then an empty school, then one hallway in test mode.
