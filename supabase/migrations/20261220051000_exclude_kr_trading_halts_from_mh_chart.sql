-- The last complete snapshot of KIS KOSPI/KOSDAQ explicit trading-halt flags.
create table if not exists public.kr_trading_halt_snapshot (
  singleton boolean primary key default true check (singleton),
  observed_at timestamptz not null,
  halted_codes text[] not null
);
alter table public.kr_trading_halt_snapshot enable row level security;
revoke all on public.kr_trading_halt_snapshot from public, anon, authenticated;
grant select on public.kr_trading_halt_snapshot to authenticated;
grant select, insert, update on public.kr_trading_halt_snapshot to service_role;
create policy "Authenticated reads KIS trading halt snapshot"
  on public.kr_trading_halt_snapshot for select to authenticated using (true);

-- MH chart shortlist: use the closing snapshot and daily high/low over trailing 52 weeks.
create or replace function public.get_mh_chart_candidates(p_target_date date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with eligible as (
    select r.code, c.name, r.score_weighted as rs_index, r.rank_weighted as rs_rank,
           d.close, d.market_cap
    from public.rs_rankings_v2 r
    join public.companies c on c.code = r.code
    join public.daily_prices_v2 d on d.code = r.code and d.date = r.date
    where r.date = p_target_date
      and c.is_rs_eligible and c.security_type = 'COMMON'
      and r.score_weighted is not null and r.rank_weighted is not null
      and d.close > 0 and d.market_cap > 0
      and not coalesce((
        select r.code = any(s.halted_codes)
        from public.kr_trading_halt_snapshot s where s.singleton
      ), false)
  ),
  extremes as (
    select d.code, max(d.high) as high_52w, min(d.low) as low_52w
    from public.daily_prices_v2 d
    join eligible e on e.code = d.code
    where d.date > p_target_date - 364 and d.date <= p_target_date
      and d.low > 0 and d.high >= d.low
    group by d.code
  ),
  matched as (
    select e.*, x.high_52w, x.low_52w,
           100 * abs(x.high_52w - e.close) / x.high_52w as high_drawdown_pct,
           100 * (e.close - x.low_52w) / x.low_52w as low_gain_pct,
           100 * (x.high_52w - x.low_52w) / x.low_52w as range_pct
    from eligible e
    join extremes x using(code)
    where abs(x.high_52w - e.close) * x.low_52w < (e.close - x.low_52w) * x.high_52w
      and (
        e.market_cap > 2000000000000
        or (e.market_cap < 2000000000000 and x.high_52w >= x.low_52w * 1.30)
      )
  )
  select coalesce(jsonb_agg(to_jsonb(m) order by m.rs_index desc, m.code collate "C"), '[]'::jsonb)
  from matched m;
$$;

revoke all on function public.get_mh_chart_candidates(date) from public, anon;
grant execute on function public.get_mh_chart_candidates(date) to authenticated, service_role;
notify pgrst, 'reload schema';
