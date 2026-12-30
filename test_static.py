"""정적 빌드 테스트. 임시 폴더의 시험용 DB만 쓰며 배포 자료에는 영향을 주지 않는다."""
import datetime as dt, gzip, json, re, sqlite3, struct, tempfile, unittest
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path

import build_static as b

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
            self.assertTrue((out / a).is_file(), a)
        boot = json.loads(re.search(r'id="boot"[^>]*>(.*?)</script>', text, re.S).group(1))
        for name in boot["files"].values():
            self.assertTrue((out / name).is_file(), name)
        days = json.loads(gzip.decompress((out / "visitors-2026.json.gz").read_bytes()))["days"]
        self.assertEqual(len(days), 40)
        self.assertNotIn("11110", days["2026-01-01"])  # 없는 지역을 0으로 채우지 않는다
        self.assertEqual((out / "KEEP.md").read_text(encoding="utf-8"), "보존")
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
        print(f'기본 날짜 {m["defaultDate"]}, 규모 구간 {m["breaks"]}, 합계 {total:,} B',
              {f.name: f.stat().st_size for f in sorted(out.iterdir())})

    def test_app_ids_exist_in_template(self):
        template = (HERE / "static" / "index.html").read_text(encoding="utf-8")
        app = (HERE / "static" / "app.js").read_text(encoding="utf-8")
        used = set(re.findall(r"\$\('([\w-]+)'\)", app)) - {"now"}  # now는 달력이 만든다
        self.assertEqual(used - set(re.findall(r'id="([\w-]+)"', template)), set())

    def test_ai_matching_never_guesses(self):
        regions = b.load_regions()
        self.assertEqual(b.match_region("경주", regions), ("unit", "47130"))
        for name in ("서울", "부산", "제주", "전주", "수원", "거제도"):
            self.assertIsNone(b.match_region(name, regions), name)
        self.assertTrue(set(b.UNITS.values()) <= self.codes)


if __name__ == "__main__":
    unittest.main()
