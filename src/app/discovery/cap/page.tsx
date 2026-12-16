'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClientComponentClient } from '@/lib/supabase-browser';
import StockChartDiscovery from '@/components/StockChartDiscovery';

type CapStock = {
  code: string;
  rsRating: number | null;
  marcap: number;
  volume: number | null;
  companies: {
    name: string;
  } | null;
};

type ChartData = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  rs?: number;
};

type FavItem = {
  code: string;
  group: string;
};

type SortField = 'rsRating' | 'marcap' | 'volume';
type SortDirection = 'desc' | 'asc';
type Market = 'KR' | 'US';

type CompanyRow = {
  code: string;
  name: string | null;
};

type RsRow = {
  code: string;
  score_weighted: number | null;
};

type VolumeRow = {
  code: string;
  volume: number | null;
};

type MarketCapRow = {
  code: string;
  market_cap: number | string | null;
};

type IndustryThemeRelation = {
  industries?: { name?: string | null } | null;
  themes?: { name?: string | null } | null;
};

const ITEMS_PER_PAGE = 20;
const EXCLUDED_CODES = new Set(['KOSPI', 'KOSDAQ', 'KS11', 'KQ11']);

const normalizeMarketCapToWon = (value: number | string | null | undefined) => {
  if (value === null || value === undefined || value === '') return 0;

  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;

  // Some rows appear to store market cap in eok units instead of won.
  if (parsed < 100000000) {
    return parsed * 100000000;
  }

  return parsed;
};

export default function CapDiscoveryPage() {
  const supabase = createClientComponentClient();

  const [market, setMarket] = useState<Market>('KR');
  const [stocks, setStocks] = useState<CapStock[]>([]);
  const [displayedStocks, setDisplayedStocks] = useState<CapStock[]>([]);
  const [selectedStock, setSelectedStock] = useState<{ code: string; name: string } | null>(null);
  const [chartData, setChartData] = useState<ChartData[]>([]);
  const [isChartLoading, setIsChartLoading] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [sortField, setSortField] = useState<SortField>('marcap');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [referenceDate, setReferenceDate] = useState('');

  const [favorites, setFavorites] = useState<FavItem[]>([]);
  const [favGroups, setFavGroups] = useState<string[]>(['기본 그룹']);
  const [targetGroup, setTargetGroup] = useState<string>('기본 그룹');

  const [industries, setIndustries] = useState<string[]>([]);
  const [themes, setThemes] = useState<string[]>([]);
  const [showAllThemes, setShowAllThemes] = useState(false);

  const marketCapLoadIdRef = useRef(0);
  const chartLoadIdRef = useRef(0);

  useEffect(() => {
    const getUserAndFavs = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const { data: favData } = await supabase
        .from('user_favorite_stocks')
        .select('company_code, group_name')
        .eq('user_id', session.user.id);

      if (!favData) return;

      const loadedFavs = favData.map((f) => ({
        code: f.company_code,
        group: f.group_name || '기본 그룹',
      }));
      setFavorites(loadedFavs);

      const groups = Array.from(new Set(loadedFavs.map((f) => f.group)));
      if (!groups.includes('기본 그룹')) groups.unshift('기본 그룹');
      setFavGroups(groups.sort());
    };

    getUserAndFavs();
  }, [supabase]);

  const toggleFavorite = async () => {
    if (!selectedStock) return;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      alert('로그인이 필요합니다.');
      return;
    }

    const isFav = favorites.some((f) => f.code === selectedStock.code && f.group === targetGroup);

    if (isFav) {
      const { error: deleteError } = await supabase
        .from('user_favorite_stocks')
        .delete()
        .eq('user_id', user.id)
        .eq('company_code', selectedStock.code)
        .eq('group_name', targetGroup);

      if (!deleteError) {
        setFavorites((prev) =>
          prev.filter((f) => !(f.code === selectedStock.code && f.group === targetGroup))
        );
      }
      return;
    }

    const { error: insertError } = await supabase
      .from('user_favorite_stocks')
      .insert({
        user_id: user.id,
        company_code: selectedStock.code,
        company_name: selectedStock.name,
        group_name: targetGroup,
      });

    if (!insertError) {
      setFavorites((prev) => [...prev, { code: selectedStock.code, group: targetGroup }]);
      if (!favGroups.includes(targetGroup)) {
        setFavGroups((prev) => [...prev, targetGroup].sort());
      }
    }
  };

  const fetchTopMarketCapStocks = useCallback(async () => {
    const requestId = ++marketCapLoadIdRef.current;
    setLoading(true);
    setError(null);

    try {
      if (market === 'US') {
        const response = await fetch('/api/us-equities/market-cap');
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || '미국 시총 데이터를 불러오는데 실패했습니다.');
        }
        if (requestId !== marketCapLoadIdRef.current) return;

        setReferenceDate(payload.referenceDate || '');
        setStocks(
          (payload.rows || []).map((item: {
            code: string;
            name: string;
            rsRating: number | string | null;
            marketCap: number | string | null;
            volume: number | string | null;
          }) => ({
            code: item.code,
            rsRating: item.rsRating === null ? null : Number(item.rsRating),
            marcap: Number(item.marketCap) || 0,
            volume: item.volume === null ? null : Number(item.volume),
            companies: { name: item.name || item.code },
          })),
        );
        return;
      }

      const { data: dateData, error: dateError } = await supabase
        .from('daily_prices_v2')
        .select('date')
        .order('date', { ascending: false })
        .limit(1)
        .single();

      if (dateError) throw dateError;
      if (requestId !== marketCapLoadIdRef.current) return;
      if (!dateData?.date) {
        setStocks([]);
        setReferenceDate('');
        return;
      }

      const latestDate = dateData.date;
      setReferenceDate(latestDate);

      const [{ data: marketCapData, error: marketCapError }, { data: companyData, error: companyError }] =
        await Promise.all([
          supabase
            .from('daily_prices_v2')
            .select('code, market_cap')
            .eq('date', latestDate)
            .not('market_cap', 'is', null)
            .order('market_cap', { ascending: false })
            .limit(150),
          supabase
            .from('companies')
            .select('code, name'),
        ]);

      if (marketCapError) throw marketCapError;
      if (companyError) throw companyError;
      if (requestId !== marketCapLoadIdRef.current) return;

      const companyMap = new Map<string, string | null>();
      ((companyData || []) as CompanyRow[]).forEach((item) => {
        companyMap.set(item.code, item.name);
      });

      const topCandidates = ((marketCapData || []) as MarketCapRow[])
        .filter((item) => item.code && !EXCLUDED_CODES.has(item.code))
        .slice(0, 100);

      if (topCandidates.length === 0) {
        setStocks([]);
        return;
      }

      const codes = topCandidates.map((item) => item.code);

      const [{ data: rsData, error: rsError }, { data: volumeData, error: volumeError }] = await Promise.all([
        supabase
          .from('rs_rankings_v2')
          .select('code, score_weighted')
          .eq('date', latestDate)
          .in('code', codes),
        supabase
          .from('daily_prices_v2')
          .select('code, volume')
          .eq('date', latestDate)
          .in('code', codes),
      ]);

      if (rsError) throw rsError;
      if (volumeError) throw volumeError;

      const rsMap = new Map<string, number | null>();
      (rsData as RsRow[] | null)?.forEach((item) => rsMap.set(item.code, item.score_weighted));

      const volumeMap = new Map<string, number | null>();
      (volumeData as VolumeRow[] | null)?.forEach((item) => volumeMap.set(item.code, item.volume));

      const mergedStocks: CapStock[] = topCandidates.map((item) => ({
        code: item.code,
        rsRating: rsMap.get(item.code) ?? null,
        marcap: normalizeMarketCapToWon(item.market_cap),
        volume: volumeMap.get(item.code) ?? null,
        companies: { name: companyMap.get(item.code) || '알 수 없음' },
      }));

      setStocks(mergedStocks);
    } catch (err: unknown) {
      if (requestId !== marketCapLoadIdRef.current) return;
      const message = err instanceof Error ? err.message : '데이터를 불러오는데 실패했습니다.';
      console.error('Cap discovery load error:', message);
      setError(message);
      setStocks([]);
    } finally {
      if (requestId === marketCapLoadIdRef.current) setLoading(false);
    }
  }, [market, supabase]);

  const fetchChartData = useCallback(async (code: string) => {
    const requestId = ++chartLoadIdRef.current;
    setIsChartLoading(true);
    try {
      if (market === 'US') {
        const response = await fetch(`/api/us-equities/chart?ticker=${encodeURIComponent(code)}`);
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || '미국 종목 차트를 불러오는데 실패했습니다.');
        }
        if (requestId !== chartLoadIdRef.current) return;

        const usChartData: ChartData[] = (payload.rows || []).map((row: {
          trade_date: string;
          open: number | string | null;
          high: number | string | null;
          low: number | string | null;
          close: number | string | null;
          volume: number | string | null;
          rs: number | string | null;
        }) => ({
          time: row.trade_date,
          open: Number(row.open ?? row.close) || 0,
          high: Number(row.high ?? row.close) || 0,
          low: Number(row.low ?? row.close) || 0,
          close: Number(row.close) || 0,
          volume: Number(row.volume) || 0,
          rs: row.rs === null ? undefined : Number(row.rs),
        })).sort((a: ChartData, b: ChartData) => a.time.localeCompare(b.time));
        setChartData(usChartData);
        return;
      }

      const dbPromise = supabase
        .from('daily_prices_v2')
        .select('date, open, high, low, close, volume')
        .eq('code', code)
        .order('date', { ascending: false })
        .limit(1000);
      const rsPromise = supabase
        .from('rs_rankings_v2')
        .select('date, score_weighted')
        .eq('code', code)
        .order('date', { ascending: false })
        .limit(1000);

      const [dbResult, rsResult] = await Promise.all([dbPromise, rsPromise]);
      if (requestId !== chartLoadIdRef.current) return;
      const dataMap = new Map<string, ChartData>();

      dbResult.data?.forEach((row) => {
        const time = row.date;
        if (!time) return;

        let open = Number(row.open);
        let high = Number(row.high);
        let low = Number(row.low);
        const close = Number(row.close);

        if (open === 0 && high === 0 && low === 0) {
          open = close;
          high = close;
          low = close;
        }

        dataMap.set(time, {
          time,
          open,
          high,
          low,
          close,
          volume: Number(row.volume),
        } as ChartData);
      });

      rsResult.data?.forEach((row) => {
        const time = row.date;
        if (!time) return;

        const existing = dataMap.get(time);
        if (!existing) return;

        dataMap.set(time, {
          ...existing,
          rs: row.score_weighted,
        });
      });

      const sortedData = Array.from(dataMap.values()).sort(
        (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()
      );
      setChartData(sortedData);
    } catch (e) {
      if (requestId !== chartLoadIdRef.current) return;
      console.error('Chart fetch error:', e);
      setChartData([]);
    } finally {
      if (requestId === chartLoadIdRef.current) setIsChartLoading(false);
    }
  }, [market, supabase]);

  const fetchIndustriesAndThemes = useCallback(async (code: string) => {
    try {
      const { data: industryData } = await supabase
        .from('company_industries')
        .select('industry_id, industries(name)')
        .eq('company_code', code);

      if (industryData) {
        setIndustries(
          (industryData as IndustryThemeRelation[])
            .map((item) => item.industries?.name)
            .filter((name): name is string => Boolean(name))
        );
      } else {
        setIndustries([]);
      }

      const { data: themeData } = await supabase
        .from('company_themes')
        .select('theme_id, themes(name)')
        .eq('company_code', code);

      if (themeData) {
        setThemes(
          (themeData as IndustryThemeRelation[])
            .map((item) => item.themes?.name)
            .filter((name): name is string => Boolean(name))
        );
      } else {
        setThemes([]);
      }
    } catch (e) {
      console.error('Error fetching industries and themes:', e);
      setIndustries([]);
      setThemes([]);
    }
  }, [supabase]);

  const handleStockClick = useCallback((stock: CapStock) => {
    setSelectedStock({
      code: stock.code,
      name: stock.companies?.name || '알 수 없음',
    });
    fetchChartData(stock.code);
    if (market === 'KR') {
      fetchIndustriesAndThemes(stock.code);
    } else {
      setIndustries([]);
      setThemes([]);
    }
    setShowAllThemes(false);
  }, [fetchChartData, fetchIndustriesAndThemes, market]);

  useEffect(() => {
    fetchTopMarketCapStocks();
  }, [fetchTopMarketCapStocks]);

  useEffect(() => {
    setCurrentPage(1);
  }, [stocks.length, sortField, sortDirection, market]);

  const sortedStocks = useMemo(() => [...stocks].sort((a, b) => {
    const aValue = a[sortField] ?? -1;
    const bValue = b[sortField] ?? -1;

    if (aValue === bValue) {
      return a.code.localeCompare(b.code);
    }

    if (sortDirection === 'desc') {
      return Number(bValue) - Number(aValue);
    }

    return Number(aValue) - Number(bValue);
  }), [stocks, sortField, sortDirection]);

  useEffect(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = startIndex + ITEMS_PER_PAGE;
    setDisplayedStocks(sortedStocks.slice(startIndex, endIndex));
  }, [sortedStocks, currentPage]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }

      if (sortedStocks.length === 0) return;

      event.preventDefault();
      const selectedIndex = sortedStocks.findIndex((stock) => stock.code === selectedStock?.code);
      const nextIndex = selectedIndex < 0
        ? 0
        : selectedIndex + (event.key === 'ArrowDown' ? 1 : -1);
      if (nextIndex < 0 || nextIndex >= sortedStocks.length) return;

      setCurrentPage(Math.floor(nextIndex / ITEMS_PER_PAGE) + 1);
      handleStockClick(sortedStocks[nextIndex]);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sortedStocks, selectedStock?.code, handleStockClick]);

  const totalPages = Math.ceil(stocks.length / ITEMS_PER_PAGE);
  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= totalPages) setCurrentPage(page);
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'));
      return;
    }

    setSortField(field);
    setSortDirection('desc');
  };

  const getSortLabel = (field: SortField, label: string) => {
    if (sortField !== field) return label;
    return `${label} ${sortDirection === 'desc' ? '↓' : '↑'}`;
  };

  const isFavorite = selectedStock
    ? market === 'KR' && favorites.some((f) => f.code === selectedStock.code && f.group === targetGroup)
    : false;

  const formatMarcap = (amount: number) => {
    const trillion = Math.floor(amount / 1000000000000);
    const billion = Math.round((amount % 1000000000000) / 100000000);
    if (trillion > 0) return `${trillion}조 ${billion.toLocaleString()}억`;
    return `${billion.toLocaleString()}억`;
  };

  const formatVolume = (amount: number | null) => {
    if (amount === null || Number.isNaN(amount)) return '-';
    return Math.round(amount).toLocaleString();
  };

  const formatUsdMarketCap = (amount: number) => new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(amount);

  return (
    <div className="flex h-full flex-col overflow-hidden px-4 py-4 lg:px-8 lg:py-6">
      <main className="min-h-0 min-w-0 flex-1 flex flex-col-reverse gap-2 overflow-hidden md:flex-row">
        <div className="h-[35%] shrink-0 md:h-auto md:w-[30%] app-card-strong flex flex-col overflow-hidden">
          <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)]">Discovery</p>
            <div className="mt-2 flex items-center justify-between gap-2">
              <h2 className="text-xl font-semibold text-slate-950">
                {market === 'KR' ? '국내 시총 TOP 100' : '미국 시총 TOP 100'}
              </h2>
              <div className="flex shrink-0 rounded-xl border border-[var(--border)] bg-white p-1 text-[11px] font-semibold">
                {(['KR', 'US'] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      if (item === market) return;
                      marketCapLoadIdRef.current += 1;
                      chartLoadIdRef.current += 1;
                      setMarket(item);
                      setStocks([]);
                      setDisplayedStocks([]);
                      setSelectedStock(null);
                      setChartData([]);
                      setIsChartLoading(false);
                      setReferenceDate('');
                      setLoading(true);
                      setError(null);
                      setIndustries([]);
                      setThemes([]);
                      setCurrentPage(1);
                      setSortField('marcap');
                      setSortDirection('desc');
                    }}
                    className={`rounded-lg px-2 py-1 transition-colors ${
                      market === item ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    {item === 'KR' ? '한국' : '미국'}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] flex justify-between">
              <span>기준: {referenceDate || '-'}</span>
              <span>총 {stocks.length}개</span>
            </div>
            {error && (
              <div className="mt-2 rounded-xl bg-red-50 p-2 text-xs font-semibold text-red-500">
                {error}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto min-h-0">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-[var(--surface-muted)] text-[10px] uppercase text-[var(--text-subtle)] shadow-sm">
                <tr>
                  <th className="px-2 py-2 font-medium w-10 text-center">#</th>
                  <th className="px-2 py-2 font-medium">종목명</th>
                  <th className="px-2 py-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('rsRating')}
                      className="w-full text-right hover:text-slate-900"
                    >
                      {getSortLabel('rsRating', 'RS')}
                    </button>
                  </th>
                  <th className="px-2 py-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('marcap')}
                      className="w-full text-right hover:text-slate-900"
                    >
                      {getSortLabel('marcap', '시총')}
                    </button>
                  </th>
                  <th className="px-2 py-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('volume')}
                      className="w-full text-right hover:text-slate-900"
                    >
                      {getSortLabel('volume', '거래량')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)] text-xs">
                {!loading &&
                  displayedStocks.map((stock, idx) => (
                    <tr
                      key={stock.code}
                      onClick={() => handleStockClick(stock)}
                      className={`cursor-pointer transition-colors ${
                        selectedStock?.code === stock.code ? 'bg-[var(--surface-accent)]' : 'hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      <td className="px-2 py-2 text-[var(--text-muted)] text-center">
                        {(currentPage - 1) * ITEMS_PER_PAGE + idx + 1}
                      </td>
                      <td className="px-2 py-2 font-semibold text-slate-900 truncate max-w-[96px]">
                        {stock.companies?.name}
                        <div className="text-[9px] text-[var(--text-subtle)] font-normal">{stock.code}</div>
                      </td>
                      <td className="px-2 py-2 text-right font-semibold text-[var(--primary)]">
                        {stock.rsRating === null || stock.rsRating === undefined ? '-' : stock.rsRating.toFixed(2)}
                      </td>
                      <td className="px-2 py-2 text-right text-[var(--text-muted)] whitespace-nowrap">
                        {market === 'KR' ? formatMarcap(stock.marcap) : formatUsdMarketCap(stock.marcap)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-[var(--text-muted)]">
                        {formatVolume(stock.volume)}
                      </td>
                    </tr>
                  ))}
                {loading && (
                  <tr>
                    <td colSpan={5} className="p-4 text-center text-[var(--text-subtle)] text-xs">
                      데이터 로딩 중...
                    </td>
                  </tr>
                )}
                {!loading && stocks.length === 0 && !error && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-[var(--text-subtle)] text-xs">
                      조건에 맞는 종목이 없습니다.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 border-t border-[var(--border)] bg-[var(--surface-muted)] p-2 text-[10px]">
              <button
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage === 1}
                className="rounded-lg border border-[var(--border)] bg-white px-2 py-1 hover:bg-[var(--surface-muted)] disabled:opacity-50"
              >
                &lt;
              </button>
              <span className="font-semibold text-[var(--text-muted)]">
                {currentPage} / {totalPages}
              </span>
              <button
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage === totalPages}
                className="rounded-lg border border-[var(--border)] bg-white px-2 py-1 hover:bg-[var(--surface-muted)] disabled:opacity-50"
              >
                &gt;
              </button>
            </div>
          )}
        </div>

        <div className="app-card-strong relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {selectedStock ? (
            <>
              <div className="max-h-[28%] shrink-0 overflow-auto border-b border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2">
                <div className="flex justify-between items-start">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-baseline gap-2">
                      <h2 className="text-2xl font-semibold text-slate-950">{selectedStock.name}</h2>
                      <span className="text-base text-[var(--text-muted)]">({selectedStock.code})</span>
                      {market === 'US' && (
                        <span className="text-xs font-medium text-[var(--text-subtle)]">미국 주식</span>
                      )}
                    </div>

                    {market === 'KR' && <div className="flex flex-wrap gap-2 text-xs">
                      {industries.length > 0 && (
                        <div className="flex items-center gap-1">
                          <span className="text-[var(--text-muted)] font-medium">업종:</span>
                          {industries.map((industry, idx) => (
                            <span key={idx} className="rounded-full bg-[var(--surface-accent)] px-2 py-0.5 text-[var(--primary)]">
                              {industry}
                            </span>
                          ))}
                        </div>
                      )}
                      {themes.length > 0 && (
                        <div className="flex items-center gap-1">
                          <span className="text-[var(--text-muted)] font-medium">테마:</span>
                          <div className="flex flex-wrap gap-1">
                            {(showAllThemes ? themes : themes.slice(0, 5)).map((theme, idx) => (
                              <span key={idx} className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
                                {theme}
                              </span>
                            ))}
                            {themes.length > 5 && (
                              <button
                                onClick={() => setShowAllThemes(!showAllThemes)}
                                className="px-1 text-xs font-medium text-[var(--text-muted)] underline hover:text-slate-900"
                                title={showAllThemes ? '접기' : '전체 보기'}
                              >
                                {showAllThemes ? '접기' : `+${themes.length - 5} 더보기`}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="hidden text-[11px] text-[var(--text-subtle)] md:inline">↑ / ↓ 이전·다음 종목</span>
                    {isChartLoading && (
                      <span className="text-xs font-semibold text-[var(--primary)] animate-pulse">
                        데이터 로딩 중...
                      </span>
                    )}

                    {market === 'KR' && <div className="flex items-center gap-1 rounded-xl bg-white p-1 shadow-[var(--shadow-sm)]">
                      <select
                        value={targetGroup}
                        onChange={(e) => setTargetGroup(e.target.value)}
                        className="cursor-pointer bg-transparent px-1 text-xs font-semibold text-slate-700 outline-none"
                      >
                        {favGroups.map((group) => (
                          <option key={group} value={group}>
                            {group}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={toggleFavorite}
                        className={`px-1 text-xl ${isFavorite ? 'text-amber-400' : 'text-gray-300'}`}
                      >
                        {isFavorite ? '⭐' : '☆'}
                      </button>
                    </div>}
                  </div>
                </div>
              </div>

              <div className="relative min-h-0 min-w-0 w-full flex-1 bg-white pb-1">
                {chartData.length > 0 ? (
                  <StockChartDiscovery data={chartData} pricePrecision={market === 'US' ? 2 : 0} />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center text-[var(--text-subtle)]">
                    {isChartLoading ? '차트 그리는 중...' : '데이터가 없습니다.'}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[var(--surface-muted)]/60 text-[var(--text-subtle)]">
              <p className="font-semibold">왼쪽 목록에서 종목을 선택하세요</p>
              <p className="text-xs mt-1">캔들 차트와 RS 지수를 확인하고 ↑ / ↓로 다음 종목을 볼 수 있습니다.</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
