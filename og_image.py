"""공유 이미지(og.png)를 실제 지도와 색으로 그린다. 표준 라이브러리만 사용."""
import struct
import zlib

W, H, SS = 1200, 630, 2  # SS: 가장자리를 부드럽게 하는 배율
PAPER, GREEN, UNKNOWN = (246, 243, 234), (36, 70, 56), (211, 210, 202)
# static/style.css 의 --s0 ~ --s7 과 같은 색
SHADES = [(227, 236, 196), (201, 222, 156), (165, 200, 108), (125, 172, 78),
          (242, 210, 114), (230, 168, 62), (205, 106, 57), (147, 55, 34)]


def fill(px, w, h, rings, color):
    """여러 고리를 짝홀 규칙으로 채운다."""
    edges = []
    for ring in rings:
        for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
            if y0 != y1:
                edges.append((x0, y0, x1, y1) if y0 < y1 else (x1, y1, x0, y0))
    if not edges:
        return
    for y in range(max(0, int(min(e[1] for e in edges))), min(h, int(max(e[3] for e in edges)) + 1)):
        cy = y + 0.5
        xs = sorted(x0 + (cy - y0) * (x1 - x0) / (y1 - y0) for x0, y0, x1, y1 in edges if y0 <= cy < y1)
        for a, b in zip(xs[::2], xs[1::2]):
            a, b = max(0, round(a)), min(w, round(b))
            if b > a:
                px[(y * w + a) * 3:(y * w + b) * 3] = bytes(color) * (b - a)


def png(rows, w, h):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    raw = b"".join(b"\0" + r for r in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def render(shapes, box):
    """shapes: [(고리 목록, 색 단계 0~7 또는 None)], box: 지도 좌표 [x, y, 너비, 높이]"""
    w, h = W * SS, H * SS
    px = bytearray(bytes(PAPER) * (w * h))

    def rect(x, y, rw, rh, color):
        x, y, rw, rh = x * SS, y * SS, rw * SS, rh * SS
        fill(px, w, h, [[(x, y), (x + rw, y), (x + rw, y + rh), (x, y + rh)]], color)

    rect(0, 0, W, 20, GREEN)
    for i, color in enumerate(SHADES):
        rect(90 + i * 40, 520, 40, 28, color)
    k = min(780 / box[2], 570 / box[3]) * SS
    ox, oy = 780 * SS - box[2] * k / 2, 325 * SS - box[3] * k / 2
    for rings, shade in shapes:
        fill(px, w, h, [[(ox + (x - box[0]) * k, oy + (y - box[1]) * k) for x, y in r] for r in rings],
             UNKNOWN if shade is None else SHADES[shade])
    rows = []
    for y in range(H):
        src = [px[(y * SS + d) * w * 3:(y * SS + d + 1) * w * 3] for d in range(SS)]
        line = bytearray(W * 3)
        for c in range(3):
            parts = [r[c + s * 3::3 * SS] for r in src for s in range(SS)]
            line[c::3] = bytes(sum(v) // len(parts) for v in zip(*parts))
        rows.append(bytes(line))
    return png(rows, W, H)
