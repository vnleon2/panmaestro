-- sql_presupuesto_precios_venta.sql
-- Matriz de precios de venta presupuestados: un precio por pan y por mes (sin IVA, igual que el maestro del producto).
-- Es la base de la venta presupuestada en colones (unidades del Budget × precio del mes).
-- Se congela con el presupuesto aprobado del año (mismo bloqueo que ventas y gastos) y solo cambia con una budget review.
-- Se siembra con el precio de lista actual de cada pan para diciembre 2026 y los 12 meses de 2027.
-- Idempotente: se puede correr más de una vez.

create table if not exists pres_precio_venta (
  id uuid primary key default gen_random_uuid(),
  mes date not null,
  producto_id uuid not null,
  precio numeric(14,4) not null check (precio >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (producto_id, mes)
);
create index if not exists idx_pres_precio_venta_mes on pres_precio_venta (mes);

alter table pres_precio_venta enable row level security;
drop policy if exists auth_only on pres_precio_venta;
create policy auth_only on pres_precio_venta for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Siembra (antes de crear el bloqueo, porque 2026 y 2027 ya están aprobados)
insert into pres_precio_venta (mes, producto_id, precio)
select m.mes, p.id, p.precio_full
from productos_terminados p
cross join (select generate_series('2027-01-01'::date, '2027-12-01'::date, interval '1 month')::date as mes union all select '2026-12-01'::date) m
where coalesce(p.activo, true) and coalesce(p.precio_full, 0) > 0
on conflict (producto_id, mes) do nothing;

drop trigger if exists trg_updated_at on pres_precio_venta;
create trigger trg_updated_at before update on pres_precio_venta for each row execute function pm_set_updated_at();

-- Bloqueo: con el presupuesto del año aprobado y sin una versión más nueva en borrador, no se toca
drop trigger if exists trg_presupuesto_aprobado_precio_venta on pres_precio_venta;
create trigger trg_presupuesto_aprobado_precio_venta before insert or update or delete on pres_precio_venta
  for each row execute function bloquear_presupuesto_aprobado();
