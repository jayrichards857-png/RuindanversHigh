"""
The parts of ONVIF the gateway needs: finding cameras, asking what they are and
where their stream is, and hearing what a camera counted by itself.

A camera is not trusted. Its answers are limited in size, read by a parser that
refuses tricks with XML, and an address it gives is only used when it is the
address of that same camera.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import re
import secrets
import socket
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit, urlunsplit
from xml.etree.ElementTree import Element
from xml.sax.saxutils import escape

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

from .address import check_host, check_path, check_port

MOST_BYTES = 1_000_000
NS = {
    "s": "http://www.w3.org/2003/05/soap-envelope",
    "a": "http://schemas.xmlsoap.org/ws/2004/08/addressing",
    "wsa": "http://www.w3.org/2005/08/addressing",
    "d": "http://schemas.xmlsoap.org/ws/2005/04/discovery",
    "tds": "http://www.onvif.org/ver10/device/wsdl",
    "trt": "http://www.onvif.org/ver10/media/wsdl",
    "tr2": "http://www.onvif.org/ver20/media/wsdl",
    "tev": "http://www.onvif.org/ver10/events/wsdl",
    "tan": "http://www.onvif.org/ver20/analytics/wsdl",
    "tt": "http://www.onvif.org/ver10/schema",
    "wsnt": "http://docs.oasis-open.org/wsn/b-2",
}
WSSE = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss"


class OnvifError(Exception):
    pass


def _parse(raw: bytes) -> Element:
    try:
        return ElementTree.fromstring(raw, forbid_dtd=True)
    except (ElementTree.ParseError, DefusedXmlException, ValueError, LookupError) as e:
        raise OnvifError("The camera's answer can't be read.") from e


def _text(e: Element | None, path: str) -> str:
    found = e.find(path, NS) if e is not None else None
    return (found.text or "").strip() if found is not None else ""


def _tidy(s: str, most: int = 60) -> str:
    """Names from a camera, without anything that could be an address or markup."""
    return re.sub(r"\s+", " ", re.sub(r"[^A-Za-z0-9 _.()+-]", " ", s)).strip()[:most]


# ------------------------------------------------------------------- finding


@dataclass
class Found:
    host: str
    port: int
    path: str
    name: str = ""
    hardware: str = ""
    profiles: list[str] = field(default_factory=list)


def _probe() -> bytes:
    return (
        f'<?xml version="1.0" encoding="UTF-8"?><e:Envelope xmlns:e="{NS["s"]}" xmlns:w="{NS["a"]}" xmlns:d="{NS["d"]}" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
        f'<e:Header><w:MessageID>uuid:{uuid.uuid4()}</w:MessageID><w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>'
        '<w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>'
        "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>"
    ).encode()


def read_match(raw: bytes, sender: str) -> Found | None:
    """One answer to a search. Kept only when the camera named its own address."""
    try:
        match = _parse(raw).find(".//d:ProbeMatch", NS)
    except OnvifError:
        return None
    if match is None:
        return None
    for address in _text(match, "d:XAddrs").split()[:10]:
        try:
            u = urlsplit(address)
            host = check_host(u.hostname or "")
            port = u.port or (443 if u.scheme == "https" else 80)
        except ValueError:
            continue
        if host != sender or u.scheme != "http":
            continue
        scopes = _text(match, "d:Scopes").split()
        value = lambda kind: next((_tidy(s.split(f"/{kind}/", 1)[1].replace("%20", " ")) for s in scopes if f"/{kind}/" in s), "")  # noqa: E731, B023
        return Found(host, port, u.path or "/onvif/device_service", value("name"), value("hardware"), profiles_in(scopes))
    return None


def profiles_in(scopes: list[str]) -> list[str]:
    got = {s.rsplit("/", 1)[1] for s in scopes if "/Profile/" in s}
    return sorted({"onvif-s" if p == "Streaming" else f"onvif-{p.lower()}" for p in got if p in ("Streaming", "S", "T", "M", "G")})


def discover(wait_s: float = 4, target: tuple[str, int] = ("239.255.255.250", 3702)) -> list[Found]:
    """Asks the local network once. Finding a camera switches nothing on."""
    got: dict[str, Found] = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP) as s:
        s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
        s.settimeout(0.3)
        end = time.monotonic() + wait_s
        s.sendto(_probe(), target)
        while time.monotonic() < end and len(got) < 256:
            try:
                raw, sender = s.recvfrom(65_000)
            except TimeoutError:
                continue
            found = read_match(raw, sender[0])
            if found:
                got.setdefault(found.host, found)
    return sorted(got.values(), key=lambda f: f.host)


# ------------------------------------------------------------- asking a camera


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any) -> None:
        return None


@dataclass
class Profile:
    token: str
    name: str
    width: int | None
    height: int | None
    fps: float | None
    codec: str
    media2: bool


class Camera:
    """One ONVIF camera or recorder. Reads only: no setting of the camera is ever changed."""

    def __init__(self, host: str, port: int = 80, user: str = "", password: str = "", path: str = "/onvif/device_service", timeout: float = 6):
        self.host = check_host(host)
        self.port = check_port(port)
        self.user = user
        self._password = password
        self.timeout = timeout
        self._path = path if re.match(r"^/[A-Za-z0-9_./-]{1,200}$", path) else "/onvif/device_service"
        self._ahead = timedelta()
        self._services: dict[str, str] | None = None
        # No proxy from the environment: the camera is next door.
        self._plain = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)
        manager = urllib.request.HTTPPasswordMgrWithDefaultRealm()
        manager.add_password(None, self._address("/"), user, password)
        self._digest = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect, urllib.request.HTTPDigestAuthHandler(manager))

    def _address(self, path: str) -> str:
        return f"http://{f'[{self.host}]' if ':' in self.host else self.host}:{self.port}{path}"

    def _own(self, address: str) -> str:
        """The path of one of the camera's own services. Whatever host it names, only this camera is ever asked."""
        u = urlsplit(address)
        return urlunsplit(("", "", u.path or "/", u.query, ""))

    def _header(self) -> str:
        if not self.user:
            return ""
        nonce = secrets.token_bytes(16)
        created = (datetime.now(timezone.utc) + self._ahead).strftime("%Y-%m-%dT%H:%M:%SZ")
        digest = base64.b64encode(hashlib.sha1(nonce + created.encode() + self._password.encode()).digest()).decode()  # noqa: S324 - the standard asks for SHA-1
        return (
            f'<o:Security s:mustUnderstand="1" xmlns:o="{WSSE}-wssecurity-secext-1.0.xsd" xmlns:u="{WSSE}-wssecurity-utility-1.0.xsd"><o:UsernameToken>'
            f"<o:Username>{escape(self.user)}</o:Username>"
            f'<o:Password Type="{WSSE}-username-token-profile-1.0#PasswordDigest">{digest}</o:Password>'
            f'<o:Nonce EncodingType="{WSSE}-soap-message-security-1.0#Base64Binary">{base64.b64encode(nonce).decode()}</o:Nonce>'
            f"<u:Created>{created}</u:Created></o:UsernameToken></o:Security>"
        )

    def _call(self, path: str, body: str, action: str = "", sign_in: bool = True, to: str = "", timeout: float | None = None) -> Element:
        head = (self._header() if sign_in else "") + (f'<w:Action xmlns:w="{NS["wsa"]}">{action}</w:Action><w:To xmlns:w="{NS["wsa"]}">{escape(to)}</w:To>' if action else "")
        names = " ".join(f'xmlns:{k}="{v}"' for k, v in NS.items() if k in ("s", "tds", "trt", "tr2", "tev", "tan", "tt", "wsnt"))
        data = f'<?xml version="1.0" encoding="UTF-8"?><s:Envelope {names}><s:Header>{head}</s:Header><s:Body>{body}</s:Body></s:Envelope>'.encode()
        try:
            root = self._send(self._plain, path, data, timeout)
        except urllib.error.HTTPError as e:
            if e.code == 401 and self.user and sign_in:
                # Some cameras only know the older way of signing in.
                try:
                    root = self._send(self._digest, path, data, timeout)
                except (urllib.error.HTTPError, ValueError):
                    raise OnvifError("The camera refused the user name or password.") from None
            else:
                raise OnvifError(self._fault(e)) from None
        found = root.find("s:Body", NS)
        if found is None or root.find(".//s:Fault", NS) is not None:
            raise OnvifError("The camera refused the question.")
        return found

    def _send(self, opener: urllib.request.OpenerDirector, path: str, data: bytes, timeout: float | None) -> Element:
        req = urllib.request.Request(self._address(path), data=data, headers={"content-type": "application/soap+xml; charset=utf-8"})  # noqa: S310 - http to a checked local address
        try:
            with opener.open(req, timeout=timeout or self.timeout) as res:
                raw = res.read(MOST_BYTES + 1)
        except urllib.error.HTTPError:
            raise
        except (OSError, http.client.HTTPException):
            raise OnvifError("The camera can't be reached.") from None
        if len(raw) > MOST_BYTES:
            raise OnvifError("The camera's answer is too large.")
        return _parse(raw)

    @staticmethod
    def _fault(e: urllib.error.HTTPError) -> str:
        with e:
            try:
                said = e.read(20_000).decode("utf-8", "replace")
            except OSError:
                said = ""
        return "The camera refused the user name or password." if e.code in (401, 403) or "NotAuthorized" in said or "FailedAuthentication" in said else "The camera refused the question."

    def _service(self, name: str) -> str | None:
        if self._services is None:
            self._set_clock()
            body = self._call(self._path, "<tds:GetServices><tds:IncludeCapability>false</tds:IncludeCapability></tds:GetServices>")
            self._services = {_text(s, "tds:Namespace"): self._own(_text(s, "tds:XAddr")) for s in body.iterfind(".//tds:Service", NS)}
        return self._services.get(NS[name])

    def _set_clock(self) -> None:
        """A camera with a wrong clock refuses sign-ins that look too old. So the sign-in uses the camera's own time."""
        try:
            utc = self._call(self._path, "<tds:GetSystemDateAndTime/>", sign_in=False).find(".//tt:UTCDateTime", NS)
            if utc is None:
                return
            y, mo, d, h, mi, s = (int(_text(utc, p)) for p in ("tt:Date/tt:Year", "tt:Date/tt:Month", "tt:Date/tt:Day", "tt:Time/tt:Hour", "tt:Time/tt:Minute", "tt:Time/tt:Second"))
            self._ahead = datetime(y, mo, d, h, mi, min(s, 59), tzinfo=timezone.utc) - datetime.now(timezone.utc)
        except (OnvifError, ValueError):
            self._ahead = timedelta()

    def about(self) -> dict[str, Any]:
        """What the camera says about itself. No serial number and no address: nobody needs them in RealPass."""
        services = "tan" if self._service("tan") else ""
        info = self._call(self._path, "<tds:GetDeviceInformation/>").find("tds:GetDeviceInformationResponse", NS)
        try:
            scopes = [(e.text or "").strip() for e in self._call(self._path, "<tds:GetScopes/>").iterfind(".//tt:ScopeItem", NS)]
        except OnvifError:
            scopes = []
        got = {
            "manufacturer": _tidy(_text(info, "tds:Manufacturer")),
            "model": _tidy(_text(info, "tds:Model")),
            "firmware": _tidy(_text(info, "tds:FirmwareVersion")),
            "protocols": ["rtsp", *profiles_in(scopes)],
            "analytics": self._rules() if services else [],
        }
        return {k: v for k, v in got.items() if v}

    def _rules(self) -> list[str]:
        """Rules somebody set up in the camera, like a counting line. Only listed: RealPass never switches one on."""
        try:
            configs = self._call(self._service("tr2") or self._service("trt") or self._path, "<tr2:GetAnalyticsConfigurations/>" if self._service("tr2") else "<trt:GetVideoAnalyticsConfigurations/>")
            token = next((e.get("token") for e in configs.iter() if e.get("token")), None)
            if not token:
                return []
            rules = self._call(self._service("tan") or "", f"<tan:GetRules><tan:ConfigurationToken>{escape(token)}</tan:ConfigurationToken></tan:GetRules>")
        except OnvifError:
            return []
        return list(dict.fromkeys(filter(None, (_tidy((r.get("Type") or "").split(":")[-1]) for r in rules.iterfind(".//tan:Rule", NS)))))[:20]

    def profiles(self) -> list[Profile]:
        """The streams it offers. Newer cameras (Profile T) answer the second question, older ones the first."""
        new = self._service("tr2")
        old = self._service("trt")
        out: list[Profile] = []
        if new:
            body = self._call(new, "<tr2:GetProfiles><tr2:Type>VideoEncoder</tr2:Type></tr2:GetProfiles>")
            for p in body.iterfind(".//tr2:Profiles", NS):
                v = p.find("tr2:Configurations/tr2:VideoEncoder", NS)
                out.append(self._profile(p, v, _text(p, "tr2:Name"), True))
        elif old:
            body = self._call(old, "<trt:GetProfiles/>")
            for p in body.iterfind(".//trt:Profiles", NS):
                out.append(self._profile(p, p.find("tt:VideoEncoderConfiguration", NS), _text(p, "tt:Name"), False))
        return [p for p in out if p.token][:32]

    @staticmethod
    def _profile(p: Element, v: Element | None, name: str, media2: bool) -> Profile:
        def number(path: str) -> float | None:
            try:
                return float(_text(v, path)) or None
            except ValueError:
                return None

        w, h = number("tt:Resolution/tt:Width"), number("tt:Resolution/tt:Height")
        return Profile(p.get("token") or "", _tidy(name), int(w) if w else None, int(h) if h else None, number("tt:RateControl/tt:FrameRateLimit"), _tidy(_text(v, "tt:Encoding"), 20).lower(), media2)

    def stream(self, profile: Profile) -> tuple[int, str]:
        """Port and path of a stream. The host is always this camera, whatever the answer says."""
        token = escape(profile.token)
        if profile.media2:
            body = self._call(self._service("tr2") or "", f"<tr2:GetStreamUri><tr2:Protocol>RTSP</tr2:Protocol><tr2:ProfileToken>{token}</tr2:ProfileToken></tr2:GetStreamUri>")
            uri = _text(body, ".//tr2:Uri")
        else:
            body = self._call(
                self._service("trt") or "",
                f"<trt:GetStreamUri><trt:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></trt:StreamSetup><trt:ProfileToken>{token}</trt:ProfileToken></trt:GetStreamUri>",
            )
            uri = _text(body, ".//tt:Uri")
        try:
            u = urlsplit(uri)
            port = u.port or 554
        except ValueError:
            raise OnvifError("The camera gave an address that can't be used.") from None
        if u.scheme != "rtsp":
            raise OnvifError("The camera offers no RTSP stream for this profile.")
        try:
            return check_port(port), check_path(u.path + (f"?{u.query}" if u.query else ""))
        except ValueError:
            raise OnvifError("The camera gave an address that can't be used.") from None

    # -------------------------------------------- what the camera counted itself

    def subscribe(self, minutes: int = 10) -> str:
        events = self._service("tev")
        if not events:
            raise OnvifError("This camera sends no events.")
        body = self._call(
            events,
            f"<tev:CreatePullPointSubscription><tev:InitialTerminationTime>PT{minutes}M</tev:InitialTerminationTime></tev:CreatePullPointSubscription>",
            f"{NS['tev']}/EventPortType/CreatePullPointSubscriptionRequest",
            to=self._address(events),
        )
        where = _text(body, ".//tev:SubscriptionReference/wsa:Address")
        if not where:
            raise OnvifError("This camera's events can't be read.")
        return self._own(where)

    def pull(self, where: str, wait_s: int = 10) -> list[Notice]:
        body = self._call(
            where,
            f"<tev:PullMessages><tev:Timeout>PT{wait_s}S</tev:Timeout><tev:MessageLimit>100</tev:MessageLimit></tev:PullMessages>",
            f"{NS['tev']}/PullPointSubscription/PullMessagesRequest",
            to=self._address(where),
            timeout=wait_s + self.timeout,
        )
        return [n for m in body.iterfind(".//wsnt:NotificationMessage", NS) if (n := read_notice(m))]

    def renew(self, where: str, minutes: int = 10) -> None:
        self._call(where, f"<wsnt:Renew><wsnt:TerminationTime>PT{minutes}M</wsnt:TerminationTime></wsnt:Renew>", "http://docs.oasis-open.org/wsn/bw-2/SubscriptionManager/RenewRequest", to=self._address(where))


@dataclass
class Notice:
    topic: str
    rule: str
    first: bool
    """The state when the camera was asked for the first time, not something that just happened."""
    data: dict[str, str]


# Only these ever leave the reader: a number, a direction or yes/no. Anything else a camera adds is dropped here.
_USEFUL = {"count", "in", "out", "enter", "exit", "direction", "iscount", "occupancy", "state"}


def read_notice(m: Element) -> Notice | None:
    topic = "/".join(part.split(":")[-1] for part in _text(m, "wsnt:Topic").split("/"))
    message = m.find("wsnt:Message/tt:Message", NS)
    if not topic or message is None:
        return None
    items = lambda path: {(i.get("Name") or ""): (i.get("Value") or "") for i in message.iterfind(f"{path}/tt:SimpleItem", NS)}  # noqa: E731
    source = items("tt:Source")
    data = {k.lower(): v[:40] for k, v in items("tt:Data").items() if k.lower() in _USEFUL}
    return Notice(topic, _tidy(source.get("Rule") or source.get("RuleName") or ""), message.get("PropertyOperation") == "Initialized", data)
