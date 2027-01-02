"""GitHub Pages 정적 빌드: static/ + regions.json + events.json + genrank-snapshot.json + visitors.sqlite3 -> docs/

표준 라이브러리만 사용한다. 네트워크, 환경변수, API 키를 읽지 않는다.
공개되는 것은 집계 JSON뿐이며 SQLite 원본은 복사하지 않는다. docs/*.md 는 건드리지 않는다.
"""
import argparse, bisect, datetime as dt, gzip, hashlib, html, json, math, re, sqlite3, statistics, sys
from contextlib import closing
from pathlib import Path

import og_image
from data_layer import SNIPPET_MAX

HERE = Path(__file__).resolve().parent
SITE = "https://jaehxn.github.io/genrank-memory-archive/"
PLAN_YEAR = 2027
DEFAULT_YEARS = (2025, 2026)
DEFAULT_REGION = "47130"
MIN_DAYS = 30
GRID = 4  # SVG 1단위(약 1km)를 4칸으로 나눈 격자
LEVELS = ("한산", "보통", "많음", "높음")
COPY = ("app.js", "core.js", "style.css")  # og.png는 자료로 그린다

# 응답 속 이름과 시군구가 같은 행정단위임을 사람이 확인한 표기만 둔다.
# 전주·수원(여러 구), 제주(도/시 모호), 서울·부산·대구(광역), 거제도(섬)는 의도적으로 제외한다.
UNITS = {
    "경주": "47130", "강릉": "51150", "여수": "46130", "통영": "48220", "부여": "44760", "담양": "46710",
    "속초": "51210", "평창": "51760", "충주": "43130", "안동": "47170", "단양": "43800", "인제": "51810",
    "Gongju, South Korea": "44150", "강원도 (홍천)": "51720", "경기도 광주시": "41610",
    "전남 고흥": "46770", "경북 영양군": "47760",
}
AMBIGUOUS_PREFIX = {"제주", "광주", "고성"}


class BuildError(Exception):
    pass


def load_regions(path=HERE / "regions.json"):
    regions = json.loads(Path(path).read_text(encoding="utf-8"))
    codes = [r["code"] for r in regions]
    if len(set(codes)) != len(codes) or not all(re.fullmatch(r"\d{5}", c) for c in codes):
        raise BuildError("regions.json: 지역 코드 중복 또는 형식 오류")
    for r in regions:
        if r["name"] == "세종특별자치시 세종특별자치시":
            r["name"] = "세종특별자치시"
    return regions


# ---------- 방문자 자료 ----------
def read_visitors(db, codes, today=None):
    """읽기 전용으로 열어 모든 행을 검증한다. 하나라도 어긋나면 빌드를 중단한다."""
    db = Path(db)
    if not db.is_file():
        raise BuildError(f"{db.name} 파일이 없습니다. 자료 없이 화면만 만들려면 --allow-empty 를 쓰세요.")
    today = today or dt.date.today()
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)) as c:
        try:
            rows = c.execute("SELECT day,code,value FROM visitors ORDER BY day,code").fetchall()
        except sqlite3.DatabaseError as e:
            raise BuildError(f"visitors 테이블을 읽을 수 없습니다: {e}") from None
    if not rows:
        raise BuildError("visitors 테이블이 비어 있습니다.")
    years, seen, parsed = {}, set(), {}
    for day, code, value in rows:
        if day not in parsed:
            try:
                date = dt.date.fromisoformat(day)
            except (TypeError, ValueError):
                raise BuildError(f"날짜 형식 오류: {day!r}") from None
            if date.isoformat() != day or date >= today:
                raise BuildError(f"ISO 날짜가 아니거나 아직 지나지 않은 날짜: {day!r}")
            parsed[day] = date.year
        if code not in codes:
            raise BuildError(f"경계에 없는 지역 코드: {code!r} ({day})")
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise BuildError(f"방문자 수치 오류: {day} {code} {value!r}")
        if (day, code) in seen:
            raise BuildError(f"중복 행: {day} {code}")
        seen.add((day, code))
        years.setdefault(parsed[day], []).append((day, code, value))
    if max(years) >= PLAN_YEAR:
        raise BuildError(f"{PLAN_YEAR}년 실제 자료가 들어왔습니다. 계획 연도 설정을 먼저 바꾸세요.")
    return years


def aggregate(rows):
    """연도·지역별 동률 중간순위 백분위. 확보일 30일 미만이면 null."""
    by_code = {}
    for _, code, value in rows:
        by_code.setdefault(code, []).append(value)
    for values in by_code.values():
        values.sort()
    days = {}
    for day, code, value in rows:
        v = by_code[code]
        pct = None
        if len(v) >= MIN_DAYS:
            # 소수 둘째 자리까지 남겨 25/50/75 경계가 반올림으로 바뀌지 않게 한다.
            pct = round(100 * (bisect.bisect_left(v, value) + bisect.bisect_right(v, value)) / (2 * len(v)), 2)
        shown = int(value) if float(value).is_integer() else value
        days.setdefault(day, {})[code] = [shown, pct, len(v)]
    return days


def default_date(data):
    """첫 화면 날짜: 확보 지역 수가 최대치의 98% 이상인 가장 최근 날짜."""
    counts = {day: len(cells) for days in data.values() for day, cells in days.items()}
    return max((d for d, n in counts.items() if n >= 0.98 * max(counts.values())), default=None)


def week_totals(years):
    """core.js weekTotals와 같은 월~일 합계. 7일이 모두 있는 지역·주만 쓴다."""
    weeks = {}
    for rows in years.values():
        for day, code, value in rows:
            monday = dt.date.fromisoformat(day)
            monday -= dt.timedelta(monday.weekday())
            total = weeks.setdefault((monday, code), [0, 0])
            total[0] += value
            total[1] += 1
    return [total for total, n in weeks.values() if n == 7]


def volume_breaks(values):
    """절대 규모 보기의 고정 구간(확보된 모든 값의 20/40/60/80% 지점, 유효숫자 2자리)."""
    values = sorted(values)
    if not values:
        return []
    out = []
    for q in (0.2, 0.4, 0.6, 0.8):
        x = values[int(q * (len(values) - 1))]
        digits = max(0, int(math.floor(math.log10(x))) - 1) if x >= 1 else 0
        out.append(int(round(x / 10 ** digits) * 10 ** digits))
    return sorted(set(out))


# ---------- 지도 ----------
def compact_path(path, keep_small=False):
    """같은 좌표는 항상 같은 격자점으로 가므로 이웃 지역과의 공유 경계가 벌어지지 않는다."""
    rings = []
    for ring in re.findall(r"M([^MZ]+)Z", path):
        raw = [tuple(float(n) for n in p.split(",")) for p in ring.split("L")]
        pts = []
        for x, y in raw:
            q = (round(x * GRID), round(y * GRID))
            if not pts or pts[-1] != q:
                pts.append(q)
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts.pop()
        # 정확히 일직선 위에 있는 중간점 제거
        slim = [p for i, p in enumerate(pts)
                if (p[0] - pts[i - 1][0]) * (pts[(i + 1) % len(pts)][1] - p[1])
                != (p[1] - pts[i - 1][1]) * (pts[(i + 1) % len(pts)][0] - p[0])]
        if len(slim) >= 3:
            rings.append((len(raw), slim))
        elif keep_small:
            cx = round(sum(p[0] for p in raw) / len(raw) * GRID)
            cy = round(sum(p[1] for p in raw) / len(raw) * GRID)
            rings.append((len(raw), [(cx - 2, cy), (cx, cy - 2), (cx + 2, cy), (cx, cy + 2)]))
    if not rings:
        return compact_path(path, True) if not keep_small else ""
    out, xs, ys = [], [], []
    for _, pts in rings:
        s = f"M{pts[0][0]} {pts[0][1]}l"
        prev = pts[0]
        for i, p in enumerate(pts[1:]):
            dx, dy = p[0] - prev[0], p[1] - prev[1]
            s += ("" if i == 0 or dx < 0 else " ") + str(dx) + ("" if dy < 0 else " ") + str(dy)
            prev = p
        out.append(s + "z")
    return "".join(out)


def path_points(compact):
    """compact_path 출력을 절대 좌표로 되돌린다(범위 계산과 테스트용)."""
    pts = []
    for ring in re.findall(r"M([^z]+)z", compact):
        start, _, rest = ring.partition("l")
        x, y = (int(n) for n in start.split())
        pts.append((x, y))
        nums = [int(n) for n in re.findall(r"-?\d+", rest)]
        for dx, dy in zip(nums[::2], nums[1::2]):
            x, y = x + dx, y + dy
            pts.append((x, y))
    return pts


# ---------- GenRank ----------
def match_region(name, regions):
    """('unit', code): 같은 행정단위 언급 / ('place', code): 시군 이름을 앞에 붙인 장소·행사 / None"""
    if name in UNITS:
        return "unit", UNITS[name]
    head, _, tail = name.partition(" ")
    if not tail or head in AMBIGUOUS_PREFIX:
        return None
    hits = [r["code"] for r in regions if re.fullmatch(r".{2,}[시군]", r["short"]) and r["short"][:-1] == head]
    return ("place", hits[0]) if len(hits) == 1 else None


def build_ai(snapshot, regions):
    topics = {}
    for key, t in snapshot.items():
        edition = dt.date.fromisoformat(t["week"])
        if edition.isoformat() != t["week"] or edition.weekday() != 6:
            raise BuildError(f"GenRank 관측 주차는 일요일이어야 합니다: {key}")
        topic, sep, history = key.partition("@")
        if sep and (topic not in snapshot or history != t["week"] or history >= snapshot[topic]["week"]):
            raise BuildError(f"GenRank 보존 주차가 올바르지 않습니다: {key}")
        if not re.fullmatch(r"https://www\.genrank\.com/ko-kr/q/[a-z0-9-]+", t["source"]):
            raise BuildError(f"GenRank 출처 주소 형식 오류: {key}")
        entities = []
        for e in t["entities"]:
            m = match_region(e["name"], regions)
            evidence = e.get("evidence", [])  # 이 항목이 없던 스냅샷은 빈 목록. 이유를 지어내지 않는다.
            for s in evidence:
                if s["model"] not in e["models"] or s["position"] not in (None, *e["answer_positions"]) \
                        or not isinstance(s["text"], str) or e["name"] not in s["text"] or len(s["text"]) > SNIPPET_MAX:
                    raise BuildError(f"GenRank 답변 문장 오류: {key} {e['name']!r}")
            entities.append({"name": e["name"], "models": e["models"], "positions": e["answer_positions"],
                             "tags": e["reason_tags"], "domains": e["answer_citation_domains"],
                             "evidence": [{**{k: s[k] for k in ("model", "position", "text")}, "source": t["source"]} for s in evidence],
                             "match": m[0] if m else None, "code": m[1] if m else None})
        topics[key] = {"week": t["week"], "question": t["question"], "source": t["source"], "entities": entities}
    return topics


# ---------- 행사 ----------
def load_events(regions, ai, path=HERE / "events.json"):
    """출처를 검토한 행사만 담은 부분 목록. 형식이 어긋나면 빌드를 중단한다.

    GenRank는 이름이 완전히 같은 항목만 붙이고, 그 항목의 지역이 확인돼 있으면 지역도 같아야 한다.
    """
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    codes, seen, out = {r["code"] for r in regions}, set(), []
    dt.date.fromisoformat(doc["reviewed"])
    if doc["coverage"] != "partial":
        raise BuildError("events.json: coverage 는 partial 이어야 합니다.")
    for e in doc["events"]:
        where = f'events.json {e["name"]!r}'
        if not e["name"].strip() or not e["about"].strip():
            raise BuildError(f"{where}: 이름 또는 설명 없음")
        if e["code"] not in codes:
            raise BuildError(f"{where}: 경계에 없는 지역 코드 {e['code']!r}")
        for d in (e["start"], e["end"]):
            if dt.date.fromisoformat(d).isoformat() != d:
                raise BuildError(f"{where}: 날짜 형식 오류 {d!r}")
        if e["start"] > e["end"]:
            raise BuildError(f"{where}: 시작일이 종료일보다 늦습니다.")
        key = (e["code"], e["name"], e["start"])
        if key in seen:
            raise BuildError(f"{where}: 중복 행사")
        seen.add(key)
        if not e["sources"]:
            raise BuildError(f"{where}: 출처 없음")
        for s in e["sources"]:
            if s["type"] not in ("official", "news") or not s["label"].strip() or not re.fullmatch(r"https://[^\s\"'<>]+", s["url"]):
                raise BuildError(f"{where}: 출처 형식 오류")
        joined = []
        for topic in e["genrankTopics"]:
            if topic not in ai:
                raise BuildError(f"{where}: 없는 GenRank 주제 {topic!r}")
            for key, t in ai.items():
                if key.partition("@")[0] != topic:
                    continue
                for x in t["entities"]:
                    if x["name"] != e["name"]:
                        continue
                    if x["code"] not in (None, e["code"]):
                        raise BuildError(f"{where}: GenRank 항목의 지역이 다릅니다.")
                    joined.append({"topic": topic, "name": x["name"], "models": x["models"], "week": t["week"],
                                   "question": t["question"], "source": t["source"]})
        out.append({**{k: e[k] for k in ("code", "name", "start", "end", "about", "sources")}, "genrank": joined})
    return {"reviewed": doc["reviewed"], "coverage": doc["coverage"], "events": out}


def usual(data, day, code, events):
    """core.js baseline과 같은 계산: 앞뒤 42일 같은 요일 중간값(선택일·행사일 제외, 3일 이상)."""
    values, d = [], dt.date.fromisoformat(day)
    for k in range(-42, 43, 7):
        x = d + dt.timedelta(k)
        s = x.isoformat()
        cell = data.get(x.year, {}).get(s, {}).get(code)
        if k and cell and not any(e["code"] == code and e["start"] <= s <= e["end"] for e in events):
            values.append(cell[0])
    return (statistics.median(values) if len(values) >= 3 else None), len(values)


def first_answer(data, day, code, events):
    """스크립트 실행 전에도 보이는 첫 답. 자세한 근거는 app.js가 채운다."""
    cell = data.get(int(day[:4]), {}).get(day, {}).get(code)
    if not cell:
        return "이 날짜의 방문자 자료가 없어 많았는지 적었는지 알 수 없습니다. 0명이라는 뜻이 아닙니다."
    mid, n = usual(data, day, code, events)
    if mid is None:
        return f"비교할 같은 요일 자료가 {n}일뿐이라 평소보다 많았는지 판단하지 않았습니다."
    if mid == 0:
        return f"추정 방문자 {fmt(cell[0])}명, 비교 {n}일 중간값 0명. 기준값이 0이라 증감률을 계산할 수 없습니다."
    on = [e["name"] for e in events if e["code"] == code and e["start"] <= day <= e["end"]]
    return (f"추정 방문자 {fmt(cell[0])}명. 앞뒤 6주 같은 요일 {n}일의 중간값 {fmt(mid)}명과 비교해 {(cell[0] / mid - 1) * 100:+.1f}%입니다. "
            + (f"‘{on[0]}’ 기간이었습니다." if on else "검토한 행사 목록에는 이 날짜와 맞는 행사가 없습니다."))


# ---------- 초기 HTML ----------
def fmt(n):
    s = f"{n:,.1f}"
    return s[:-2] if s.endswith(".0") else s


def level(p):
    return LEVELS[min(3, int(p // 25))]


def page(template, regions, years_data, ai, manifest, site, events):
    esc = html.escape
    day, code = manifest["defaultDate"], manifest["defaultRegion"]
    rows = years_data.get(int(day[:4]), {}).get(day, {})
    names = {r["code"]: r["name"] for r in regions}
    paths, xs, ys = [], [], []
    for r in regions:
        d = compact_path(r["path"], keep_small=r["code"] == "47940")  # 울릉군: 독도 등 작은 섬 유지
        for x, y in path_points(d):
            xs.append(x); ys.append(y)
        cell = rows.get(r["code"])
        s = "" if not cell or cell[1] is None else f' data-s="{min(7, int(cell[1] // 12.5))}"'
        sel = ' class="on"' if r["code"] == code else ""
        paths.append(f'<path id="r{r["code"]}" role="button" tabindex="{0 if r["code"] == code else -1}" '
                     f'aria-label="{esc(r["name"])}"{s}{sel} d="{d}"/>')
    pad = 24
    box = [min(xs) - pad, min(ys) - pad, max(xs) - min(xs) + 2 * pad, max(ys) - min(ys) + 2 * pad]
    top = sorted((c for c in rows if rows[c][1] is not None and rows[c][1] >= 50), key=lambda c: (-rows[c][1], names[c]))[:10]
    ranking = "".join(f'<li><button type="button" data-code="{c}"><b>{esc(names[c])}</b>'
                      f'<span>{level(rows[c][1])} · 백분위 {rows[c][1]:.0f}</span></button></li>' for c in top) \
        or '<li class="none">이 날짜에 비교할 수 있는 자료가 없습니다.</li>'
    cell = rows.get(code)
    d = dt.date.fromisoformat(day)
    day_label = f"{d.year}년 {d.month}월 {d.day}일 ({'월화수목금토일'[d.weekday()]})"
    if rows:
        comparable = sum(v[1] is not None for v in rows.values())
        status = f"{len(rows)}개 시군구 방문자 추정값 확인 · {comparable}개 온도 산정 · {len(rows)-comparable}개 비교 자료 부족 · {len(regions)-len(rows)}개 미확인(회색은 0명 아님)"
    else:
        status = "이 날짜의 방문자 자료는 미확인입니다. 회색은 0명이 아닙니다."
    cities = ai["cities"]
    ai_list = "".join(f'<li><b>{esc(e["name"])}</b><span>AI {len(e["models"])}종 언급</span></li>' for e in cities["entities"][:8])
    ranges = " · ".join(f'{y}년 {v["first"]} ~ {v["last"]} ({v["days"]}일, {v["rows"]:,}행)' for y, v in manifest["coverage"].items()) \
        or "방문자 자료가 아직 탑재되지 않았습니다."
    summary = (f"{day_label} {names[code]} 추정 방문자 {fmt(cell[0])}명. " if cell else "") + \
        "날짜를 움직이면 전국 250개 시군구의 방문 온도가 바뀌는 여행 달력. 한국관광공사 이동통신 추정 자료와 GenRank AI 추천을 구분해 보여 줍니다."
    boot = json.dumps(dict(manifest, box=box, events=events), ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    values = {
        "TITLE": "여행온도 365 | 언제 떠날지 먼저 고르는 전국 지도", "DESCRIPTION": esc(summary), "SITE": esc(site),
        **{name.split(".")[0].upper() + "_HASH": hashlib.sha256((HERE / "static" / name).read_bytes()).hexdigest()[:12] for name in COPY},
        "BOOT": boot, "VIEWBOX": " ".join(map(str, box)), "PATHS": "".join(paths),
        "OPTIONS": "".join(f'<option value="{r["code"]}"{" selected" if r["code"] == code else ""}>{esc(r["name"])}</option>'
                           for r in sorted(regions, key=lambda r: r["name"])),
        "YEARS": "".join(f'<label><input type="radio" name="year" value="{y}"{" checked" if y == d.year else ""}>'
                         f'<span>{y}{" 계획" if y == manifest["planYear"] else ""}</span></label>'
                         for y in manifest["years"] + [manifest["planYear"]]),
        "DAY": day, "DAY_LABEL": day_label, "MAX_DAY": f'{manifest["planYear"]}-12-31', "MIN_DAY": f'{manifest["years"][0]}-01-01',
        "DAY_INDEX": str(d.timetuple().tm_yday - 1), "DAY_MAX": str(365 if d.year % 4 == 0 else 364),
        "STATUS": status, "RANKING": ranking, "REGION": esc(names[code]),
        "VALUE": f"{fmt(cell[0])}명" if cell else "미확인",
        "LEVEL": (f"{level(cell[1])} · 이 지역 {d.year}년 확보 {cell[2]}일 중 백분위 {cell[1]:.0f}" if cell and cell[1] is not None
                  else "방문 추정값은 있지만 비교할 확보일이 부족합니다." if cell
                  else "방문자 추정 자료 미확인. 0명을 뜻하지 않습니다."),
        "AI_META": esc(f'{cities["week"]} 주차 · “{cities["question"]}”'), "AI_LIST": ai_list, "COVERAGE": esc(ranges),
        "AI_WEEK": esc(cities["week"]), "EVENT_COUNT": str(len(events)),
        "ANSWER": f'<h3>왜 많았나, 왜 적었나</h3><p class="lead">{esc(first_answer(years_data, day, code, events))}</p>',
    }
    return re.sub(r"\{\{([A-Z_]+)\}\}", lambda m: values[m.group(1)], template)


def share_image(regions, rows):
    """기본 날짜의 실제 색으로 og.png를 그린다."""
    shapes, pts = [], []
    for r in regions:
        d = compact_path(r["path"], keep_small=r["code"] == "47940")
        rings = [path_points(m) for m in re.findall(r"M[^z]+z", d)]
        pts += [p for ring in rings for p in ring]
        cell = rows.get(r["code"])
        shapes.append((rings, None if not cell or cell[1] is None else min(7, int(cell[1] // 12.5))))
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return og_image.render(shapes, [min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)])


def build(db, out, *, allow_empty=False, site=SITE, today=None, snapshot=HERE / "genrank-snapshot.json"):
    regions = load_regions()
    codes = {r["code"] for r in regions}
    db, out = Path(db), Path(out)
    raw = {} if allow_empty and not db.is_file() else read_visitors(db, codes, today)
    if not re.fullmatch(r"https://[^\s\"'<>]+/", site):
        raise BuildError("--site-url 은 https:// 로 시작하고 / 로 끝나야 합니다.")
    data = {y: aggregate(rows) for y, rows in raw.items()}
    ai = build_ai(json.loads(Path(snapshot).read_text(encoding="utf-8")), regions)
    reviewed = load_events(regions, ai)
    years = sorted(set(DEFAULT_YEARS) | set(data))
    files = {str(y): f"visitors-{y}.json.gz" for y in sorted(data)}
    manifest = {
        "years": years, "planYear": PLAN_YEAR, "files": files,
        "defaultDate": default_date(data) or f"{years[-1]}-01-01",
        "defaultRegion": DEFAULT_REGION, "breaks": volume_breaks(v for rows in raw.values() for _, _, v in rows),
        "weeklyBreaks": volume_breaks(week_totals(raw)),
        "coverage": {str(y): {"first": min(d), "last": max(d), "days": len(d), "rows": len(raw[y])} for y, d in sorted(data.items())},
    }
    template = (HERE / "static" / "index.html").read_text(encoding="utf-8")
    index = page(template, regions, data, ai, manifest, site, reviewed["events"])  # 쓰기 전에 모두 계산해 실패 시 기존 산출물을 보존
    day = manifest["defaultDate"]
    image = share_image(regions, data.get(int(day[:4]), {}).get(day, {}))
    out.mkdir(parents=True, exist_ok=True)
    (out / "og.png").write_bytes(image)
    for old in out.glob("visitors-*.json.gz"):
        if old.name not in files.values():
            old.unlink()
    for y, days in data.items():
        body = json.dumps({"year": y, "days": days, "covered": len(raw[y])}, separators=(",", ":")).encode()
        (out / files[str(y)]).write_bytes(gzip.compress(body, 9, mtime=0))
    (out / "genrank.json").write_text(json.dumps(ai, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "events.json").write_text(json.dumps(reviewed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for name in COPY:
        (out / name).write_bytes((HERE / "static" / name).read_bytes())
    (out / "index.html").write_text(index, encoding="utf-8", newline="\n")
    (out / "robots.txt").write_text(f"User-agent: *\nAllow: /\n", encoding="utf-8", newline="\n")
    (out / ".nojekyll").write_bytes(b"")
    return manifest


def main(argv=None):
    p = argparse.ArgumentParser(description="여행온도 365 GitHub Pages 빌드")
    p.add_argument("--db", default=str(HERE / "visitors.sqlite3"))
    p.add_argument("--out", default=str(HERE / "docs"))
    p.add_argument("--site-url", default=SITE, help="canonical/og:image에 쓰는 공개 주소(/로 끝남)")
    p.add_argument("--allow-empty", action="store_true", help="DB가 없을 때 모든 지역을 미확인으로 빌드")
    p.add_argument("--expect-days", type=int, help="전체 날짜 수가 다르면 중단")
    p.add_argument("--expect-rows", type=int, help="전체 행 수가 다르면 중단")
    a = p.parse_args(argv)
    try:
        if a.expect_days is not None or a.expect_rows is not None:
            years = read_visitors(a.db, {r["code"] for r in load_regions()})
            days, rows = sum(len({r[0] for r in v}) for v in years.values()), sum(map(len, years.values()))
            if a.expect_days not in (None, days) or a.expect_rows not in (None, rows):
                raise BuildError(f"기대값과 다릅니다: 실제 {days}일 / {rows}행")
        m = build(a.db, a.out, allow_empty=a.allow_empty, site=a.site_url)
    except (BuildError, OSError, KeyError, ValueError) as e:
        print("빌드 중단:", e, file=sys.stderr)
        return 1
    for y, c in m["coverage"].items():
        print(f'{y}: {c["first"]} ~ {c["last"]} / {c["days"]}일 / {c["rows"]}행')
    if not m["coverage"]:
        print("주의: 방문자 자료 없이 빌드했습니다. 모든 지역이 미확인으로 표시됩니다.")
    print("기본 날짜", m["defaultDate"], "| 출력", a.out)
    for f in sorted(Path(a.out).iterdir()):
        if f.suffix != ".md" and f.is_file():
            print(f"  {f.name:28}{f.stat().st_size:>10,} B")
    return 0


if __name__ == "__main__":
    sys.exit(main())
