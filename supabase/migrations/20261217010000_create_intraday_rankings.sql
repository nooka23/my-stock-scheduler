begin;
create table public.intraday_rankings (
  market text primary key check (market in ('KR', 'US')),
  session_date date not null,
  started_at timestamptz not null,
  fetched_at timestamptz not null,
  closes_at timestamptz not null,
  rankings jsonb not null check (jsonb_typeof(rankings) = 'object'),
  check (started_at <= fetched_at and fetched_at < closes_at)
);
alter table public.intraday_rankings enable row level security;
revoke all on public.intraday_rankings from public, anon, authenticated;
grant select on public.intraday_rankings to authenticated;
grant select, insert, update on public.intraday_rankings to service_role;
create policy owner_read_intraday_rankings on public.intraday_rankings
  for select to authenticated using ((select public.wiki_is_owner()));
notify pgrst, 'reload schema';
commit;
