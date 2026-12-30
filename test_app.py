import datetime as dt,json,tempfile,threading,unittest,os
from pathlib import Path
from contextlib import closing
from unittest.mock import patch
from urllib.request import urlopen
from urllib.error import HTTPError
import app,data_layer as d

class TravelTest(unittest.TestCase):
    def setUp(self):
        d.cache.clear()
        self.s=app.ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
        self.t=threading.Thread(target=self.s.serve_forever,daemon=True);self.t.start()
        self.base=f"http://127.0.0.1:{self.s.server_port}"
    def tearDown(self):
        self.s.shutdown();self.t.join();self.s.server_close()
    def test_home_date_region(self):
        with urlopen(self.base+"/?date=2026-01-05&region=11110") as r: html=r.read().decode()
        self.assertIn("여행온도",html);self.assertIn("서울특별시 종로구",html);self.assertIn("2026-01-05",html);self.assertIn("출처: GenRank.com",html)
        self.assertEqual(len(d.REGIONS),250)
        self.assertIn('data-code="11110"',html)
    def test_no_data_unknown(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(app,"year_data",side_effect=lambda year:d.year_data(year,Path(tmp)/"missing")):
                with urlopen(self.base+"/api/year?year=2026") as r: self.assertEqual(json.load(r),{"days":{},"covered":0})
        with patch.dict(os.environ,{"GENRANK_API_KEY":""}), tempfile.TemporaryDirectory() as tmp, patch.object(d,"HERE",Path(tmp)):
            with self.assertRaises(HTTPError) as e: urlopen(self.base+"/api/genrank")
            self.assertEqual(e.exception.code,503)
    def test_percentile_and_filter(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.db"
            with closing(d.database(p)) as c, c:
                c.executemany("INSERT INTO visitors VALUES(?,?,?)",[(f"2025-01-{i:02}", "11110",i) for i in range(1,31)])
            result=d.year_data(2025,p)
            self.assertEqual(result["covered"],30);self.assertEqual(result["days"]["2025-01-30"]["11110"][1],98)
        self.assertIsNone(d.parse_visitor({"touDivNm":"현지인(a)"}))
        self.assertEqual(d.parse_visitor({"touDivNm":"외지인(b)","baseYmd":"20250101","signguCode":"11110","touNum":"10.5"}),("2025-01-01","11110",10.5))
    def test_real_contract_mock_only(self):
        fixture={"week_start":"2026-12-27","question":{"text":"Synthetic question"},"models":[{"model_id":"1","name":"Synthetic AI"}],"responses":[{"status":"ok","model_id":"1","entities":[{"name":"Synthetic city","rank":1,"role":"answer"},{"name":"Synthetic city","rank":2,"role":"answer"}]}]}
        with patch.dict(os.environ,{"GENRANK_API_KEY":"test-secret"}),patch.object(d,"read_json",return_value=fixture) as upstream:
            for _ in range(2):
                with urlopen(self.base+"/api/genrank?topic=cities") as r: out=json.load(r)
                self.assertEqual(out["entities"][0]["models"],["Synthetic AI"]);self.assertNotIn("test-secret",json.dumps(out));self.assertEqual(out["week"],"2026-12-27")
            upstream.assert_called_once()
if __name__=="__main__": unittest.main()
