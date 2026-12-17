'use client';

import DashboardRankings from '@/components/DashboardRankings';
import WatchOrder, { ordered } from '@/components/WatchOrder';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import HomeCandles, { type Bar } from '@/components/HomeCandles';
import { createClientComponentClient } from '@/lib/supabase-browser';
import styles from './dashboard.module.css';

type Stock = { code: string; name: string; market: 'KR' | 'US' };
type Favorite = Stock & { group: string };
type Live = {
  symbol: string;
  market: string;
  price: number;
  fetched_at: string;
  closes_at: string;
  session_date: string;
};
type Raw = {
  date?: string;
  trade_date?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
const initial: Stock = { code: '005930', name: '삼성전자', market: 'KR' };
const DEFAULT_GROUP = '기본 그룹';
const periods = { '1개월': 22, '3개월': 65, '6개월': 130, '1년': 252, 전체: 1000 };
const db = createClientComponentClient;
const key = (s: Stock) => s.market + ':' + s.code;
const fmt = (n: number, us: boolean) =>
  n.toLocaleString('ko-KR', { minimumFractionDigits: us ? 2 : 0, maximumFractionDigits: us ? 4 : 0 });

async function historyFor(stock: Stock, limit: number) {
  let data: Raw[];
  if (stock.market === 'US') {
    const r = await fetch(
      '/api/us-equities/chart?ticker=' + encodeURIComponent(stock.code) + '&limit=' + limit,
    );
    if (!r.ok) throw Error();
    data = (await r.json()).rows;
  } else {
    const result = await db()
      .from('daily_prices_v2')
      .select('date,open,high,low,close,volume')
      .eq('code', stock.code)
      .order('date', { ascending: false })
      .limit(limit);
    if (result.error) throw result.error;
    data = result.data;
  }
  return data
    .filter((r) => Number(r.close) > 0)
    .reverse()
    .map((r) => ({
      time: String(r.date ?? r.trade_date),
      open: +r.open || +r.close,
      high: +r.high || +r.close,
      low: +r.low || +r.close,
      close: +r.close,
      volume: +r.volume || 0,
    }));
}

export default function Dashboard() {
  const [stock, select] = useState(initial);
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [group, setGroup] = useState(DEFAULT_GROUP);
  const [query, search] = useState('');
  const [matches, setMatches] = useState<Stock[]>([]);
  const [canRank, setCanRank] = useState(false);
  const [sidePanel, setSidePanel] = useState<'watch' | 'rank'>('watch');
  const [user, setUser] = useState('');
  const [message, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState('1년');
  const [history, setHistory] = useState<Record<string, Bar[]>>({});
  const [quotes, setQuotes] = useState<Record<string, Live>>({});
  const [chart, setChart] = useState<{ id: string; rows: Bar[] }>();
  const [failed, setFailed] = useState('');
  const [revision, refresh] = useState(0);
  const groups = [...new Set([DEFAULT_GROUP, ...favorites.map((f) => f.group)])];
  const list = useMemo(
    () => [...new Map(favorites.filter((f) => !group || group === f.group).map((f) => [key(f), f])).values()],
    [favorites, group],
  );
  const id = key(stock);
  const bars = chart?.id === id ? chart.rows : undefined;
  const us = stock.market === 'US';

  useEffect(() => {
    let active = true;
    const client = db();
    async function init() {
      const {
        data: { user },
      } = await client.auth.getUser();
      if (!user || !active) return;
      void client.rpc('wiki_is_owner').then(({ data }) => {
        if (active) setCanRank(data === true);
      });
      const { data, error } = await client
        .from('user_favorite_stocks')
        .select('company_code,company_name,group_name')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (!active) return;
      if (error) {
        notify('관심종목을 불러오지 못했습니다.');
        return;
      }
      const rows: Favorite[] = data.map((f) => ({
        code: f.company_code,
        name: f.company_name,
        market: /^\d[0-9A-Z]{5}$/.test(f.company_code) ? 'KR' : 'US',
        group: f.group_name || DEFAULT_GROUP,
      }));
      setFavorites(rows);
      setUser(user.id);
      const first = ordered(
        rows.filter((row) => row.group === DEFAULT_GROUP),
        DEFAULT_GROUP,
      )[0];
      if (first) select((current) => (current === initial ? first : current));
    }
    void init();
    const timer = setInterval(() => {
      if (!document.hidden) refresh((n) => n + 1);
    }, 600000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const q = query.trim().replace(/[^가-힣a-zA-Z0-9. -]/g, '');
    if (!q) return;
    const timer = setTimeout(async () => {
      const [kr, usa] = await Promise.all([
        db()
          .from('companies')
          .select('code,name')
          .or('name.ilike.%' + q + '%,code.ilike.%' + q + '%')
          .limit(8),
        fetch('/api/us-equities/search?q=' + encodeURIComponent(q) + '&limit=8')
          .then((r) => r.json())
          .catch(() => ({})),
      ]);
      if (active)
        setMatches([...(kr.data ?? []).map((s) => ({ ...s, market: 'KR' as const })), ...(usa.rows ?? [])]);
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    let active = true;
    historyFor(stock, 1000)
      .then((rows) => {
        if (active) {
          setChart({ id, rows });
          setHistory((h) => ({ ...h, [id]: rows.slice(-2) }));
          setFailed(rows.length ? '' : id);
        }
      })
      .catch(() => {
        if (active) setFailed(id);
      });
    return () => {
      active = false;
    };
  }, [stock, id, revision]);

  useEffect(() => {
    let active = true;
    const queue = [...list];
    async function worker() {
      while (active && queue.length) {
        const item = queue.shift()!;
        const rows = await historyFor(item, 2).catch(() => []);
        const k = key(item);
        if (active && rows.length) setHistory((h) => ({ ...h, [k]: rows }));
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    return () => {
      active = false;
    };
  }, [list, revision]);

  useEffect(() => {
    let active = true;
    async function poll() {
      if (document.hidden) return;
      const codes = [...new Set([stock.code, ...list.map((s) => s.code)])];
      const next: Record<string, Live> = {};
      for (let i = 0; i < codes.length; i += 100) {
        const { data } = await db()
          .from('intraday_quotes')
          .select('market,symbol,price,fetched_at,closes_at,session_date')
          .in('symbol', codes.slice(i, i + 100));
        for (const row of data ?? []) {
          if (Date.parse(row.closes_at) > Date.now() && Date.now() - Date.parse(row.fetched_at) < 900000)
            next[row.market + ':' + row.symbol] = row;
        }
      }
      if (active) setQuotes(next);
    }
    void poll();
    const timer = setInterval(poll, 60000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [stock, list]);

  function price(s: Stock) {
    const k = key(s),
      rows = history[k] ?? [],
      last = rows.at(-1),
      live = quotes[k];
    const value = live ? Number(live.price) : last?.close;
    const base = live && last && live.session_date > last.time ? last.close : rows.at(-2)?.close;
    const pct = value && base ? (value / base - 1) * 100 : null;
    return {
      live,
      value,
      change: pct == null ? '—' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%',
      color: !pct ? '#65717c' : pct > 0 ? '#008771' : '#db4050',
    };
  }
  const current = price(stock);
  const member = list.some((f) => key(f) === id);
  async function add() {
    if (!user || busy || member) return;
    setBusy(true);
    const target = group || DEFAULT_GROUP;
    const { error } = await db()
      .from('user_favorite_stocks')
      .insert({ user_id: user, company_name: stock.name, company_code: stock.code, group_name: target });
    if (error) notify('관심종목 저장에 실패했습니다.');
    else {
      setFavorites((f) => [{ ...stock, group: target }, ...f]);
      notify('');
    }
    setBusy(false);
  }
  return (
    <main className={styles.board}>
      <section className={styles.left}>
        <div className={styles.tools}>
          <div className={styles.search}>
            <input
              aria-label="한국·미국 종목 검색"
              placeholder="종목명 또는 티커 검색"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setMatches([]);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') search('');
                if (e.key === 'Enter' && matches[0]) {
                  select(matches[0]);
                  search('');
                }
              }}
            />
            {query.trim() && (
              <div className={styles.results}>
                {matches.map((s) => (
                  <button
                    key={key(s)}
                    onClick={() => {
                      select(s);
                      search('');
                    }}
                  >
                    {s.name}{' '}
                    <small>
                      {s.market} · {s.code}
                    </small>
                  </button>
                ))}
                <button onClick={() => search('')}>닫기</button>
              </div>
            )}
          </div>
          <button disabled={member || busy || !user} onClick={add}>
            {member ? '★ 관심종목' : '☆ 관심 추가'}
          </button>
          <Link href="/scheduler">스케줄러 ↗</Link>
        </div>
        <div className={styles.title}>
          <h1>{stock.name}</h1>
          <small>
            {stock.code} · {us ? '미국' : '한국'}
          </small>
          <strong>{current.value ? fmt(current.value, us) + (us ? ' USD' : '원') : '—'}</strong>
          <b style={{ color: current.color }}>{current.change}</b>
          <small>
            {current.live
              ? '장중 · ' +
                new Date(current.live.fetched_at).toLocaleTimeString('ko-KR', {
                  timeZone: 'Asia/Seoul',
                  hour: '2-digit',
                  minute: '2-digit',
                }) +
                ' KST 수집'
              : bars?.at(-1)?.time
                ? bars.at(-1)?.time + ' 종가'
                : ''}
          </small>
        </div>
        {bars?.length ? (
          <HomeCandles
            key={id}
            bars={bars}
            us={us}
            live={current.live?.price}
            count={periods[period as keyof typeof periods]}
          />
        ) : (
          <div className="m-auto text-sm text-slate-500">
            {failed === id ? (
              <button onClick={() => refresh((n) => n + 1)}>일봉을 불러올 수 없습니다 · 다시 시도</button>
            ) : (
              '차트 불러오는 중…'
            )}
          </div>
        )}
        <div className={styles.periods}>
          {Object.keys(periods).map((p) => (
            <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p}
            </button>
          ))}
          <small>일봉 · 거래량</small>
        </div>
      </section>
      <aside className={styles.watch}>
        <header className={styles.panelHeader}>
          {canRank ? (
            <nav className={styles.panelMenu} aria-label="대시보드 목록">
              <button type="button" aria-pressed={sidePanel === 'watch'} onClick={() => setSidePanel('watch')}>관심종목</button>
              <button type="button" aria-pressed={sidePanel === 'rank'} onClick={() => setSidePanel('rank')}>종목 순위</button>
            </nav>
          ) : (
            <h2>관심종목</h2>
          )}
          {(!canRank || sidePanel === 'watch') && (
            <div className={styles.watchActions}>
              <select aria-label="관심 그룹" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">전체 ({new Set(favorites.map(key)).size})</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              <Link href="/favorites" aria-label="관심종목 관리">관리</Link>
            </div>
          )}
        </header>
        {canRank && sidePanel === 'rank' ? (
          <DashboardRankings selectedCode={stock.code} selectedMarket={stock.market} onSelect={select} />
        ) : (
          <>
            {message && <p role="alert">{message}</p>}
            <div className={styles.row}>
              <span>종목</span>
              <span>현재가 / 종가</span>
              <span>등락률</span>
            </div>
            {user && (
              <WatchOrder
                key={JSON.stringify([user, group])}
                items={list}
                user={user}
                group={group}
                selected={stock.code}
                render={(s) => {
                  const q = price(s);
                  return (
                    <button
                      className={styles.row}
                      key={key(s)}
                      aria-pressed={key(s) === id}
                      onClick={() => select(s)}
                    >
                      <span>
                        <b>{s.market === 'US' ? s.code : s.name}</b>
                        <small>{s.market === 'US' ? s.name : s.code}</small>
                      </span>
                      <span>
                        {q.live && <i title="장중 시세">● </i>}
                        {q.value ? fmt(q.value, s.market === 'US') : '—'}
                      </span>
                      <span style={{ color: q.color }}>{q.change}</span>
                    </button>
                  );
                }}
              />
            )}
            <footer>
              <i>●</i> 장중 10분 시세 · 그 외 최근 종가
            </footer>
          </>
        )}
      </aside>
    </main>
  );
}
