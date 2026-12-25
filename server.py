#!/usr/bin/env python3
"""Static server for TypeWords x 33tc with same-origin proxies for the 33tc API and HLS streams."""
import collections
import functools
import http.server
import json
import os
import posixpath
import re
import urllib.error
import urllib.parse
import urllib.request

UPSTREAM_API = "https://33-api.agilestudio.cn/api"
UPSTREAM_VIDEO = "https://cn-ssv-video.agilestudio.cn"
UPSTREAM_DICT = "https://files.typewords.cc"
UPSTREAM_TTS = "https://dict.youdao.com/dictvoice"
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
SAFE_API_PATH = re.compile(r"^/api/[A-Za-z0-9_./-]+$")
SAFE_VIDEO_PATH = re.compile(r"^[A-Za-z0-9_./-]+$")
SAFE_DICT_PATH = re.compile(r"^[A-Za-z0-9_./-]+$")
SAFE_TTS_WORD = re.compile(r"^[A-Za-z'-]{1,80}$")
TTS_CACHE = collections.OrderedDict()


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/"):
            self.proxy_api()
        elif self.path.startswith("/video/"):
            self.proxy_video()
        elif self.path.startswith("/dict/"):
            self.proxy_dict()
        elif self.path.startswith("/tts/"):
            self.proxy_tts()
        else:
            super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/"):
            self.proxy_api()
        else:
            self.send_error(405)

    def fetch(self, url, headers, body=None):
        req = urllib.request.Request(url, data=body, headers=headers, method=self.command)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return resp.status, resp.headers, resp.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()
        except Exception as e:
            self.send_error(502, f"Upstream error: {e}")
            return None

    def send_data(self, status, headers, data, ctype=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype or headers.get("Content-Type", "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        for name in ("Content-Range", "Accept-Ranges"):
            if name in headers:
                self.send_header(name, headers[name])
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def proxy_api(self):
        path = urllib.parse.urlsplit(self.path).path
        if not SAFE_API_PATH.match(path):
            self.send_error(400, "Invalid API path")
            return
        query = urllib.parse.urlsplit(self.path).query
        url = UPSTREAM_API + path[len("/api"):] + ("?" + query if query else "")
        headers = {"Accept": "application/json", "User-Agent": UA}
        for name in ("X-Signature", "X-Token"):
            if name in self.headers:
                headers[name] = self.headers[name]
        body = None
        if self.command == "POST":
            length = int(self.headers.get("Content-Length") or 0)
            if length > 1_000_000:
                self.send_error(413, "Payload too large")
                return
            body = self.rfile.read(length)
            headers["Content-Type"] = self.headers.get("Content-Type", "application/json")
        result = self.fetch(url, headers, body)
        if result[0] is None:
            return
        status, resp_headers, data = result
        # Rewrite video URLs to same-origin proxy so mobile browsers never hit the CDN's Referer ACL
        try:
            payload = json.loads(data)
            for item in (payload.get("data") or {}).get("list") or []:
                video = item.get("video") or {}
                u = video.get("url") or ""
                if u.startswith(UPSTREAM_VIDEO + "/"):
                    video["url"] = "/video" + u[len(UPSTREAM_VIDEO):]
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        except Exception:
            pass
        if path.endswith(".vtt"):
            ctype = "text/vtt; charset=utf-8"
        else:
            ctype = "application/json; charset=utf-8"
        self.send_data(status, resp_headers, data, ctype)

    def proxy_video(self):
        rel = urllib.parse.urlsplit(self.path).path[len("/video/"):]
        if not SAFE_VIDEO_PATH.match(rel) or ".." in rel:
            self.send_error(400, "Invalid video path")
            return
        url = UPSTREAM_VIDEO + "/" + rel
        headers = {"User-Agent": UA}
        if "Range" in self.headers:
            headers["Range"] = self.headers["Range"]
        result = self.fetch(url, headers)
        if result[0] is None:
            return
        status, resp_headers, data = result
        if rel.endswith(".m3u8") and status == 200:
            base = posixpath.dirname(rel)
            lines = []
            for line in data.decode("utf-8").splitlines():
                if line and not line.startswith("#") and not line.startswith("http"):
                    line = "/video/" + posixpath.join(base, line)
                lines.append(line)
            data = ("\n".join(lines) + "\n").encode("utf-8")
        self.send_data(status, resp_headers, data)

    def proxy_dict(self):
        rel = urllib.parse.urlsplit(self.path).path[len("/dict/"):]
        if not SAFE_DICT_PATH.match(rel) or ".." in rel:
            self.send_error(400, "Invalid dict path")
            return
        result = self.fetch(UPSTREAM_DICT + "/" + rel, {"User-Agent": UA, "Accept": "*/*"})
        if result[0] is None:
            return
        status, resp_headers, data = result
        self.send_data(status, resp_headers, data, "application/json; charset=utf-8")

    def proxy_tts(self):
        rel = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path[len("/tts/"):])
        if rel.endswith(".mp3"):
            rel = rel[:-4]
        if not SAFE_TTS_WORD.match(rel):
            self.send_error(400, "Invalid word")
            return
        key = rel.lower()
        data = TTS_CACHE.get(key)
        if data is None:
            url = UPSTREAM_TTS + "?audio=" + urllib.parse.quote(rel) + "&type=2"
            result = self.fetch(url, {"User-Agent": UA, "Accept": "audio/mpeg"})
            if result[0] is None:
                return
            status, _, data = result
            if status != 200 or not data:
                self.send_error(502, "TTS upstream failed")
                return
            TTS_CACHE[key] = data
            if len(TTS_CACHE) > 300:
                TTS_CACHE.popitem(last=False)
            TTS_CACHE.move_to_end(key)
        self.send_data(200, {}, data, "audio/mpeg")

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/") or self.path.startswith("/video/") or self.path.startswith("/dict/"):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(
        ("0.0.0.0", 5004),
        functools.partial(Handler, directory=os.path.dirname(os.path.abspath(__file__))),
    ).serve_forever()
