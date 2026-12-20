-- Latest US regular-session MH shortlist. Only these derived market-data fields
-- are exposed; authenticated users do not gain direct access to market_data.
create or replace function public.get_mh_us_chart_candidates()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select max(date) as trade_date
    from market_data.us_equity_rs_rankings
  ),
  eligible as materialized (
    select r.ticker as code, u.company_name as name,
           r.score_weighted as rs_index, r.rank_weighted as rs_rank,
           p.close, p.market_cap, t.trade_date
    from target t
    join market_data.us_equity_rs_rankings r on r.date = t.trade_date
    join market_data.us_equity_universe u on u.ticker = r.ticker
    join market_data.us_daily_prices p on p.trade_date = t.trade_date and p.ticker = r.ticker
    where u.is_active and not u.is_etf and u.security_type = 'CS'
      and r.score_weighted is not null and r.rank_weighted is not null
      and p.source = 'KIS_OVERSEAS_DAILYPRICE' and p.currency = 'USD'
      and p.close > 0 and p.market_cap >= 30000000000
  ),
  matched as (
    select e.code, e.name, e.rs_index, e.rs_rank, e.close, e.market_cap,
           x.high_52w, x.low_52w,
           100 * abs(x.high_52w - e.close) / x.high_52w as high_drawdown_pct,
           100 * (e.close - x.low_52w) / x.low_52w as low_gain_pct,
           100 * (x.high_52w - x.low_52w) / x.low_52w as range_pct
    from eligible e
    cross join lateral (
      select max(d.high) as high_52w, min(d.low) as low_52w
      from market_data.us_daily_prices d
      where d.ticker = e.code and d.trade_date > e.trade_date - 364 and d.trade_date <= e.trade_date
        and d.source = 'KIS_OVERSEAS_DAILYPRICE' and d.low > 0 and d.high >= d.low
    ) x
    where abs(x.high_52w - e.close) <= x.high_52w * 0.15
      and abs(x.high_52w - e.close) * x.low_52w < (e.close - x.low_52w) * x.high_52w
  )
  select jsonb_build_object(
    'date', (select trade_date from target),
    'rows', coalesce(jsonb_agg(to_jsonb(m) order by m.rs_index desc, m.code collate "C"), '[]'::jsonb)
  )
  from matched m;
$$;

revoke all on function public.get_mh_us_chart_candidates() from public, anon;
grant execute on function public.get_mh_us_chart_candidates() to authenticated, service_role;
notify pgrst, 'reload schema';
