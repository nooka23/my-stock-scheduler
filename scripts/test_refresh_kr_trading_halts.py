import unittest
import pandas as pd
from refresh_kr_trading_halts import parse_flags


class TradingHaltTests(unittest.TestCase):
    def test_explicit_flags_only(self):
        frame = pd.DataFrame({"ShortCode": ["001470", "005930"], "Stop": [" Y ", "N"], "PrevVol": [100, 0]})
        self.assertEqual(parse_flags(frame, "KOSPI", 2), {"001470": "Y", "005930": "N"})

    def test_incomplete_or_invalid_download_does_not_pass(self):
        for flags in [["Y"], ["Y", "?"], ["Y", None], ["Y", ""]]:
            codes = ["001470", "005930"][:len(flags)]
            with self.subTest(flags=flags), self.assertRaises(ValueError):
                parse_flags(pd.DataFrame({"ShortCode": codes, "Stop": flags}), "KOSPI", 2)

    def test_contradictory_flag_rejected(self):
        with self.assertRaises(ValueError):
            parse_flags(pd.DataFrame({"ShortCode": ["001470", "001470"], "Stop": ["Y", "N"]}), "KOSPI", 2)
