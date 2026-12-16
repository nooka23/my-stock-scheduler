begin;
create table public.intraday_quotes (
  market text not null check (market in ('KR','US')),
  symbol text not null,
  session_date date not null,
  price numeric not null check (price > 0),
  fetched_at timestamptz not null,
  closes_at timestamptz not null,
  primary key (market, symbol)
);
alter table public.intraday_quotes enable row level security;
revoke all on public.intraday_quotes from public, anon, authenticated;
grant select on public.intraday_quotes to authenticated;
grant select, insert, update on public.intraday_quotes to service_role;
create policy owner_read_intraday_quotes on public.intraday_quotes
  for select to authenticated using ((select public.wiki_is_owner()));
notify pgrst, 'reload schema';
commit;
