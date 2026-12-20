"""Refresh MH's last complete KIS trading-halt snapshot, independently of OHLCV."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile

from dotenv import load_dotenv
from kis_master_loader import download_and_parse_kosdaq_master, download_and_parse_kospi_master
from supabase import create_client


def parse_flags(frame, market, min_rows=500):
    if not {"ShortCode", "Stop"}.issubset(frame.columns):
        raise ValueError(f"{market}: incomplete KIS status data")
    codes = frame.ShortCode.astype("string").str.strip()
    valid = codes.str.fullmatch(r"[0-9A-Z]{6}", na=False)
    statuses = frame.loc[valid, "Stop"].astype("string").str.strip().str.upper()
    listed_codes = codes[valid]
    if len(listed_codes) < min_rows or not statuses.isin(["Y", "N"]).all():
        raise ValueError(f"{market}: invalid KIS trading-halt snapshot")
    mapped = {}
    for code, status in zip(listed_codes, statuses):
        if code in mapped and mapped[code] != status:
            raise ValueError(f"{market}: contradictory status for {code}")
        mapped[code] = status
    return mapped


def snapshot():
    groups = {}
    with tempfile.TemporaryDirectory() as temp:
        for market, downloader in [
            ("KOSPI", download_and_parse_kospi_master),
            ("KOSDAQ", download_and_parse_kosdaq_master),
        ]:
            groups[market] = parse_flags(downloader(temp), market)
    kospi, kosdaq = groups["KOSPI"], groups["KOSDAQ"]
    if any(kospi[code] != kosdaq[code] for code in kospi.keys() & kosdaq.keys()):
        raise ValueError("Conflicting KIS market flags")
    return {
        "singleton": True,
        "observed_at": datetime.now(timezone.utc).isoformat(),
        "halted_codes": sorted(code for code, state in (kospi | kosdaq).items() if state == "Y"),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    payload = snapshot()
    if not args.dry_run:
        root = Path(__file__).resolve().parents[1]
        load_dotenv(root / ".env.local")
        db = create_client(os.environ["NEXT_PUBLIC_SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
        db.table("kr_trading_halt_snapshot").upsert(payload, on_conflict="singleton").execute()
    print(json.dumps({"observed_at": payload["observed_at"], "trading_halt_count": len(payload["halted_codes"]), "dry_run": args.dry_run}))


if __name__ == "__main__":
    main()
