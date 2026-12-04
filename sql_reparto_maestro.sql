-- ═══════════════════════════════════════════════════════════════
-- Reparto (bases por departamento) como TABLA MAESTRA del presupuesto
-- Antes: cost_reparto colgaba de cada período y había que recargarlo.
-- Ahora: una sola copia (cost_reparto_maestro) que leen todos los períodos.
-- Las tarifas aprobadas siguen congeladas en cost_tarifas (no cambian).
-- cost_reparto (por período) NO se borra: queda como respaldo histórico.
-- Para deshacer: drop table if exists cost_reparto_maestro;
-- Seguro de re-correr.
-- ═══════════════════════════════════════════════════════════════
create table if not exists cost_reparto_maestro (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references cost_drivers(id) on delete restrict,
  depto_id uuid not null references cost_departamentos(id) on delete restrict,
  cantidad numeric(18,4) not null default 0 check (cantidad >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (driver_id, depto_id)
);
drop trigger if exists trg_updated_at on cost_reparto_maestro;
create trigger trg_updated_at before update on cost_reparto_maestro for each row execute function pm_set_updated_at();
alter table cost_reparto_maestro enable row level security;
drop policy if exists "auth_only" on cost_reparto_maestro;
create policy "auth_only" on cost_reparto_maestro for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Se siembra con el reparto de noviembre (el último aprobado)
insert into cost_reparto_maestro (driver_id, depto_id, cantidad)
select r.driver_id, r.depto_id, r.cantidad
from cost_reparto r join cost_periodos p on p.id = r.periodo_id and p.codigo = '2026-11'
on conflict (driver_id, depto_id) do nothing;

notify pgrst, 'reload schema';
-- Verificación: debe dar 24
-- select count(*) from cost_reparto_maestro;
