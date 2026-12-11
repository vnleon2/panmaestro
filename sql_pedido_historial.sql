-- Historial de cambios de un pedido (10 dic 2026): quién cambió qué y cuándo.
-- Seguro de correr más de una vez.
create table if not exists pedido_historial (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null,
  created_at timestamptz not null default now(),
  accion text not null,
  detalle text,
  usuario text
);
create index if not exists ix_pedido_historial_pedido on pedido_historial(pedido_id, created_at);
alter table pedido_historial enable row level security;
drop policy if exists "auth_only" on pedido_historial;
create policy "auth_only" on pedido_historial for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
notify pgrst, 'reload schema';
