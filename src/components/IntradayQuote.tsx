'use client';

import { useEffect, useState } from 'react';
import { createClientComponentClient } from '@/lib/supabase-browser';

type Quote = { market: string; symbol: string; price: number; fetched_at: string; closes_at: string };

export default function IntradayQuote({ market, symbol }: { market: string; symbol: string }) {
  const [quote, setQuote] = useState<Quote | null>(null);
  useEffect(() => {
    const client = createClientComponentClient();
    let active = true;
    let pending = false;
    async function load() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const { data } = await client.from('intraday_quotes')
          .select('market,symbol,price,fetched_at,closes_at')
          .eq('market', market).eq('symbol', symbol).maybeSingle();
        if (active) setQuote(data);
      } catch {
        if (active) setQuote(null);
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [market, symbol]);

  if (!quote || quote.market !== market || quote.symbol !== symbol) return null;
  const now = Date.now();
  const fetched = Date.parse(quote.fetched_at);
  if (now >= Date.parse(quote.closes_at) || now - fetched > 15 * 60000) return null;
  const time = new Date(fetched).toLocaleTimeString('ko-KR', {
    timeZone: 'Asia/Seoul', hour12: false, hour: '2-digit', minute: '2-digit',
  });
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold tabular-nums text-emerald-900">
      장중 {market === 'US' ? '$' : ''}{Number(quote.price).toLocaleString('ko-KR', { maximumFractionDigits: 6 })}{market === 'KR' ? '원' : ''}
      <span className="font-normal text-emerald-800">{time} 수집 · 한국시간</span>
    </span>
  );
}
