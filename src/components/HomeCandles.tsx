'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  createChart,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
} from 'lightweight-charts';

export type Bar = { time: string; open: number; high: number; low: number; close: number; volume: number };
const up = '#ef4444',
  down = '#3b82f6';

export default function HomeCandles({
  bars,
  us,
  count,
  live,
}: {
  bars: Bar[];
  us: boolean;
  count: number;
  live?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const line = useRef<IPriceLine | null>(null);
  const [hover, setHover] = useState<Bar>();
  useEffect(() => {
    if (!host.current) return;
    const api = createChart(host.current, {
      autoSize: true,
      layout: { textColor: '#52616a', fontSize: 11 },
      localization: { locale: 'ko-KR' },
      grid: {
        vertLines: { color: '#e1e7e9', style: LineStyle.Dotted },
        horzLines: { color: '#e1e7e9', style: LineStyle.Dotted },
      },
      rightPriceScale: { borderColor: '#e6ebec', scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: { borderColor: '#e6ebec', rightOffset: 4, minBarSpacing: 0.2 },
    });
    const series = api.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      wickUpColor: up,
      wickDownColor: down,
      borderVisible: false,
      priceFormat: { type: 'price', precision: us ? 2 : 0, minMove: us ? 0.01 : 1 },
    });
    const volume = api.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
      priceLineVisible: false,
      lastValueVisible: false,
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.81, bottom: 0 } });
    series.setData(bars);
    volume.setData(
      bars.map((b) => ({ time: b.time, value: b.volume, color: b.close >= b.open ? '#fca5a5' : '#93c5fd' })),
    );
    api.subscribeCrosshairMove((e) => setHover(e.logical == null ? undefined : bars[Number(e.logical)]));
    chart.current = api;
    candles.current = series;
    return () => {
      api.remove();
      chart.current = null;
      candles.current = null;
      line.current = null;
    };
  }, [bars, us]);
  useEffect(() => {
    chart.current
      ?.timeScale()
      .setVisibleLogicalRange({ from: Math.max(0, bars.length - count) - 0.5, to: bars.length + 3 });
  }, [count, bars]);
  useEffect(() => {
    const series = candles.current;
    if (!series) return;
    if (line.current) series.removePriceLine(line.current);
    line.current = live
      ? series.createPriceLine({ price: live, color: '#176958', title: '장중', lineStyle: LineStyle.Dashed })
      : null;
    series.applyOptions({ priceLineVisible: !live, lastValueVisible: !live });
  }, [live, bars, us]);
  const bar = hover ?? bars[bars.length - 1];
  return (
    <>
      <div className="flex shrink-0 gap-x-3 gap-y-1 flex-wrap px-4 py-2 text-[11px] text-slate-500 tabular-nums">
        <span>{bar.time} 일봉</span>
        {(['open', 'high', 'low', 'close', 'volume'] as const).map((field, i) => (
          <span key={field}>
            {['시', '고', '저', '종', '거래량'][i]}{' '}
            <b className="text-slate-800">{bar[field].toLocaleString('ko-KR')}</b>
          </span>
        ))}
      </div>
      <div ref={host} className="relative min-h-0 flex-1" />
    </>
  );
}
