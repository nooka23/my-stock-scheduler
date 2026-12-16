"""Refresh owner-only KIS snapshots during regular sessions. Never write daily bars."""
import fcntl
import json
import os
from pathlib import Path
import tempfile
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

CACHE = Path.home() / "Library/Application Support/my-stock-scheduler"
MARKETS = {"KR": ("XKRX", "Asia/Seoul", 30), "US": ("XNYS", "America/New_York", 10)}
EXCHANGES = {"XNAS": "NAS", "XNYS": "NYS", "XASE": "AMS"}


def session(market, now):
    name, zone, _ = MARKETS[market]
    local = now.astimezone(ZoneInfo(zone))
    if local.weekday() >= 5 or not 9 <= local.hour < 17:
        return None
    import exchange_calendars as xcals
    calendar = xcals.get_calendar(name)
    day = local.date().isoformat()
    if not calendar.is_session(day):
        return None
    close = calendar.session_close(day).to_pydatetime()
    if calendar.session_open(day) <= now < close:
        return day, close
    return None


def universe(db, market, day):
    if market == "US":
        rows = []
        while True:
            page = (db.schema("market_data").table("us_equity_universe")
                    .select("ticker,primary_exchange").eq("is_active", True)
                    .eq("security_type", "CS").eq("is_etf", False)
                    .order("ticker").range(len(rows), len(rows) + 999).execute().data)
            if not page:
                break
            rows.extend(page)
        return {r["ticker"]: EXCHANGES[r["primary_exchange"]] for r in rows}

    import kis_master_loader
    cache = CACHE / "intraday-kr.json"
    if cache.exists():
        saved = json.loads(cache.read_text())
        if saved["day"] == day:
            return saved["symbols"]
    with tempfile.TemporaryDirectory() as directory:
        previous = os.getcwd()
        try:
            os.chdir(directory)
            df = kis_master_loader.get_all_stocks(include_market_cap=False)
        finally:
            os.chdir(previous)
    if set(df.Market) != {"KOSPI", "KOSDAQ"}:
        raise RuntimeError("Incomplete KIS master")
    symbols = dict.fromkeys(sorted(set(df.Code)), "J")
    tmp = cache.with_suffix(".tmp")
    tmp.write_text(json.dumps({"day": day, "symbols": symbols}))
    tmp.replace(cache)
    return symbols


def fetch(client, market, batch):
    from collect_us_market_data import KIS_BASE_URL
    params = {}
    if market == "KR":
        path, tr = "domestic-stock/v1/quotations/intstock-multprice", "FHKST11300006"
        for i, symbol in enumerate(batch, 1):
            params[f"FID_COND_MRKT_DIV_CODE_{i}"] = "J"
            params[f"FID_INPUT_ISCD_{i}"] = symbol
    else:
        path, tr = "overseas-price/v1/quotations/multprice", "HHDFS76220000"
        params = {"AUTH": "", "NREC": str(len(batch))}
        for i, (symbol, exchange) in enumerate(batch.items(), 1):
            params[f"EXCD_{i:02}"] = exchange
            params[f"SYMB_{i:02}"] = symbol.replace(".", "/")
    client.rate_limiter.wait()
    response = client.session.get(f"{KIS_BASE_URL}/uapi/{path}", params=params, timeout=(4, 8),
        headers={"authorization": f"Bearer {client.token}", "appkey": client.app_key,
                 "appsecret": client.app_secret, "tr_id": tr, "custtype": "P"})
    response.raise_for_status()
    data = response.json()
    if data.get("rt_cd") != "0":
        from collect_us_market_data import TOKEN_ERROR_CODES
        if data.get("msg_cd") in TOKEN_ERROR_CODES:
            client.token = client.token_manager.refresh_token()
        raise ValueError("KIS request failed")
    prices = {}
    for row in data["output" if market == "KR" else "output2"]:
        if market == "KR":
            symbol, raw = row["inter_shrn_iscd"].strip(), row["inter2_prpr"]
        else:
            symbol, raw = row["symb"].strip().replace("/", "."), row["last"]
            if batch.get(symbol) != row["excd"].strip():
                continue
        try:
            value = Decimal(str(raw))
            if symbol in batch and value.is_finite() and value > 0:
                prices[symbol] = str(value)
        except InvalidOperation:
            continue
    return prices


def refresh(market, day, close):
    import requests
    from collect_us_market_data import (KisClient, KIS_APP_KEY, KIS_APP_SECRET, create_client,
                                        SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    start = time.monotonic()
    db = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    symbols = universe(db, market, day)
    if not symbols:
        raise RuntimeError("Empty universe")
    client = KisClient(KIS_APP_KEY, KIS_APP_SECRET)
    client.rate_limiter.interval_seconds = 0.25
    client.token = client.token_manager.get_token()
    size = MARKETS[market][2]
    rows = {}
    errors = 0
    for attempt in range(3):
        pending = [s for s in symbols if s not in rows]
        if not pending:
            break
        if attempt:
            time.sleep(2 ** attempt)
        for i in range(0, len(pending), size):
            if datetime.now(timezone.utc) >= close or time.monotonic() - start > 480:
                break
            batch = {s: symbols[s] for s in pending[i:i + size]}
            try:
                prices = fetch(client, market, batch)
            except (requests.RequestException, ValueError, KeyError, TypeError):
                errors += 1
                if errors >= 25:
                    raise RuntimeError("Too many KIS request errors")
                continue
            stamp = datetime.now(timezone.utc)
            if stamp >= close:
                break
            for symbol, price in prices.items():
                rows[symbol] = dict(market=market, symbol=symbol, price=price, session_date=day,
                                    fetched_at=stamp.isoformat(), closes_at=close.isoformat())
    values = list(rows.values())
    for i in range(0, len(values), 500):
        db.table("intraday_quotes").upsert(values[i:i+500], on_conflict="market,symbol",
                                           returning="minimal").execute()
    print(datetime.now().isoformat(), market, day, len(rows), "/", len(symbols),
          "errors", errors, "seconds", round(time.monotonic()-start, 1),
          "missing", sorted(symbols.keys()-rows.keys())[:15], flush=True)
    if len(rows) < len(symbols) * .99:
        raise RuntimeError("Incomplete snapshot")


def main():
    CACHE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (CACHE / "intraday.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        now = datetime.now(timezone.utc)
        for market in MARKETS:
            window = session(market, now)
            if window:
                refresh(market, *window)


if __name__ == "__main__":
    main()
