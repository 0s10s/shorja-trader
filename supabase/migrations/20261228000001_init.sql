-- «تاجر الشورجة» — initial schema
-- matches: authoritative full game state (only the game edge function / service role touches it).
create table if not exists public.matches (
  match_id text primary key,
  code text not null unique,
  state jsonb not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.matches is 'Authoritative full game state. Only the game edge function (service role) reads or writes it.';
alter table public.matches enable row level security;
revoke all on table public.matches from anon, authenticated;

-- match_snapshots: per-player redacted state (output of redactFor), used by Realtime push.
create table if not exists public.match_snapshots (
  match_id text not null references public.matches(match_id) on delete cascade,
  player_id uuid not null,
  version integer not null,
  state jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (match_id, player_id)
);
comment on table public.match_snapshots is 'Per-player redacted game state. Players can read only their own rows; writes come only from the game edge function.';
alter table public.match_snapshots enable row level security;
revoke all on table public.match_snapshots from anon, authenticated;
grant select on table public.match_snapshots to authenticated;
create policy "Players read their own snapshot" on public.match_snapshots
  for select to authenticated
  using (player_id = (select auth.uid()));

alter table public.match_snapshots replica identity full;

create index if not exists matches_code_idx on public.matches (code);

-- Realtime push of snapshot changes to the owning player.
do $$
begin
  alter publication supabase_realtime add table public.match_snapshots;
exception when duplicate_object then null;
end $$;
