create table if not exists public.auction_players (
  id text primary key,
  name text not null,
  role text not null,
  base integer not null check (base >= 0),
  pool_order integer not null unique
);
create table if not exists public.auction_rooms (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  state jsonb not null,
  deadline timestamptz
);
create index if not exists auction_rooms_due on public.auction_rooms(deadline) where deadline is not null;
create table if not exists public.auction_bid_requests (
  room_code text references public.auction_rooms(code) on delete cascade,
  user_id uuid not null,
  request_id uuid not null,
  primary key (room_code, user_id, request_id)
);
alter table public.auction_players enable row level security;
alter table public.auction_rooms enable row level security;
alter table public.auction_bid_requests enable row level security;
revoke all on public.auction_players, public.auction_rooms, public.auction_bid_requests from anon, authenticated;

create table if not exists public.cricverse_accounts (
  id uuid primary key,
  email text,
  username text unique,
  password_hash text not null
);
alter table public.cricverse_accounts add column if not exists email text;
alter table public.cricverse_accounts alter column username drop not null;
create unique index if not exists cricverse_accounts_email_unique
  on public.cricverse_accounts (lower(email));

create table if not exists public.cricverse_sessions (
  token_hash text primary key,
  account_id uuid not null references public.cricverse_accounts(id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists cricverse_sessions_account on public.cricverse_sessions(account_id);
alter table public.cricverse_accounts enable row level security;
alter table public.cricverse_sessions enable row level security;
revoke all on public.cricverse_accounts, public.cricverse_sessions from anon, authenticated;

alter table public.cricverse_accounts add column if not exists is_admin boolean not null default false;
alter table public.auction_players add column if not exists active boolean not null default true;

create table if not exists public.fantasy_scoring (
  id boolean primary key default true check (id),
  rules jsonb not null check (jsonb_typeof(rules) = 'array')
);

insert into public.fantasy_scoring (rules) values ('[
  {"key":"runs","label":"Runs","points":1},
  {"key":"sixes","label":"Sixes","points":2},
  {"key":"fours","label":"Fours","points":1},
  {"key":"wickets","label":"Wickets","points":25},
  {"key":"catches","label":"Catches","points":8},
  {"key":"stumpings","label":"Stumpings","points":12},
  {"key":"run_outs","label":"Run-outs","points":10}
]'::jsonb) on conflict (id) do nothing;

-- Keep custom scoring rules and add the duck penalty once.
update public.fantasy_scoring
set rules = rules || '[{"key":"duck","label":"Duck (out for 0)","points":-5}]'::jsonb
where id and not rules @> '[{"key":"duck"}]'::jsonb;

-- Strike rate penalties are calculated per performance, not per run.
update public.fantasy_scoring
set rules = rules || '[{"key":"sr_under_50","label":"Batting strike rate below 50","points":-10}]'::jsonb
where id and not rules @> '[{"key":"sr_under_50"}]'::jsonb;
update public.fantasy_scoring
set rules = rules || '[{"key":"sr_50_to_99","label":"Batting strike rate 50 to below 100","points":-5}]'::jsonb
where id and not rules @> '[{"key":"sr_50_to_99"}]'::jsonb;

create table if not exists public.fantasy_matches (
  id uuid primary key,
  title text not null,
  played_on date not null,
  published boolean not null default false,
  revision integer not null default 1
);

create table if not exists public.fantasy_performances (
  match_id uuid not null references public.fantasy_matches(id) on delete cascade,
  player_id text not null references public.auction_players(id),
  stats jsonb not null check (jsonb_typeof(stats) = 'object'),
  primary key (match_id, player_id)
);

create index if not exists fantasy_performances_player on public.fantasy_performances(player_id);
alter table public.fantasy_scoring enable row level security;
alter table public.fantasy_matches enable row level security;
alter table public.fantasy_performances enable row level security;
revoke all on public.fantasy_scoring, public.fantasy_matches, public.fantasy_performances from anon, authenticated;

alter table public.auction_players add column if not exists nationality text;
alter table public.auction_players add column if not exists photo_url text;

alter table public.auction_players add column if not exists source_data jsonb;

-- Daily match auctions. Dates and kickoff times are in India Standard Time.
create table if not exists public.live_auctions (
  id uuid primary key default gen_random_uuid(),
  home text not null,
  away text not null check (away <> home),
  match_day date not null,
  kickoff time not null,
  is_open boolean not null default true
);
create unique index if not exists live_auction_fixture on public.live_auctions
  (match_day,least(home,away),greatest(home,away));
alter table public.live_auctions enable row level security;
revoke all on public.live_auctions from anon, authenticated;

-- Only a digest of the latest recovery code is stored.
alter table public.cricverse_accounts
  add column if not exists reset_digest text,
  add column if not exists reset_attempts smallint not null default 0,
  add column if not exists reset_expires timestamptz;
