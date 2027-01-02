"""정적 빌드 테스트. 임시 폴더의 시험용 DB만 쓰며 배포 자료에는 영향을 주지 않는다."""
import datetime as dt, gzip, hashlib, io, json, os, re, sqlite3, struct, tempfile, unittest
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

import build_static as b
import data_layer

HERE = Path(__file__).resolve().parent
TODAY = dt.date(2026, 12, 30)


def make_db(path, rows):
    with closing(sqlite3.connect(path)) as c:
        c.execute("CREATE TABLE visitors(day TEXT, code TEXT, value REAL)")
        c.executemany("INSERT INTO visitors VALUES(?,?,?)", rows)
        c.commit()


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids, self.assets, self.maps = [], [], 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.append(a["id"])
        self.maps += tag == "path"
        if tag == "script" and "src" in a:
            self.assets.append(a["src"])
        if tag == "link" and a.get("rel") == "stylesheet":
            self.assets.append(a["href"])


class StaticBuild(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.db = self.dir / "t.sqlite3"
        self.codes = {r["code"] for r in b.load_regions()}

    def rows(self, n=40):
        return [((dt.date(2026, 1, 1) + dt.timedelta(i)).isoformat(), "47130", float(i + 1)) for i in range(n)]

    def reject(self, rows):
        self.db.unlink(missing_ok=True)
        make_db(self.db, rows)
        with self.assertRaises(b.BuildError):
            b.read_visitors(self.db, self.codes, TODAY)

    def test_bad_rows_stop_build(self):
        self.reject([("2026-02-30", "47130", 1)])
        self.reject([("20260201", "47130", 1)])
        self.reject([("2026-12-30", "47130", 1)])
        self.reject([("2026-01-01", "99999", 1)])
        self.reject([("2026-01-01", "47130", -1)])
        self.reject([("2026-01-01", "47130", None)])
        self.reject([("2026-01-01", "47130", 1), ("2026-01-01", "47130", 2)])

    def test_percentile_midrank_and_minimum_days(self):
        self.assertIsNone(b.aggregate(self.rows(29))["2026-01-01"]["47130"][1])
        tied = [(d, c, 5.0) for d, c, _ in self.rows(30)]
        self.assertEqual(b.aggregate(tied)["2026-01-01"]["47130"], [5, 50.0, 30])
        full = b.aggregate(self.rows(40))
        self.assertEqual(full["2026-01-01"]["47130"][1], 1.25)
        self.assertEqual(full["2026-02-09"]["47130"][1], 98.75)

    def test_week_totals_use_complete_monday_weeks_only(self):
        days = [(dt.date(2025, 12, 29) + dt.timedelta(i)).isoformat() for i in range(14)]
        years = {}
        for i, d in enumerate(days):
            years.setdefault(int(d[:4]), []).append((d, "47130", 10.0))
            if i != 9:  # 둘째 주에 하루가 빠진 지역
                years[int(d[:4])].append((d, "11110", 20.0))
        self.assertEqual(sorted(b.week_totals(years)), [70, 70, 140])
        self.assertEqual(list(b.week_totals({2026: [("2026-01-01", "47130", 5.0)]})), [])
        self.assertEqual(b.volume_breaks([]), [])

    def test_ai_snippets_are_optional_and_checked(self):
        entity = {"name": "경주", "models": ["모델A"], "answer_positions": [2, 5], "reason_tags": [], "answer_citation_domains": []}
        regions = b.load_regions()

        def build(**extra):
            return b.build_ai({"cities": {"week": "2026-12-27", "question": "q", "source": "https://www.genrank.com/ko-kr/q/x",
                                          "entities": [{**entity, **extra}]}}, regions)["cities"]["entities"][0]

        self.assertEqual((build()["evidence"], build()["positions"]), ([], [2, 5]))
        good = {"model": "모델A", "position": 2, "text": "경주는 역사 도시입니다."}
        self.assertEqual(build(evidence=[good, {**good, "position": None}])["evidence"],
                         [{**good, "position": p, "source": "https://www.genrank.com/ko-kr/q/x"} for p in (2, None)])
        for bad in ({"model": "모델B"}, {"position": 3}, {"text": "역사 도시"}, {"text": "경주" * 200}, {"text": None}):
            with self.assertRaises(b.BuildError, msg=bad):
                build(evidence=[{**good, **bad}])

    def test_genrank_snippets_quote_only_the_named_entity_and_model(self):
        def answer(model, text, names):
            return {"status": "ok", "model_id": model, "response_text": text,
                    "entities": [{"name": n, "rank": i + 1, "role": "answer"} for i, n in enumerate(names)]}
        raw = {"week_start": "2026-12-27", "question": {"text": "q"},
               "models": [{"model_id": "1", "name": "모델A"}, {"model_id": "2", "name": "모델B"}],
               "responses": [answer("1", "1. **경주**: 유적이 많은 [역사](https://x.example/a.b) 도시\n2. 강릉\n바다가 좋습니다.\n경주와 부산은 음식이 좋다.",
                                    ["경주", "강릉", "부산"]),
                             answer("2", "경주는 3.5km 산책로가 있습니다. 경주 추천!", ["경주"]),
                             answer("2", "강릉 해변 " + "가" * 300, ["강릉"])]}
        with patch.dict(os.environ, {"GENRANK_API_KEY": "k"}), patch.object(data_layer, "read_json", return_value=raw), \
                patch.dict(data_layer.cache, clear=True):
            rows = {e["name"]: e for e in data_layer.genrank("cities")["entities"]}
        self.assertEqual(rows["경주"]["evidence"], [{"model": "모델A", "position": 1, "text": "경주: 유적이 많은 역사 도시"},
                                                  {"model": "모델B", "position": 1, "text": "경주는 3.5km 산책로가 있습니다."}])
        self.assertEqual(rows["경주"]["answer_positions"], [1, 1])
        self.assertEqual(rows["부산"]["evidence"], [])  # 여러 곳을 함께 말한 문장은 한 곳의 이유로 쓰지 않는다
        self.assertEqual(rows["부산"]["reason_tags"], ["미식"])
        self.assertEqual([s["model"] for s in rows["강릉"]["evidence"]], ["모델B"])  # 이름 없는 다음 줄은 붙이지 않는다
        self.assertEqual(len(rows["강릉"]["evidence"][0]["text"]), data_layer.SNIPPET_MAX)

    def test_genrank_explicit_edition_is_requested_and_never_substituted(self):
        raw = {"week_start": "2026-12-27", "question": {"text": "q"}, "models": [],
               "responses": [{"status": "ok", "model_id": 1, "entities": []}]}
        with patch.dict(os.environ, {"GENRANK_API_KEY": "k"}), patch.dict(data_layer.cache, clear=True), \
                patch.object(data_layer, "read_json", return_value=raw) as read:
            self.assertEqual(data_layer.genrank("cities", "2026-12-27")["week"], "2026-12-27")
            self.assertTrue(read.call_args.args[0].endswith("?language=ko&week=2026-12-27"))
            with self.assertRaises(ValueError):
                data_layer.genrank("cities", "2026-12-20")
            with self.assertRaises(ValueError):
                data_layer.genrank("cities", "2026-12-28")
            self.assertEqual(read.call_count, 2)

    def test_genrank_snapshot_preserves_other_editions_and_failed_refresh(self):
        path = self.dir / "snap.json"
        with patch.dict(os.environ, {"GENRANK_API_KEY": "k"}), \
                patch.object(data_layer, "genrank", side_effect=lambda topic, week: {"week": week}):
            for week in ("2026-12-27", "2026-12-20", "2027-01-03"):
                data_layer.save_genrank_snapshot(week, path)
        before = path.read_bytes()
        saved = json.loads(before)
        self.assertEqual(saved["cities"]["week"], "2027-01-03")
        self.assertEqual(saved["cities@2026-12-27"]["week"], "2026-12-27")
        self.assertEqual(saved["cities@2026-12-20"]["week"], "2026-12-20")
        with patch.dict(os.environ, {"GENRANK_API_KEY": "k"}), \
                patch.object(data_layer, "genrank", side_effect=OSError):
            with self.assertRaises(OSError):
                data_layer.save_genrank_snapshot("2027-01-10", path)
        self.assertEqual(path.read_bytes(), before)

    def test_reviewed_event_matches_historical_edition_even_after_refresh(self):
        regions = b.load_regions()
        snapshot = json.loads((HERE / "genrank-snapshot.json").read_text(encoding="utf-8"))
        older = snapshot["events"]
        snapshot["events@2026-12-27"] = older
        snapshot["events"] = {**older, "week": "2027-01-03", "entities": []}
        entries = b.load_events(regions, b.build_ai(snapshot, regions))["events"]
        festival = next(e for e in entries if e["name"] == "진해군항제")
        self.assertIn(("events", "2026-12-27"), {(g["topic"], g["week"]) for g in festival["genrank"]})
        self.assertNotIn(("events", "2027-01-03"), {(g["topic"], g["week"]) for g in festival["genrank"]})

    def test_api_key_header_is_not_forwarded_on_redirect(self):
        with patch.object(data_layer, "urlopen", return_value=io.BytesIO(b"{}")) as opened:
            data_layer.read_json("https://www.genrank.com/x", {"Authorization": "Bearer k"})
        request = opened.call_args.args[0]
        self.assertEqual((request.headers, request.unredirected_hdrs), ({}, {"Authorization": "Bearer k"}))

    def test_output_is_complete_and_relative(self):
        make_db(self.db, self.rows())
        out = self.dir / "docs"
        out.mkdir()
        (out / "KEEP.md").write_text("보존", encoding="utf-8")
        b.build(self.db, out, today=TODAY)
        text = (out / "index.html").read_text(encoding="utf-8")
        page = Page()
        page.feed(text)
        self.assertNotIn("{{", text)
        self.assertEqual(page.maps, 250)
        self.assertEqual(len(page.ids), len(set(page.ids)))
        for a in page.assets:
            self.assertFalse(a.startswith(("/", "http")), a)
            name, v = a.split("?v=")
            self.assertTrue((out / name).is_file(), a)
            self.assertEqual(v, hashlib.sha256((out / name).read_bytes()).hexdigest()[:12])
        boot = json.loads(re.search(r'id="boot"[^>]*>(.*?)</script>', text, re.S).group(1))
        self.assertEqual(boot["weeklyBreaks"], [56, 100, 150, 200])  # 완성된 주 5개: 56, 105, 154, 203, 252
        for name in boot["files"].values():
            self.assertTrue((out / name).is_file(), name)
        days = json.loads(gzip.decompress((out / "visitors-2026.json.gz").read_bytes()))["days"]
        self.assertEqual(len(days), 40)
        self.assertNotIn("11110", days["2026-01-01"])  # 없는 지역을 0으로 채우지 않는다
        self.assertEqual((out / "KEEP.md").read_text(encoding="utf-8"), "보존")
        self.assertEqual(boot["events"], json.loads((out / "events.json").read_text(encoding="utf-8"))["events"])
        self.assertEqual(len(boot["events"]), 5)
        self.assertFalse(list(out.glob("*.sqlite3")))
        image = (out / "og.png").read_bytes()
        self.assertEqual(struct.unpack(">II", image[16:24]), (1200, 630))

    @unittest.skipUnless((HERE / "visitors.sqlite3").is_file(), "실제 visitors.sqlite3 없음")
    def test_real_database_in_temp_folder(self):
        """실제 자료 전체를 검증하고 임시 폴더에만 빌드한다."""
        out = self.dir / "real"
        m = b.build(HERE / "visitors.sqlite3", out)
        self.assertEqual({y: (c["first"], c["last"], c["days"], c["rows"]) for y, c in m["coverage"].items()},
                         {"2025": ("2025-01-01", "2025-12-09", 343, 80605), "2026": ("2026-01-01", "2026-08-05", 217, 49915)})
        rows = 0
        for name in m["files"].values():
            for cells in json.loads(gzip.decompress((out / name).read_bytes()))["days"].values():
                rows += len(cells)
        self.assertEqual(rows, 130520)
        total = sum(f.stat().st_size for f in out.iterdir())
        for f in out.iterdir():
            if f.suffix in (".html", ".js", ".css", ".json", ".txt"):
                body = f.read_text(encoding="utf-8")
                self.assertIsNone(re.search(r"serviceKey|API_KEY|[A-Z]:\\\\?Users|/home/|/workspace/", body), f.name)
        print(f'기본 날짜 {m["defaultDate"]}, 규모 구간 {m["breaks"]}, 주간 {m["weeklyBreaks"]}, 합계 {total:,} B',
              {f.name: f.stat().st_size for f in sorted(out.iterdir())})

    def test_events_are_validated_and_joined_by_exact_name(self):
        regions = b.load_regions()
        ai = b.build_ai(json.loads((HERE / "genrank-snapshot.json").read_text(encoding="utf-8")), regions)
        doc = json.loads((HERE / "events.json").read_text(encoding="utf-8"))
        events = b.load_events(regions, ai)["events"]
        self.assertEqual({e["name"]: {g["topic"]: len(g["models"]) for g in e["genrank"]} for e in events},
                         {"진해군항제": {"spring": 5, "events": 1}, "진주 남강유등축제": {"events": 2},
                          "보령 머드축제": {"events": 2}, "화천 산천어축제": {"events": 3}, "함평나비대축제": {}})
        for e in events:
            for g in e["genrank"]:
                self.assertEqual((g["name"], g["week"], g["source"]), (e["name"], "2026-12-27", ai[g["topic"]]["source"]))

        path = self.dir / "events.json"

        def load(**change):
            path.write_text(json.dumps({**doc, "events": [{**doc["events"][1], **change}]}), encoding="utf-8")
            return b.load_events(regions, ai, path)["events"]

        self.assertEqual(load(name="남강유등축제")[0]["genrank"], [])  # 비슷한 이름은 붙이지 않는다
        source = doc["events"][1]["sources"][0]
        for bad in ({"code": "99999"}, {"code": "47130"}, {"start": "2025-10-20"}, {"about": " "}, {"sources": []},
                    {"sources": [{**source, "url": "http://example.com"}]}, {"sources": [{**source, "type": "blog"}]},
                    {"genrankTopics": ["none"]}):
            with self.assertRaises(b.BuildError, msg=bad):
                load(**bad)
        with self.assertRaises(ValueError):
            load(end="2025-13-01")
        path.write_text(json.dumps({**doc, "events": [doc["events"][0]] * 2}), encoding="utf-8")
        with self.assertRaises(b.BuildError):
            b.load_events(regions, ai, path)

    def test_first_answer_never_invents(self):
        event = [{"code": "47130", "name": "시험 행사", "start": "2026-02-05", "end": "2026-02-05"}]
        data = {2026: b.aggregate(self.rows(40))}
        self.assertIn("자료가 없어", b.first_answer(data, "2026-06-01", "47130", []))
        self.assertIn("판단하지 않았습니다", b.first_answer({2026: b.aggregate(self.rows(15))}, "2026-01-01", "47130", []))
        self.assertIn("맞는 행사가 없습니다", b.first_answer(data, "2026-02-05", "47130", []))
        self.assertIn("시험 행사", b.first_answer(data, "2026-02-05", "47130", event))

    def test_app_ids_exist_in_template(self):
        template = (HERE / "static" / "index.html").read_text(encoding="utf-8")
        app = (HERE / "static" / "app.js").read_text(encoding="utf-8")
        used = set(re.findall(r"\$\('([\w-]+)'\)", app)) - {"now", "weekly-compare-chart"}  # app.js가 직접 만든다
        self.assertEqual(used - set(re.findall(r'id="([\w-]+)"', template)), set())

    def test_ai_matching_never_guesses(self):
        regions = b.load_regions()
        self.assertEqual(b.match_region("경주", regions), ("unit", "47130"))
        for name in ("서울", "부산", "제주", "전주", "수원", "거제도"):
            self.assertIsNone(b.match_region(name, regions), name)
        self.assertTrue(set(b.UNITS.values()) <= self.codes)


if __name__ == "__main__":
    unittest.main()
