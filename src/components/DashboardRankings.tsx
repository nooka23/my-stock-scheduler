'use client';

import { useEffect, useState } from 'react';
import { createClientComponentClient } from '@/lib/supabase-browser';
import styles from '@/app/dashboard.module.css';

type Market = 'KR' | 'US';
type Metric = 'trading_value' | 'change_pct' | 'market_cap';
type Row = { code: string; name: string; price: string } & Record<Metric, string | null>;
type Snapshot = {
  session_date: string;
  started_at: string;
  fetched_at: string;
  closes_at: string;
  rankings: Record<Metric, Row[]>;
};
const labels: Record<Metric, string> = {
  trading_value: '거래대금 상위',
  change_pct: '상승률 상위',
  market_cap: '시가총액 상위',
};
const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const concise = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
function valueOf(row: Row, metric: Metric, market: Market) {
  const raw = row[metric];
  if (raw == null || !Number.isFinite(Number(raw))) return '—';
  const n = Number(raw);
  if (metric === 'change_pct') return '+' + n.toFixed(2) + '%';
  if (market === 'KR') {
    if (n >= 1e12) return concise(n / 1e12) + '조원';
    if (n >= 1e8) return concise(n / 1e8) + '억원';
    return concise(n) + '원';
  }
  if (n >= 1e9) return '$' + concise(n / 1e9) + 'B';
  if (n >= 1e6) return '$' + concise(n / 1e6) + 'M';
  return '$' + concise(n);
}

export default function DashboardRankings({ selectedCode, selectedMarket, onSelect }: {
  selectedCode: string;
  selectedMarket: Market;
  onSelect: (stock: { code: string; name: string; market: Market }) => void;
}) {
  const [market, setMarket] = useState<Market>(selectedMarket);
  const [metric, setMetric] = useState<Metric>('trading_value');
  const [result, setResult] = useState<{ market: Market; snapshot: Snapshot | null; failed: boolean }>();
  const [checkedAt, setCheckedAt] = useState(0);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    const db = createClientComponentClient();
    async function load() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const { data, error } = await db
          .from('intraday_rankings')
          .select('session_date,started_at,fetched_at,closes_at,rankings')
          .eq('market', market)
          .maybeSingle<Snapshot>();
        if (!active) return;
        setCheckedAt(Date.now());
        setResult({ market, snapshot: data, failed: Boolean(error) });
      } catch {
        if (active) setResult({ market, snapshot: null, failed: true });
      } finally {
        pending = false;
      }
    }
    void load();
    const interval = setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', load);
    };
  }, [market, retry]);

  const current = result?.market === market ? result : undefined;
  const snapshot = current?.snapshot;
  const rows = snapshot?.rankings[metric] ?? [];
  const live = snapshot && checkedAt < Date.parse(snapshot.closes_at)
    && checkedAt - Date.parse(snapshot.started_at) < 15 * 60000;

  return (
    <>
      <div className={styles.rankControls}>
        <div role="group" aria-label="시장 선택">
          <button type="button" aria-pressed={market === 'KR'} onClick={() => setMarket('KR')}>한국</button>
          <button type="button" aria-pressed={market === 'US'} onClick={() => setMarket('US')}>미국</button>
        </div>
        <div role="group" aria-label="종목 순위 기준">
          {(Object.keys(labels) as Metric[]).map((m) => (
            <button type="button" key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{labels[m]}</button>
          ))}
        </div>
      </div>
      <div className={styles.rankStatus} role="status">
        {snapshot
          ? (live ? '장중' : '마지막 장중 스냅샷') + ' · ' + snapshot.session_date + ' 거래일 · ' +
              time.format(new Date(snapshot.fetched_at)) + ' KST 수집'
          : current?.failed
            ? <button onClick={() => setRetry((n) => n + 1)}>순위를 불러오지 못했습니다 · 다시 시도</button>
            : current ? '아직 수집된 순위가 없습니다. 다음 정규장 수집 후 표시됩니다.' : '순위 불러오는 중…'}
      </div>
      {snapshot && (
        <>
          <div className={styles.row}>
            <span>순위 · 종목</span><span>수집 시세</span>
            <span>{metric === 'market_cap' ? '추정 시총' : metric === 'change_pct' ? '전일 대비' : '누적 거래대금'}</span>
          </div>
          {rows.map((r, i) => (
            <button type="button" key={r.code} className={styles.row}
              aria-pressed={selectedMarket === market && selectedCode === r.code}
              onClick={() => onSelect({ code: r.code, name: r.name, market })}>
              <span><b>{i + 1}. {market === 'KR' ? r.name : r.code}</b><small>{market === 'KR' ? r.code : r.name}</small></span>
              <span>{concise(Number(r.price))}</span>
              <span>{valueOf(r, metric, market)}</span>
            </button>
          ))}
          {!rows.length && <p className={styles.rankStatus}>해당 순위에 표시할 종목이 없습니다.</p>}
          <footer>보통주 상위 20 · 정규장 10분 주기 수집</footer>
        </>
      )}
    </>
  );
}
