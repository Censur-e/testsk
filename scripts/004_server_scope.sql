-- 004 : chaque serveur (JobId) possede son propre etat.
-- Le monde, l'economie et les logs sont scopes par serveur, ce qui permet au
-- panel de selectionner un serveur et de piloter uniquement celui-la.

-- 1) world_state : une ligne par serveur + une ligne modele '__default__'
alter table public.world_state drop constraint if exists world_state_singleton;
alter table public.world_state add column if not exists server_id text;
update public.world_state set server_id = '__default__' where server_id is null;
alter table public.world_state drop constraint if exists world_state_pkey;
alter table public.world_state alter column server_id set not null;
alter table public.world_state add constraint world_state_pkey primary key (server_id);
alter table public.world_state drop column if exists id;

-- 2) logs : rattaches au serveur qui les emet (NULL = log emis par le panel)
alter table public.logs add column if not exists server_id text;
create index if not exists logs_server_created_idx on public.logs (server_id, created_at desc);

-- 3) economy : un solde par (serveur, joueur)
--    Les lignes existantes gardent server_id = '' et sont reprises par le
--    premier serveur qui se connecte (voir upsertServer dans lib/store.ts).
alter table public.economy add column if not exists server_id text not null default '';
alter table public.economy drop constraint if exists economy_pkey;
alter table public.economy add constraint economy_pkey primary key (server_id, user_id);
create index if not exists economy_server_balance_idx on public.economy (server_id, balance desc);

-- 4) economy_transactions : historique par serveur
alter table public.economy_transactions add column if not exists server_id text not null default '';
create index if not exists economy_tx_server_created_idx on public.economy_transactions (server_id, created_at desc);
