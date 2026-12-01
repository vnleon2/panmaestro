-- PanMaestro · MPS: política de inventario final POR PAN, en días (0 = producir justo lo que pide el forecast)
-- Idempotente. Solo guarda los panes con política distinta de cero; el que no tiene fila vale 0.
create table if not exists public.mps_politica_inv (
  producto_id uuid primary key,
  dias        numeric(5,2) not null default 0 check (dias >= 0 and dias <= 31),
  updated_at  timestamptz not null default now()
);

alter table public.mps_politica_inv enable row level security;
drop policy if exists auth_only on public.mps_politica_inv;
create policy auth_only on public.mps_politica_inv
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
