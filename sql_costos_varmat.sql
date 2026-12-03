-- ═══════════════════════════════════════════════════════════════
-- Módulo de Costos — Variaciones de costo: consumo de materiales contra el Budget
--
--   cost_variacion_materiales : una fila por mes y por producto con la foto de la variación
--     de volumen de materiales (costo estándar de materiales según receta):
--       presupuesto   = costo estándar unitario × unidades del Budget
--       consumo_std   = costo estándar unitario × unidades reales (venta = producción)
--       variacion_vol = consumo_std − presupuesto   (positiva = se consumió más de lo presupuestado)
--
-- Se llena con el botón «Guardar el mes» de Costos › Variaciones de costo › Consumo de materiales.
-- Guardar de nuevo el mismo mes reemplaza la foto anterior de ese mes.
-- No toca ninguna tabla existente (solo referencia productos_terminados).
--
-- Para deshacer:  drop table if exists cost_variacion_materiales;
-- Seguro de re-correr: IF NOT EXISTS / DROP IF EXISTS.
-- ═══════════════════════════════════════════════════════════════

create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create table if not exists cost_variacion_materiales (
  id uuid primary key default gen_random_uuid(),
  mes date not null check (extract(day from mes) = 1),
  producto_id uuid not null references productos_terminados(id) on delete cascade,
  uds_budget numeric(14,2) not null default 0,
  uds_real numeric(14,2) not null default 0,
  costo_std_unit numeric(16,4) not null default 0,
  presupuesto numeric(16,4) not null default 0,
  consumo_std numeric(16,4) not null default 0,
  variacion_vol numeric(16,4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mes, producto_id)
);
create index if not exists idx_cost_varmat_mes on cost_variacion_materiales(mes);
create index if not exists idx_cost_varmat_prod on cost_variacion_materiales(producto_id);

drop trigger if exists trg_cost_varmat_updated on cost_variacion_materiales;
create trigger trg_cost_varmat_updated before update on cost_variacion_materiales
  for each row execute function pm_set_updated_at();

alter table cost_variacion_materiales enable row level security;
drop policy if exists "auth_only" on cost_variacion_materiales;
create policy "auth_only" on cost_variacion_materiales for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
