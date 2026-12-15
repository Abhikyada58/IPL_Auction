-- Fictional development pool. Use an administrator-curated pool for a real season.
insert into public.auction_players (id, name, role, base, pool_order)
select 'demo-' || n, names[1 + (n - 1) % 12] || ' ' || surnames[1 + ((n - 1) / 12)],
       roles[1 + (n - 1) % 4], 20 + 10 * ((n - 1) % 5), n
from generate_series(1, 48) as n
cross join (select
  array['Aariv','Dhruv','Ishaan','Kabir','Vihaan','Rohan','Neel','Arjun','Dev','Yash','Rishi','Jay'] as names,
  array['Vale','Mehra','Sen','Rao'] as surnames,
  array['Batter','Bowler','All-rounder','Wicketkeeper'] as roles) as demo
on conflict (id) do nothing;
