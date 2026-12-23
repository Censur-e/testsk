-- Multi-serveurs : chaque serveur Roblox (JobId) est suivi separement.

-- Une ligne par serveur, rafraichie a chaque heartbeat
create table if not exists public.servers (
  server_id text primary key,
  place_id text not null default '',
  uptime integer not null default 0,
  player_count integer not null default 0,
  max_players integer not null default 30,
  avg_ping integer not null default 0,
  cpu_usage real not null default 0,
  memory_mb real not null default 0,
  first_seen timestamptz not null default now(),
  last_heartbeat timestamptz not null default now()
);

create index if not exists servers_last_heartbeat_idx on public.servers (last_heartbeat desc);

-- Chaque joueur sait sur quel serveur il est connecte
alter table public.live_players add column if not exists server_id text;
create index if not exists live_players_server_idx on public.live_players (server_id);

-- Ciblage des commandes : server_id NULL = diffusion a tous les serveurs
alter table public.command_queue add column if not exists server_id text;
create index if not exists command_queue_server_idx on public.command_queue (server_id, status);
