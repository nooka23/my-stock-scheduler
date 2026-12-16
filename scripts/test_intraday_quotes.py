import unittest
from datetime import datetime
from unittest.mock import Mock

from update_intraday_quotes import fetch, session


class IntradayTest(unittest.TestCase):
    def test_hours(self):
        for market, kst, expected in [
            ("US", "2026-12-16T23:30", True), ("US", "2026-12-17T06:00", False),
            ("US", "2026-07-15T22:30", True), ("US", "2026-07-16T05:00", False),
            ("US", "2026-11-27T23:30", True), ("US", "2026-11-28T03:00", False),
            ("US", "2026-12-25T23:30", False), ("KR", "2026-12-16T09:00", True),
            ("KR", "2026-12-16T15:30", False), ("KR", "2026-12-25T10:00", False),
        ]:
            with self.subTest(kst=kst):
                self.assertEqual(bool(session(market, datetime.fromisoformat(kst + "+09:00"))), expected)

    def test_symbols(self):
        client = Mock()
        client.session.get.return_value.json.return_value = {
            "rt_cd": "0", "output2": [
                {"symb": "BRK/B", "excd": "NYS", "last": "500.12"},
                {"symb": "AB", "excd": "NAS", "last": "100"},
                {"symb": "CD", "excd": "NYS", "last": "0"},
            ]}
        self.assertEqual(fetch(client, "US", dict.fromkeys(["BRK.B", "AB", "CD"], "NYS")),
                         {"BRK.B": "500.12"})
        self.assertEqual(client.session.get.call_args.kwargs["params"]["SYMB_01"], "BRK/B")


if __name__ == "__main__":
    unittest.main()
