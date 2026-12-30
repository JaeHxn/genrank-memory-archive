import io
import json
import os
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen
from unittest.mock import patch

import app


class SmokeTest(unittest.TestCase):
    def setUp(self):
        app.CACHE = (0, None)
        self.server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def test_page_and_live_route_contract_with_mock_data(self):
        fixture = {"week_start": "2026-12-28", "rankings": [
            {"rank": 2, "name": "Synthetic B"}, {"rank": 1, "name": "Synthetic A"}]}
        with patch.dict(os.environ, {"GENRANK_API_KEY": "test-credential"}), patch.object(
            app, "urlopen", return_value=io.BytesIO(json.dumps(fixture).encode())
        ) as upstream:
            with urlopen(self.base + "/") as page:
                self.assertIn("추억 대진표", page.read().decode())
            for _ in range(2):
                with urlopen(self.base + "/api/rankings") as response:
                    data = json.load(response)
                self.assertEqual(data["week_start"], "2026-12-28")
                self.assertEqual([row["rank"] for row in data["rankings"]], [1, 2])
            upstream.assert_called_once()
            self.assertEqual(upstream.call_args.args[0].get_header("Authorization"), "Bearer test-credential")
            self.assertEqual(upstream.call_args.args[0].full_url, app.URL)

    def test_no_key_does_not_return_fake_data(self):
        with patch.dict(os.environ, {"GENRANK_API_KEY": ""}):
            with self.assertRaises(HTTPError) as failure:
                urlopen(self.base + "/api/rankings")
        with failure.exception as response:
            self.assertEqual(response.code, 503)
            self.assertNotIn("rankings", json.load(response))


if __name__ == "__main__":
    unittest.main()
