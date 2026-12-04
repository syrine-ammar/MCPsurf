-- À exécuter UNE fois dans Supabase > SQL Editor (après schema.sql).
-- Table pour le tool MCP report_pollution (signalement ponctuel hors session).
create table if not exists public.pollution_reports (
  id          uuid primary key,
  spot_id     uuid not null references public.spots (id),
  type        text not null check (type in ('dechets','mousse','couleur_eau','odeur','film_huileux','animaux_morts')),
  severity    integer not null default 2 check (severity between 1 and 3),
  description text not null,
  device_id   text not null default 'mcp-server',
  created_at  timestamptz not null default now()
);
create index if not exists pollution_reports_spot_idx on public.pollution_reports (spot_id, created_at);

alter table public.pollution_reports enable row level security;
grant select, insert on public.pollution_reports to anon, authenticated;
drop policy if exists "anon select reports" on public.pollution_reports;
drop policy if exists "anon insert reports" on public.pollution_reports;
create policy "anon select reports" on public.pollution_reports for select to anon, authenticated using (true);
create policy "anon insert reports" on public.pollution_reports for insert to anon, authenticated with check (true);
