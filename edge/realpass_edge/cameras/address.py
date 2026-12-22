"""Which addresses the gateway will ever connect to for a camera: only ones inside the school's own network."""

from __future__ import annotations

import ipaddress
import os
import re
from urllib.parse import quote

NOT_LOCAL = "That address isn't inside the school's network. Type the camera's own IP address, for example 10.0.4.21."


def check_host(host: str) -> str:
    """
    An IP address, not a name: a name can be pointed somewhere else later.
    Link-local addresses are left out because cloud machines keep their own
    sign-in details at one of them.
    """
    try:
        ip = ipaddress.ip_address(host.strip())
    except ValueError:
        raise ValueError(NOT_LOCAL) from None
    if ip.is_loopback and os.environ.get("REALPASS_EDGE_ALLOW_LOOPBACK") == "1":  # only for trying things out on one computer
        return str(ip)
    private = ip.is_private and not (ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved)
    if not private:
        raise ValueError(NOT_LOCAL)
    return str(ip)


def check_port(port: object) -> int:
    if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError("The port must be a number from 1 to 65535.")
    return port


_PATH = re.compile(r"^/[A-Za-z0-9._~!$&'()*+,;=:@%/?\-\[\]]{0,300}$")


def check_path(path: str) -> str:
    if not _PATH.match(path) or ".." in path:
        raise ValueError("The stream's path must start with / and can't have spaces.")
    if re.search(r"(^|[?&])(user|username|usr|pwd|pass|password|auth)=", path, re.I):
        raise ValueError("Don't put a user name or password in the path. There are separate boxes for them.")
    return path


def stream_url(host: str, port: int, path: str, user: str = "", password: str = "") -> str:
    """Built only at the moment of connecting. Never stored, logged or sent."""
    host = check_host(host)
    at = f"{quote(user, safe='')}:{quote(password, safe='')}@" if user else ""
    where = f"[{host}]" if ":" in host else host
    return f"rtsp://{at}{where}:{check_port(port)}{check_path(path)}"
