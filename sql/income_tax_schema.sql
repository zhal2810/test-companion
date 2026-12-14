create table if not exists factories (
  factory_id text primary key,
  owner_id text not null default '',
  region_id text not null default '',
  country_id text not null default '',
  item_code text not null default '',
  name text not null default '',
  worker_count integer not null default 0,
  production numeric not null default 0,
  concrete_invested numeric not null default 0,
  is_full boolean not null default false,
  snapshot_date date not null,
  updated_at timestamptz not null default now()
);
create index if not exists factories_country_idx on factories (country_id, item_code);
create index if not exists factories_region_idx on factories (region_id, item_code);
create index if not exists factories_owner_idx on factories (owner_id);

create table if not exists work_daily (
  company_id text not null,
  daily_date date not null,
  total numeric not null default 0,
  wage numeric not null default 0,
  employee_prod numeric not null default 0,
  self_work numeric not null default 0,
  automated_engine numeric not null default 0,
  inserted_at timestamptz not null default now(),
  primary key (company_id, daily_date)
);
create index if not exists work_daily_date_idx on work_daily (daily_date);

create table if not exists wage_tax (
  tx_id text primary key,
  worker_id text not null default '',
  worker_country_id text not null default '',
  owner_id text not null default '',
  factory_country_id text not null default '',
  item_code text not null default '',
  wage numeric not null default 0,
  tax numeric not null default 0,
  remit numeric not null default 0,
  is_foreign boolean not null default false,
  created_at timestamptz not null,
  week_start date not null,
  inserted_at timestamptz not null default now()
);
create index if not exists wage_tax_worker_idx on wage_tax (worker_country_id, week_start);
create index if not exists wage_tax_factory_idx on wage_tax (factory_country_id, week_start);

create or replace function factory_region_counts(p_item text default null)
returns table (region_id text, cnt bigint)
language sql
stable
as $$
  select f.region_id, count(*)::bigint as cnt
  from factories f
  where f.region_id is not null
    and f.region_id <> ''
    and (p_item is null or f.item_code = p_item)
  group by f.region_id;
$$;

create or replace function factory_country_counts(p_item text default null)
returns table (country_id text, cnt bigint)
language sql
stable
as $$
  select f.country_id, count(*)::bigint as cnt
  from factories f
  where f.country_id is not null
    and f.country_id <> ''
    and (p_item is null or f.item_code = p_item)
  group by f.country_id;
$$;

create or replace function state_wage_tax_summary(p_country text)
returns table (
  factories_count bigint,
  wage_base numeric,
  selfwork_base numeric,
  days_collected bigint,
  foreign_wage numeric,
  foreign_count bigint
)
language sql
stable
as $$
  with f as (
    select factory_id from factories where country_id = p_country
  ),
  w as (
    select
      coalesce(sum(wage), 0) as wage,
      coalesce(sum(self_work), 0) as sw,
      count(distinct daily_date) as days
    from work_daily
    where daily_date >= date '2026-10-01'
      and company_id in (select factory_id from f)
  ),
  fw as (
    select
      coalesce(sum(wage), 0) as fwage,
      count(*)::bigint as cnt
    from wage_tax
    where worker_country_id = p_country
      and is_foreign = true
      and created_at >= date '2026-10-01'
  )
  select
    (select count(*)::bigint from f),
    (select wage from w),
    (select sw from w),
    (select days::bigint from w),
    (select fwage from fw),
    (select cnt from fw);
$$;

