import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen

URL = "https://www.genrank.com/api/v2/categories/content-tv-kdramas/rankings?language=ko&limit=100"
LOCK = threading.Lock()
CACHE = (0, None)


def rankings():
    global CACHE
    with LOCK:
        if time.monotonic() < CACHE[0]:
            return CACHE[1]
        key = os.environ.get("GENRANK_API_KEY", "").strip()
        if not key:
            raise RuntimeError("API 키 미설정")
        request = Request(URL, headers={"Authorization": f"Bearer {key}", "Accept": "application/json"})
        with urlopen(request, timeout=8) as response:
            payload = json.load(response)
        week = payload["week_start"]
        if not isinstance(week, str) or not week.strip():
            raise ValueError("기준 주 미확인")
        rows = [
            {"name": item["name"], "rank": item["rank"]}
            for item in payload["rankings"]
            if isinstance(item.get("name"), str) and item["name"].strip()
            and type(item.get("rank")) is int and item["rank"] > 0
        ]
        if len(rows) < 2:
            raise ValueError("비교할 작품 부족")
        data = {"week_start": week, "rankings": sorted(rows, key=lambda item: item["rank"])}
        CACHE = (time.monotonic() + 86400, data)
        return data


class Handler(BaseHTTPRequestHandler):
    def send_data(self, status, mime, body):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        self.send_data(status, "application/json; charset=utf-8", json.dumps(data, ensure_ascii=False).encode())

    def do_GET(self):
        if self.path == "/":
            self.send_data(200, "text/html; charset=utf-8", Path(__file__).with_name("index.html").read_bytes())
        elif self.path == "/api/rankings":
            try:
                data = rankings()
            except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError):
                self.send_json(503, {"error": "이번 주 GENRANK 순위를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요."})
                return
            self.send_json(200, data)
        else:
            self.send_json(404, {"error": "페이지를 찾을 수 없습니다."})


if __name__ == "__main__":
    host, port = os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "8000"))
    with ThreadingHTTPServer((host, port), Handler) as server:
        print(f"http://{host}:{server.server_port}/", flush=True)
        server.serve_forever()
