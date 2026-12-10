-- ═══════════════════════════════════════════════════════════════
-- Costos · Variaciones de costo — catálogo de cuentas de variación (regla del P&L)
--
-- REGLA (Víctor, 9 dic 2026): cada vez que se crea una variación nace con su cuenta, y todas cumplen lo mismo:
--   · variación = real − estándar (positiva = en contra, negativa = a favor)
--   · las variaciones se suman algebraicamente y esa suma RESTA en el P&L
--   · la variación del mes se lleva ÍNTEGRA al costo de ventas del mes (no queda en el balance)
--   · el P&L real es el P&L presupuestado ajustado con la suma de las variaciones
--
-- No toca cost_cuentas (series 4 a 8, gastos del presupuesto). Seguro de re-correr.
-- Para deshacer:  drop table if exists cost_var_cuentas;
-- ═══════════════════════════════════════════════════════════════

create table if not exists cost_var_cuentas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  modulo text not null,
  formula text not null default 'real − estándar',
  destino text not null default 'costo_ventas' check (destino in ('costo_ventas')),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_cost_var_cuentas_updated on cost_var_cuentas;
create trigger trg_cost_var_cuentas_updated before update on cost_var_cuentas
  for each row execute function pm_set_updated_at();

alter table cost_var_cuentas enable row level security;
drop policy if exists "auth_only" on cost_var_cuentas;
create policy "auth_only" on cost_var_cuentas for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

insert into cost_var_cuentas (codigo, nombre, modulo, formula) values
  ('VAR-001', 'Variación de precio de compra de materias primas', 'Compras contra estándar', 'precio pagado − precio estándar del trimestre, sobre los gramos comprados'),
  ('VAR-002', 'Variación de volumen de materiales', 'Consumo de materiales', 'consumo a costo estándar (venta real) − materiales presupuestados (Budget)'),
  ('VAR-003', 'Variación en gasto', 'Real contra presupuesto', 'gasto real del período − gasto presupuestado (repartido entre los meses del período)'),
  ('VAR-004', 'Variación de ventas (volumen, a precio de lista)', 'Ventas contra Budget y Forecast', 'Budget − ventas reales pagadas, en colones a precio de lista (positiva = se vendió menos)')
on conflict (codigo) do nothing;

notify pgrst, 'reload schema';
