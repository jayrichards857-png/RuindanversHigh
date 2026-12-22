# Cameras and sensors

RealPass can use two kinds of devices at a real school. Both send **numbers only**.

| | Doorway sensor | Gateway with cameras |
|---|---|---|
| Where | Bathroom entrances | Hallways, stairwells, entrances, the cafeteria |
| What it is | A small sensor **without a camera** (a light beam, a depth or heat sensor) | A computer at the school that reads the school's existing cameras |
| What it says | "One in", "one out" | "About 6 people here", "3 went this way", "this camera is covered" |
| Tested with real hardware | **No** | **No.** Tested with a stand-in camera and a live stream |

In the demo schools all of this is made up, and every screen says so.

## What is never done

These are built in. There is no setting for them.

- **No camera at a bathroom, its entrance, a locker room or a changing area.** Three things stop it: names that sound like one are refused, areas for cameras can't be private places, and an administrator has to confirm for every camera that none is in view. That last step is a person's word. The software can't recognize a bathroom door in a picture.
- **No faces, no names, no recognizing anybody again.** To see that someone crossed a line, a person in the picture gets a number for at most 30 seconds, from their position and direction alone. It exists inside one camera's view and never leaves the gateway.
- **No link between a camera and a student's bathroom visits.** RealPass keeps no list of those at all once a pass has ended ([database.md](database.md)).
- **No video in RealPass.** Not live, not recorded, not on request. Staff keep using the school's own camera system.
- **No picture on a disk.** Pictures are looked at in memory and dropped. The one still picture for drawing areas goes from memory to the browser of whoever installs it, on the gateway's own page, and is saved nowhere.

## How it fits together

```mermaid
flowchart LR
  subgraph School network
    C["IP cameras"] -- RTSP --> G["Gateway<br/>edge/"]
    D["DVR or encoder<br/>with analog cameras"] -- RTSP --> G
    S["Setup page<br/>only in this network"] --- G
  end
  T["Doorway sensor"] -- "HTTPS, its own key" --> R["RealPass"]
  G -- "HTTPS, its own key<br/>numbers only" --> R
```

The gateway always calls RealPass, never the other way around. Nothing at the school has to be opened to the internet.

| On the gateway | In RealPass |
|---|---|
| Addresses and passwords of cameras, encrypted | A camera's name, make and model |
| Areas and lines drawn on the picture | Which area of the building each one shows, and what it is used for |
| Finding people, counting | Who confirmed the view, when, and every change of the setup |

## Installing a gateway

Which computer, which cameras and which model: [hardware.md](hardware.md). You need Linux.

**1. Prepare the network.** Put cameras and gateway in their own part of the network. The gateway needs to reach the cameras (usually ports 554 and 80) and RealPass (port 443). Nothing else, and nothing from outside needs to reach it. Give it its own user on each camera, with the right to *watch* and nothing more.

**2. Install it.** With Docker, in the folder `edge/`:

```bash
docker compose -f deploy/compose.yaml build
```

```bash
docker compose -f deploy/compose.yaml run --rm gateway password
```

```bash
GATEWAY_IP=10.0.4.2 docker compose -f deploy/compose.yaml up -d
```

`GATEWAY_IP` is the gateway's own address in the school's network. Without it the setup page only opens on the gateway itself. Without Docker: make a Python environment in `/opt/realpass-edge`, install `edge/` with the extra `cpu` or `cuda`, make a user `realpass-edge`, and use [`edge/deploy/realpass-edge.service`](../edge/deploy/realpass-edge.service).

**3. Give it a model** ([hardware.md](hardware.md#the-model-that-finds-people)). Without one it can only watch whether cameras work, and take the counts of cameras that count by themselves.

**4. Check it.** `realpass-edge doctor` says what works and what doesn't.

**5. Sign it up.** In RealPass: **Cameras and sensors → Connect cameras → Make a sign-up code**. On the gateway: open `https://10.0.4.2:8480`. The browser warns about the certificate, because the gateway made it itself: compare the fingerprint with the one in the gateway's log. Then type RealPass's address and the code. It works once, for an hour.

**6. Add cameras** on the setup page:

| You have | Choose | Good to know |
|---|---|---|
| IP cameras with ONVIF | **Look for cameras**, or type the address, then **Ask the camera** | It asks what the camera is and which streams it has. It never changes a setting |
| IP cameras without ONVIF | "IP camera, only a stream address" | The path is in the camera's manual |
| Analog cameras on a DVR | "Analog camera on a recorder" and the channel's number | Fills in the usual path for Hikvision, Dahua and Axis. **From their documentation, not tried on devices** |
| Analog cameras on an encoder | "Analog camera on an encoder" | The same |

Take a **small stream** (about 640 × 360). It's enough, and the gateway can handle more cameras. A camera is saved only after a picture arrived.

**7. Draw.** Take one picture and draw the **floor people stand on** as an area, or a **line** across a passage. The arrow shows which way counts as "in".

**8. Switch it on in RealPass.** Look at each camera's view in your own camera system, then **Confirm the view**. Choose the uses, say which area of the building each drawn area shows, and **Save and switch on**. The gateway picks it up within half a minute.

**9. Measure, in test mode.** A new gateway is in test mode: you can read what it sends, and nothing else in RealPass uses it. Stand there and count too (**Compare with your own count** on the setup page): at least 20 times for an area, at busy and quiet moments, and one whole break for a line. Only the two numbers are kept (`realpass-edge compared` lists them). **Go live** only when the difference is one you can live with.

When everything is set up, turn the setup page off (`run --no-page`).

## What a camera can be used for

| Use | What it needs | What it says | State |
|---|---|---|---|
| Camera health | | Works, slow, doesn't send | |
| Blocked or moved camera | | Covered, dark, turned away, frozen. While so, its numbers aren't used | |
| People in an area | An area | About how many people | |
| Crowding | An area, and a limit for that area of the building | An alert after a minute over the limit | |
| Doorway count | A line | In and out of a room such as the library. **Never a bathroom** | |
| Movement flow | A line | Totals per 15 minutes | |
| Unusual safety events | An area | A crowd that forms quickly, someone on the floor, someone in a closed area | **Test mode only.** Nobody has measured how often it is wrong |

**Cameras that count by themselves.** If a camera has a counting rule, draw nothing: choose "Line the camera counts itself" and type the rule's name. RealPass never switches such a rule on. Its numbers count as "medium" reliable at best.

A hallway that doesn't move isn't a broken camera. "Frozen" needs five minutes of *exactly* the same picture, which a real camera never sends, because its picture always has a little noise.

## Doorway sensors

**Cameras and sensors → Doorway counters**: choose the bathrooms it counts for, copy the key (shown once) into the sensor. What it sends: [api.md](api.md#doorway-sensors-and-gateways-a-device-key-not-a-person). Each count needs an id made by the sensor, so that sending it again after a lost connection counts nobody twice. A heartbeat once a minute tells RealPass that it works. Without heartbeats RealPass can't tell a quiet door from a dead sensor, and says so.

Counts drift. When a room is found empty, **Correct occupancy** or a check in Secure Mode starts the count again.

## When the connection is lost

| What fails | What happens |
|---|---|
| Internet | The gateway keeps counting and keeps up to 100,000 messages on its disk. It sends them later, each once. Older than 24 hours: dropped |
| RealPass | The same |
| One camera | Only that one is "unavailable". It tries again by itself |
| The gateway | After three minutes without a heartbeat, all its areas are "unavailable" |
| The gateway's clock is wrong | It uses RealPass's time |

None of these ever turns into "empty": [secure-mode.md](secure-mode.md).

## Taking a camera or gateway away

- **One camera:** "Take back and stop" in RealPass. The gateway stops within half a minute.
- **A gateway:** **Turn off** in RealPass. Its key stops working at once, and it switches its own cameras off the next time it calls. To be sure right now, unplug it.
- **A camera was moved or has a new address:** confirm its view again. A new address always counts as a new camera.
- **A stolen gateway:** turn it off in RealPass and change the cameras' passwords. They are encrypted on its disk, but the key lies next to them unless you keep it elsewhere (`REALPASS_EDGE_SECRET_FILE`). Encrypt the disk.

## Updating and going back

Build the new version, start it, look at **Cameras and sensors**. To go back, start the image from before: settings stay readable. `realpass-edge model back` returns to the model from before. In RealPass, **Earlier versions** goes back to an earlier setup of a gateway.

## Something isn't right

| You see | Look at |
|---|---|
| "The camera refused the user name or password" | The camera's own user. Some makes need a separate ONVIF user |
| "Nothing answers at that address and port" | The network: can the gateway reach it? |
| No camera is found | Discovery only works in the same part of the network, and many cameras have it off. Type the address |
| `doctor`: "gives other answers than the processor" | The fast engine is wrong with this model. The gateway already uses the processor instead. Try another version of the engine |
| "The gateway can't keep up" | Smaller streams, fewer uses, a stronger computer |
| "Looks turned away" although it isn't | The view really changed (a new wall, a big poster). Restart the gateway: it learns the view again |
| A count that is always too high or low | The area: draw the *floor*, not the wall. People count by their feet |

The gateway's log never has addresses or passwords in it.

**One thing it can't notice:** if a camera is turned *while the gateway is off*, the new view is taken as the normal one. Look at the views after every power cut.
