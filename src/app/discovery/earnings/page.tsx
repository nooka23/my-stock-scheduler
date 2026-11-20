'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { createClientComponentClient } from '@/lib/supabase-browser';

type Financial = { company_code: string; corp_name: string | null; year: number; quarter: number; revenue: number | null; operating_income: number | null; fs_div: string; data_source: string };
type Backlog = { company_code: string; period_end: string; amount: number; coverage: string; scope: string; source_url: string; currency: string };
type FreeCashFlow = { company_code: string; year: number; quarter: number; fs_div: string; free_cash_flow: number };
type Company = { code: string; sector: string | null };
type Price = { code: string; market_cap: number | null };
type Row = { code: string; name: string; sector: string | null; revenue: number | null; profit: number | null; fcf: number | null; backlog: number | null; cap: number | null; rq: number | null; ry: number | null; pq: number | null; py: number | null; bq: number | null; by: number | null; evidence?: Backlog };
type Metric = 'revenue' | 'profit' | 'backlog' | 'cap' | 'fcf' | 'rq' | 'ry' | 'pq' | 'py' | 'bq' | 'by';
const columns: Metric[] = ['revenue', 'rq', 'ry', 'profit', 'pq', 'py', 'backlog', 'bq', 'by', 'fcf', 'cap'];
const amountMetrics: Metric[] = ['revenue', 'profit', 'backlog', 'fcf', 'cap'];
type Bounds = Partial<Record<Metric, { min: string; max: string }>>;
const labels: Record<Metric, string> = { revenue: '매출', profit: '영업이익', fcf: '잉여현금흐름', backlog: '수주잔고', cap: '시가총액', rq: '매출 QoQ', ry: '매출 YoY', pq: '영업이익 QoQ', py: '영업이익 YoY', bq: '수주잔고 QoQ', by: '수주잔고 YoY' };
const amount = (v: number | null) => v == null ? '—' : (v / 100000000).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
const growth = (a: number | null, b: number | null) => a == null || b == null || b <= 0 ? null : (a - b) / b * 100;
const percent = (v: number | null) => v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const periodKey = (year: number, quarter: number) => year * 4 + quarter - 1;
const endDate = (year: number, quarter: number) => `${year}-${['03-31', '06-30', '09-30', '12-31'][quarter - 1]}`;

function financialMap(financials: Financial[]) {
  const result = new Map<string, Financial>();
  for (const f of financials) {
    const key = `${f.company_code}:${periodKey(f.year, f.quarter)}`;
    const old = result.get(key);
    if (!old || (f.fs_div === 'CFS' && old.fs_div !== 'CFS') || (f.fs_div === old.fs_div && f.data_source < old.data_source)) result.set(key, f);
  }
  return result;
}

function quarterValue(fm: Map<string, Financial>, code: string, period: number, field: 'revenue' | 'operating_income') {
  const at = (p: number) => fm.get(`${code}:${p}`);
  const f = at(period);
  if (!f || f[field] == null) return null;
  if (f.quarter !== 4) return Number(f[field]) * 100;
  const earlier = [1, 2, 3].map(q => at(periodKey(f.year, q)));
  if (earlier.some(x => !x || x[field] == null || x.fs_div !== f.fs_div)) return null;
  return (Number(f[field]) - earlier.reduce((sum, x) => sum + Number(x![field]), 0)) * 100;
}

function EarningsCharts({ stock, period, financials, backlogs, onClose }: { stock: { code: string; name: string }; period: number; financials: Financial[]; backlogs: Backlog[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const data = useMemo(() => {
    const fm = financialMap(financials.filter(f => f.company_code === stock.code));
    const backlogMap = new Map(backlogs.filter(b => b.company_code === stock.code && b.currency === 'KRW').map(b => [b.period_end, b]));
    return Array.from({ length: 12 }, (_, index) => {
      const current = period - 11 + index;
      const year = Math.floor(current / 4), quarter = current % 4 + 1;
      const revenue = quarterValue(fm, stock.code, current, 'revenue');
      const profit = quarterValue(fm, stock.code, current, 'operating_income');
      const backlog = backlogMap.get(endDate(year, quarter));
      return { label: `${String(year).slice(-2)}Q${quarter}`, revenue: revenue == null ? null : revenue / 100000000, margin: revenue != null && revenue > 0 && profit != null ? profit / revenue * 100 : null, backlog: backlog ? Number(backlog.amount) / 100000000 : null };
    });
  }, [stock.code, period, financials, backlogs]);
  const hasRevenue = data.some(d => d.revenue != null);
  const hasBacklog = data.some(d => d.backlog != null);
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-labelledby="earnings-chart-title" onClick={e => e.stopPropagation()} className="max-h-full w-full max-w-5xl overflow-y-auto rounded-xl bg-white p-4 shadow-2xl sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-4"><div><p className="text-xs font-semibold tracking-wider text-blue-700">QUARTERLY PERFORMANCE</p><h2 id="earnings-chart-title" className="mt-1 text-xl font-bold text-slate-900">{stock.name} <span className="text-sm font-normal text-slate-400">{stock.code}</span></h2><p className="mt-1 text-xs text-slate-500">선택 분기까지 3년 · 분기별 · 금액 억원</p></div><button type="button" onClick={onClose} aria-label="그래프 닫기" className="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">닫기</button></div>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="min-w-0 rounded-lg border border-slate-200 p-3"><h3 className="font-bold text-slate-800">매출과 영업이익률</h3><p className="mt-1 text-xs text-slate-500"><span className="text-blue-600">■ 매출 (억원)</span>　<span className="text-orange-600">━ 영업이익률 (%)</span></p>{hasRevenue ? <div className="mt-3 h-64"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={data} margin={{ top: 8, right: 3, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" /><YAxis yAxisId="amount" tick={{ fontSize: 10 }} width={55} /><YAxis yAxisId="margin" orientation="right" tick={{ fontSize: 10 }} width={42} unit="%" /><Tooltip formatter={(value, name) => [value == null ? '—' : `${Number(value).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${name === '영업이익률' ? '%' : '억원'}`, name]} /><Bar yAxisId="amount" dataKey="revenue" name="매출" fill="#2563eb" /><Line yAxisId="margin" type="linear" dataKey="margin" name="영업이익률" stroke="#ea580c" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} /></ComposedChart></ResponsiveContainer></div> : <p className="py-24 text-center text-sm text-slate-400">해당 기간의 매출 데이터가 없습니다.</p>}</section>
        <section className="min-w-0 rounded-lg border border-slate-200 p-3"><h3 className="font-bold text-slate-800">수주잔고</h3><p className="mt-1 text-xs text-slate-500"><span className="text-teal-700">■ 분기 말 수주잔고 (억원)</span></p>{hasBacklog ? <div className="mt-3 h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 8, right: 3, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" /><YAxis tick={{ fontSize: 10 }} width={55} /><Tooltip formatter={value => [value == null ? '—' : `${Number(value).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억원`, '수주잔고']} /><Bar dataKey="backlog" name="수주잔고" fill="#0f766e" /></BarChart></ResponsiveContainer></div> : <p className="py-24 text-center text-sm text-slate-400">해당 기간의 원화 수주잔고 데이터가 없습니다.</p>}</section>
      </div><p className="mt-4 text-xs leading-5 text-slate-500">데이터가 없는 분기는 빈칸으로 표시합니다. 영업이익률은 영업이익 ÷ 매출로 계산하며, 수주잔고는 공시 범위가 분기마다 다를 수 있습니다.</p>
    </section>
  </div>;
}

export default function EarningsPage() {
  const supabase = useMemo(() => createClientComponentClient(), []);
  const [financials, setFinancials] = useState<Financial[]>([]);
  const [backlogs, setBacklogs] = useState<Backlog[]>([]);
  const [prices, setPrices] = useState<Price[]>([]);
  const [cashFlows, setCashFlows] = useState<FreeCashFlow[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [date, setDate] = useState('');
  const [period, setPeriod] = useState('');
  const [search, setSearch] = useState('');
  const [bounds, setBounds] = useState<Bounds>({});
  const updateBound = (key: Metric, side: 'min' | 'max', value: string) => {
    setBounds(previous => ({ ...previous, [key]: { min: previous[key]?.min ?? '', max: previous[key]?.max ?? '', [side]: value } }));
    setPage(1);
  };
  const [selectedStock, setSelectedStock] = useState<{ code: string; name: string } | null>(null);
  const [sort, setSort] = useState<Metric>('cap');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => { let active = true; (async () => {
    try {
      // Explicit pagination avoids PostgREST's per-request row limit.
      async function all<T>(table: string, columns: string, order: string): Promise<T[]> {
        const rows: T[] = [];
        for (let offset = 0; ; offset += 1000) {
          let query = supabase.from(table).select(columns).order(order);
          if (table === 'company_financials_v2') query = query.order('year').order('quarter').order('data_source');
          if (table === 'company_quarterly_free_cash_flow') query = query.order('year').order('quarter').order('fs_div');
          if (table === 'company_order_backlog') query = query.order('period_end').order('currency').order('corp_code');
          const { data, error } = await query.range(offset, offset + 999);
          if (error) throw error;
          rows.push(...(data as T[]));
          if (data.length < 1000) return rows;
        }
      }
      const { data: latest, error: dateError } = await supabase.from('daily_prices_v2').select('date').order('date', { ascending: false }).limit(1).maybeSingle();
      if (dateError) throw dateError;
      async function priceRows(): Promise<Price[]> {
        if (!latest?.date) return [];
        const rows: Price[] = [];
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await supabase.from('daily_prices_v2').select('code,market_cap').eq('date', latest.date).order('code').range(offset, offset + 999);
          if (error) throw error;
          rows.push(...data as Price[]);
          if (data.length < 1000) return rows;
        }
      }
      const [f, b, p, c, cash] = await Promise.all([all<Financial>('company_financials_v2', 'company_code,corp_name,year,quarter,revenue,operating_income,fs_div,data_source', 'company_code'), all<Backlog>('company_order_backlog', 'company_code,period_end,amount,coverage,scope,source_url,currency', 'company_code'), priceRows(), all<Company>('companies', 'code,sector', 'code'), all<FreeCashFlow>('company_quarterly_free_cash_flow', 'company_code,year,quarter,fs_div,free_cash_flow', 'company_code')]);
      if (!active) return;
      setFinancials(f); setBacklogs(b); setPrices(p); setCompanies(c); setCashFlows(cash); setDate(latest?.date ?? '');
      const last = f.reduce((v, row) => Math.max(v, periodKey(row.year, row.quarter)), 0);
      if (last) setPeriod(String(last));
    } catch (e) { if (active) setError(e instanceof Error ? e.message : '데이터를 불러오지 못했습니다.'); }
    finally { if (active) setLoading(false); }
  })(); return () => { active = false; }; }, [supabase]);

  const periods = useMemo(() => [...new Set(financials.map(f => periodKey(f.year, f.quarter)))].sort((a, b) => b - a), [financials]);
  const rows = useMemo(() => {
    const selected = Number(period);
    const fm = financialMap(financials);
    const bm = new Map<string, Backlog>();
    for (const b of backlogs.filter(item => item.currency === 'KRW')) bm.set(`${b.company_code}:${b.period_end}`, b);
    const fcfMap = new Map(cashFlows.map(item => [`${item.company_code}:${periodKey(item.year, item.quarter)}:${item.fs_div}`, Number(item.free_cash_flow)]));
    const sectors = new Map(companies.map(company => [company.code, company.sector]));
    const pm = new Map(prices.map(p => [p.code, p.market_cap == null ? null : Number(p.market_cap)]));
    const at = (code: string, p: number) => fm.get(`${code}:${p}`);
    const value = (code: string, p: number, field: 'revenue' | 'operating_income') => quarterValue(fm, code, p, field);
    const backlog = (code: string, p: number) => {
      const y = Math.floor(p / 4), q = p % 4 + 1;
      return bm.get(`${code}:${endDate(y, q)}`);
    };
    return [...fm.values()].filter(f => periodKey(f.year, f.quarter) === selected).map(f => {
      const r = value(f.company_code, selected, 'revenue'), p = value(f.company_code, selected, 'operating_income');
      const b = backlog(f.company_code, selected), bPrev = backlog(f.company_code, selected - 1), bYear = backlog(f.company_code, selected - 4);
      const priorValue = (period: number, field: 'revenue' | 'operating_income') => at(f.company_code, period)?.fs_div === f.fs_div ? value(f.company_code, period, field) : null;
      const comparable = (other?: Backlog) => b && other && b.scope === other.scope && b.coverage === other.coverage ? Number(other.amount) : null;
      return { code: f.company_code, name: f.corp_name || f.company_code, sector: sectors.get(f.company_code) ?? null, revenue: r, profit: p, fcf: fcfMap.get(`${f.company_code}:${selected}:${f.fs_div}`) ?? null, backlog: b ? Number(b.amount) : null, cap: pm.get(f.company_code) ?? null, rq: growth(r, priorValue(selected - 1, 'revenue')), ry: growth(r, priorValue(selected - 4, 'revenue')), pq: growth(p, priorValue(selected - 1, 'operating_income')), py: growth(p, priorValue(selected - 4, 'operating_income')), bq: growth(b ? Number(b.amount) : null, comparable(bPrev)), by: growth(b ? Number(b.amount) : null, comparable(bYear)), evidence: b } satisfies Row;
    }).filter(row => {
      if (!`${row.name} ${row.code}`.toLowerCase().includes(search.toLowerCase())) return false;
      return columns.every(key => {
        const range = bounds[key];
        if (!range || (!range.min && !range.max)) return true;
        const value = row[key];
        if (value == null) return false;
        const scaled = amountMetrics.includes(key) ? value / 100000000 : value;
        return (!range.min || scaled >= Number(range.min)) && (!range.max || scaled <= Number(range.max));
      });
    }).sort((a, b) => a[sort] == null ? (b[sort] == null ? a.code.localeCompare(b.code) : 1) : b[sort] == null ? -1 : b[sort]! - a[sort]!);
  }, [financials, backlogs, prices, companies, cashFlows, period, search, bounds, sort]);
  const periodLabel = (n: number) => `${Math.floor(n / 4)}년 ${n % 4 + 1}분기`;
  const field = (row: Row, key: Metric) => amountMetrics.includes(key) ? amount(row[key]) : percent(row[key]);
  return <main className="mx-auto min-h-0 w-full max-w-[1600px] flex-1 overflow-y-auto p-4 text-slate-800 md:p-8">
    <div className="mb-6 border-b border-slate-200 pb-5"><p className="text-xs font-bold tracking-[.16em] text-blue-700">STOCK DISCOVERY / EARNINGS</p><h1 className="mt-2 text-2xl font-bold">실적발표</h1><p className="mt-2 text-sm text-slate-500">분기 실적과 성장률로 종목을 살펴보세요. 금액 단위는 억원입니다.</p></div>
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <label className="text-xs font-semibold text-slate-500">분기<select value={period} onChange={e => { setPeriod(e.target.value); setPage(1); }} className="mt-1 block rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800">{periods.map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-500">종목 검색<input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="종목명 또는 코드" className="mt-1 block w-40 rounded border border-slate-300 px-3 py-2 text-sm text-slate-800" /></label>
      <button onClick={() => { setSearch(''); setBounds({}); setPage(1); }} className="rounded border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">조건 초기화</button>
    </div>
    <section aria-label="지표별 필터" className="mb-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-sm font-bold">지표별 조건</h2><p className="text-xs text-slate-500">입력한 조건을 모두 만족하는 종목을 조회합니다. 금액은 억원, 성장률은 % 기준입니다.</p></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">{columns.map(key => <fieldset key={key} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-3"><legend className="px-1 text-xs font-semibold text-slate-700">{labels[key]} <span className="font-normal text-slate-400">({amountMetrics.includes(key) ? '억원' : '%'})</span></legend><div className="flex items-center gap-1"><input aria-label={`${labels[key]} 최소`} type="number" value={bounds[key]?.min ?? ''} onChange={e => updateBound(key, 'min', e.target.value)} placeholder="최소" className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm" /><span className="text-slate-400">~</span><input aria-label={`${labels[key]} 최대`} type="number" value={bounds[key]?.max ?? ''} onChange={e => updateBound(key, 'max', e.target.value)} placeholder="최대" className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm" /></div></fieldset>)}</div>
    </section>
    <div className="mb-3 flex flex-wrap justify-between gap-2 text-sm text-slate-500"><span>조회 결과 <strong className="text-slate-900">{rows.length.toLocaleString()}</strong>개</span><span>시가총액 기준일 {date || '—'} · 열 제목을 누르면 내림차순 정렬</span></div>
    {loading ? <p className="py-16 text-center text-slate-500">실적 데이터를 불러오는 중입니다…</p> : error ? <p role="alert" className="rounded bg-red-50 p-4 text-red-700">데이터를 불러오지 못했습니다: {error}</p> : <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full min-w-[1200px] text-right text-sm tabular-nums"><thead className="bg-slate-100 text-xs text-slate-600"><tr><th className="sticky left-0 bg-slate-100 px-4 py-3 text-left">종목</th><th className="px-3 py-3 text-left">섹터</th>{columns.slice(0,9).map(k => <th key={k} className="whitespace-nowrap px-3 py-3"><button onClick={() => { setSort(k); setPage(1); }}>{labels[k]} {sort === k ? '↓' : ''}</button></th>)}<th className="whitespace-nowrap px-3 py-3"><button onClick={() => { setSort('fcf'); setPage(1); }}>잉여현금흐름 {sort === 'fcf' ? '↓' : ''}</button></th><th className="px-3 py-3"><button onClick={() => { setSort('cap'); setPage(1); }}>시가총액 {sort === 'cap' ? '↓' : ''}</button></th></tr></thead><tbody>{rows.slice((page - 1) * 50, page * 50).map(row => <tr key={row.code} className="border-t border-slate-100 hover:bg-blue-50/40"><td className="sticky left-0 whitespace-nowrap bg-white px-4 py-3 text-left"><button type="button" onClick={() => setSelectedStock({ code: row.code, name: row.name })} className="font-semibold text-blue-700 underline decoration-blue-200 underline-offset-2 hover:text-blue-900" aria-label={`${row.name} 3년 실적 그래프 보기`}>{row.name}</button><span className="ml-2 text-xs text-slate-400">{row.code}</span></td><td className="whitespace-nowrap px-3 py-3 text-left text-slate-600">{row.sector || '—'}</td>{columns.slice(0,9).map(k => <td key={k} className="whitespace-nowrap px-3 py-3">{k === 'backlog' && row.evidence ? <a href={row.evidence.source_url} target="_blank" rel="noreferrer" title={`공시 원문 · ${row.evidence.coverage === 'limited_disclosure' ? '일부 범위' : '공시 합계'} · ${row.evidence.scope}`} className="text-blue-700 underline decoration-blue-200">{field(row, k)}{row.evidence.coverage === 'limited_disclosure' ? '*' : ''}</a> : field(row, k)}</td>)}<td className="px-3 py-3">{field(row, 'fcf')}</td><td className="px-3 py-3">{field(row, 'cap')}</td></tr>)}</tbody></table>{!rows.length && <p className="p-10 text-center text-slate-500">조건에 맞는 실적이 없습니다.</p>}</div>}
    <div className="mt-4 flex items-center justify-center gap-4 text-sm"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-3 py-1 disabled:opacity-30">이전</button><span>{page} / {Math.max(1, Math.ceil(rows.length / 50))}</span><button disabled={page * 50 >= rows.length} onClick={() => setPage(page + 1)} className="rounded border px-3 py-1 disabled:opacity-30">다음</button></div>
    {selectedStock && <EarningsCharts stock={selectedStock} period={Number(period)} financials={financials} backlogs={backlogs} onClose={() => setSelectedStock(null)} />}
    <div className="mt-6 space-y-1 text-xs leading-5 text-slate-500"><p>매출과 영업이익은 DART 재무제표 기준이며 4분기는 연간 값에서 1~3분기를 차감합니다. 시가총액은 선택 분기가 아닌 최신 거래일 기준입니다.</p><p>성장률은 비교 기준값이 0 이하이거나 데이터가 없으면 표시하지 않습니다. 수주잔고는 원화 공시만 사용하며 *는 일부 사업·계약 범위의 공시입니다. 범위가 다른 기간은 성장률을 계산하지 않습니다.</p><p>잉여현금흐름은 영업현금흐름에서 유형자산 취득액을 뺀 값입니다. 무형자산 취득은 제외하며 누적 공시를 분기별로 차감합니다. —는 데이터 없음 또는 계산 불가를 뜻합니다.</p></div>
  </main>;
}
