"""
Analog cameras. They have no network connection of their own: a recorder (DVR)
or an encoder turns each channel into a stream. The path of a channel differs
per brand. These come from the makers' own instructions. None was tried on a
real device here, so setup always checks that a picture arrives.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Brand:
    name: str
    path: str
    main: str
    small: str
    source: str


BRANDS: dict[str, Brand] = {
    "hikvision": Brand("Hikvision recorder or encoder", "/Streaming/Channels/{channel}{stream}", "01", "02", "dvr"),
    "dahua": Brand("Dahua recorder or encoder", "/cam/realmonitor?channel={channel}&subtype={stream}", "0", "1", "dvr"),
    "axis": Brand("Axis encoder", "/axis-media/media.amp?camera={channel}&videocodec=h264{stream}", "", "&resolution=640x360", "encoder"),
}


def channel_path(brand: str, channel: int, small: bool = True) -> str:
    """The smaller stream is enough for counting people and easier on the recorder."""
    if brand not in BRANDS:
        raise ValueError("Unknown brand. Choose another one and type in the path yourself.")
    if isinstance(channel, bool) or not isinstance(channel, int) or not 1 <= channel <= 256:
        raise ValueError("The channel must be a number from 1 to 256.")
    b = BRANDS[brand]
    return b.path.format(channel=channel, stream=b.small if small else b.main)
