-- ═══════════════════════════════════════════════════════════════
-- ANULAR EN VEZ DE ELIMINAR: pedidos y gastos
--   · pedidos: columnas anulado / anulado_motivo / anulado_at. El pedido queda en la base con su número;
--     PanMaestro deja de traerlo en cualquier consulta normal (reportes, MPS, órdenes, cartera…).
--   · gastos: al anular, el gasto pasa a gastos_anulados (con su motivo y el registro original completo)
--     y sale de gastos, así no cuenta en reportes ni en el cierre de mes.
-- No borra nada. Seguro de re-correr.
-- Para deshacer pedidos:  alter table pedidos drop column if exists anulado, drop column if exists anulado_motivo, drop column if exists anulado_at;
-- ═══════════════════════════════════════════════════════════════
alter table pedidos add column if not exists anulado boolean not null default false;
alter table pedidos add column if not exists anulado_motivo text;
alter table pedidos add column if not exists anulado_at timestamptz;
create index if not exists ix_pedidos_anulado on pedidos(anulado) where anulado;

create table if not exists gastos_anulados (
  id uuid primary key default gen_random_uuid(),
  gasto_id uuid,
  fecha date,
  proveedor_nom text,
  detalle text,
  monto numeric not null default 0,
  motivo text not null,
  original jsonb,
  anulado_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists ix_gastos_anulados_fecha on gastos_anulados(fecha);

alter table gastos_anulados enable row level security;
drop policy if exists "auth_only" on gastos_anulados;
create policy "auth_only" on gastos_anulados for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
