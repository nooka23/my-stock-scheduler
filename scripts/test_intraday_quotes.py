import unittest
from datetime import datetime
from decimal import Decimal
from unittest.mock import Mock

from update_intraday_quotes import fetch, rank_snapshot, ranking_fields, session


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

    def test_ranking_fields(self):
        price = Decimal("326.57")
        self.assertEqual(
            ranking_fields("US", {"curr": "USD", "tamt": "13632723", "rate": "-0.34",
                                  "shar": "14532200000"}, price),
            (Decimal("13632723000"), Decimal("-0.34"), Decimal("4745780554000")),
        )
        self.assertEqual(ranking_fields("US", {"curr": "CAD", "tamt": "100"}, price),
                         (None, None, None))
        self.assertEqual(ranking_fields("KR", {"acml_tr_pbmn": "962651659700", "prdy_ctrt": "1.95"}, price),
                         (Decimal("962651659700"), Decimal("1.95"), None))
        self.assertEqual(ranking_fields("KR", {"acml_tr_pbmn": "NaN", "prdy_ctrt": ""}, price),
                         (None, None, None))

    def test_rankings(self):
        rows = [dict(code=code, price=Decimal("12.00"), trading_value=Decimal("700"),
                     change_pct=change, market_cap=Decimal(cap))
                for code, change, cap in [("B", Decimal("-2"), "50"), ("C", None, "100"),
                                          ("A", Decimal("2"), "10")]]
        rankings = rank_snapshot(rows)
        self.assertEqual([r["code"] for r in rankings["trading_value"]], ["A", "B", "C"])
        self.assertEqual([r["code"] for r in rankings["change_pct"]], ["A"])
        self.assertEqual([r["code"] for r in rankings["market_cap"]], ["C", "B", "A"])
        self.assertEqual(len(rank_snapshot([dict(rows[0], code=str(i)) for i in range(30)])
                             ["trading_value"]), 20)
        self.assertEqual(rankings["market_cap"][0]["market_cap"], "100")


if __name__ == "__main__":
    unittest.main()
