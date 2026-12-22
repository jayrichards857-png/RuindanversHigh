"""A stand-in for an ONVIF camera. It checks the sign-in, and can be told to misbehave."""

import base64
import hashlib
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENV = '<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tr2="http://www.onvif.org/ver20/media/wsdl" xmlns:tev="http://www.onvif.org/ver10/events/wsdl" xmlns:tan="http://www.onvif.org/ver20/analytics/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema" xmlns:wsnt="http://docs.oasis-open.org/wsn/b-2" xmlns:wsa="http://www.w3.org/2005/08/addressing"><s:Body>{}</s:Body></s:Envelope>'


class FakeOnvif:
    def __init__(self, user="viewer", password="s3cret-pass", rtsp_port=554, media2=True, year=2027):
        self.user, self.password, self.rtsp_port, self.media2, self.year = user, password, rtsp_port, media2, year
        self.host_in_answers = "127.0.0.1"
        self.answer = None
        self.asked = []
        self.notices = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"])).decode()
                what = re.search(r"<s:Body><\w+:(\w+)", body)[1]
                outer.asked.append(what)
                if outer.answer:
                    code, raw, head = outer.answer
                elif what != "GetSystemDateAndTime" and not outer.signed(body):
                    code, raw, head = 401, b"", {}
                else:
                    code, raw, head = 200, ENV.format(getattr(outer, "on_" + what)(body)).encode(), {}
                self.send_response(code)
                for k, v in head.items():
                    self.send_header(k, v)
                self.send_header("content-length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self._s = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self._s.daemon_threads = True
        self.port = self._s.server_port
        threading.Thread(target=self._s.serve_forever, daemon=True).start()

    def signed(self, body):
        if not self.user:
            return True
        got = {k: m[1] for k in ("Username", "Password", "Nonce", "Created") if (m := re.search(rf"<\w:{k}[^>]*>([^<]+)<", body))}
        if len(got) < 4 or got["Username"] != self.user or not got["Created"].startswith(str(self.year)):
            return False
        return got["Password"] == base64.b64encode(hashlib.sha1(base64.b64decode(got["Nonce"]) + got["Created"].encode() + self.password.encode()).digest()).decode()

    def at(self, path):
        return f"http://{self.host_in_answers}:{self.port}{path}"

    def on_GetSystemDateAndTime(self, _):
        return f"<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:UTCDateTime><tt:Time><tt:Hour>10</tt:Hour><tt:Minute>5</tt:Minute><tt:Second>0</tt:Second></tt:Time><tt:Date><tt:Year>{self.year}</tt:Year><tt:Month>3</tt:Month><tt:Day>4</tt:Day></tt:Date></tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>"

    def on_GetServices(self, _):
        names = [("http://www.onvif.org/ver10/device/wsdl", "/onvif/device_service"), ("http://www.onvif.org/ver10/media/wsdl", "/onvif/media"), ("http://www.onvif.org/ver10/events/wsdl", "/onvif/events"), ("http://www.onvif.org/ver20/analytics/wsdl", "/onvif/analytics")]
        if self.media2:
            names.append(("http://www.onvif.org/ver20/media/wsdl", "/onvif/media2"))
        return "<tds:GetServicesResponse>" + "".join(f"<tds:Service><tds:Namespace>{n}</tds:Namespace><tds:XAddr>{self.at(p)}</tds:XAddr></tds:Service>" for n, p in names) + "</tds:GetServicesResponse>"

    def on_GetDeviceInformation(self, _):
        return "<tds:GetDeviceInformationResponse><tds:Manufacturer>Acme &amp; Co</tds:Manufacturer><tds:Model>Dome 5 rtsp://10.0.0.9</tds:Model><tds:FirmwareVersion>1.2.3</tds:FirmwareVersion><tds:SerialNumber>SN-SECRET-1</tds:SerialNumber></tds:GetDeviceInformationResponse>"

    def on_GetScopes(self, _):
        return "<tds:GetScopesResponse>" + "".join(f"<tds:Scopes><tt:ScopeItem>onvif://www.onvif.org/{s}</tt:ScopeItem></tds:Scopes>" for s in ("Profile/Streaming", "Profile/T", "name/Acme")) + "</tds:GetScopesResponse>"

    def on_GetAnalyticsConfigurations(self, _):
        return '<tr2:GetAnalyticsConfigurationsResponse><tr2:Configurations token="va1"/></tr2:GetAnalyticsConfigurationsResponse>'

    def on_GetRules(self, _):
        return '<tan:GetRulesResponse><tan:Rule Name="Gym door in" Type="tt:LineCounter"/></tan:GetRulesResponse>'

    def on_GetProfiles(self, body):
        if "tr2:GetProfiles" in body:
            p = lambda t, n, w, h: f'<tr2:Profiles token="{t}"><tr2:Name>{n}</tr2:Name><tr2:Configurations><tr2:VideoEncoder><tt:Encoding>H264</tt:Encoding><tt:Resolution><tt:Width>{w}</tt:Width><tt:Height>{h}</tt:Height></tt:Resolution><tt:RateControl><tt:FrameRateLimit>10</tt:FrameRateLimit></tt:RateControl></tr2:VideoEncoder></tr2:Configurations></tr2:Profiles>'
            return f"<tr2:GetProfilesResponse>{p('p1', 'Main', 1920, 1080)}{p('p2', 'Small', 640, 360)}</tr2:GetProfilesResponse>"
        p = lambda t, n, w, h: f'<trt:Profiles token="{t}"><tt:Name>{n}</tt:Name><tt:VideoEncoderConfiguration><tt:Encoding>H264</tt:Encoding><tt:Resolution><tt:Width>{w}</tt:Width><tt:Height>{h}</tt:Height></tt:Resolution></tt:VideoEncoderConfiguration></trt:Profiles>'
        return f"<trt:GetProfilesResponse>{p('p1', 'Main', 1920, 1080)}{p('p2', 'Small', 640, 360)}</trt:GetProfilesResponse>"

    def on_GetStreamUri(self, body):
        token = re.search(r"ProfileToken>(\w+)<", body)[1]
        uri = f"rtsp://{self.host_in_answers}:{self.rtsp_port}/{'stream1' if token == 'p1' else 'stream2'}"
        return f"<tr2:GetStreamUriResponse><tr2:Uri>{uri}</tr2:Uri></tr2:GetStreamUriResponse>" if "tr2:" in body.split("<s:Body>")[1] else f"<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>{uri}</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse>"

    def on_CreatePullPointSubscription(self, _):
        return f"<tev:CreatePullPointSubscriptionResponse><tev:SubscriptionReference><wsa:Address>{self.at('/onvif/pull')}</wsa:Address></tev:SubscriptionReference></tev:CreatePullPointSubscriptionResponse>"

    def on_PullMessages(self, _):
        import time

        time.sleep(0.05)
        out, self.notices = self.notices, []
        return "<tev:PullMessagesResponse>" + "".join(out) + "</tev:PullMessagesResponse>"

    @staticmethod
    def notice(rule, data, op="Changed", topic="tns1:RuleEngine/CountAggregation/Counter"):
        items = "".join(f'<tt:SimpleItem Name="{k}" Value="{v}"/>' for k, v in data.items())
        return f'<wsnt:NotificationMessage><wsnt:Topic>{topic}</wsnt:Topic><wsnt:Message><tt:Message UtcTime="2027-03-04T10:05:00Z" PropertyOperation="{op}"><tt:Source><tt:SimpleItem Name="Rule" Value="{rule}"/></tt:Source><tt:Data>{items}</tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>'

    def close(self):
        self._s.shutdown()
        self._s.server_close()
