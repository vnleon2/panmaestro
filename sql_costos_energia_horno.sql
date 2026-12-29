-- Módulo de Costos — Energía del horno (ya aplicado en Supabase el 29 dic 2026)
create table if not exists cost_energia_recibo (
  id uuid primary key default gen_random_uuid(),
  desde date not null,
  hasta date not null,
  kwh numeric(12,3) not null check (kwh >= 0),
  monto numeric(14,2) not null check (monto >= 0),
  nota text,
  anulado boolean not null default false,
  created_at timestamptz not null default now(),
  check (hasta >= desde)
);
create unique index if not exists uq_cost_energia_recibo on cost_energia_recibo(desde) where not anulado;

create table if not exists cost_energia_horno (
  id uuid primary key default gen_random_uuid(),
  desde date not null,
  hasta date not null,
  kwh numeric(12,3) not null check (kwh >= 0),
  nota text,
  anulado boolean not null default false,
  created_at timestamptz not null default now(),
  check (hasta >= desde)
);
create unique index if not exists uq_cost_energia_horno on cost_energia_horno(desde) where not anulado;

alter table cost_energia_recibo enable row level security;
drop policy if exists "auth_only" on cost_energia_recibo;
create policy "auth_only" on cost_energia_recibo for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
alter table cost_energia_horno enable row level security;
drop policy if exists "auth_only" on cost_energia_horno;
create policy "auth_only" on cost_energia_horno for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
