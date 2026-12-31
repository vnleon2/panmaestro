-- sql_cuota_semanal.sql
-- Cuota semanal (Mercadeo › Ventas › Cuota semanal): guarda por mes el reparto por semana y el día de entrega
-- de cada cliente. Las unidades del mes salen de la Estimación por cliente; aquí solo se reparten. Idempotente.
create table if not exists ventas_cuota_sem (
  id uuid primary key default gen_random_uuid(),
  mes date not null unique,                      -- día 1 del mes
  datos jsonb not null default '{}'::jsonb,      -- {uid_cliente: {sem: [u,u,u,u], entrega: 'texto'}}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table ventas_cuota_sem enable row level security;
drop policy if exists auth_only on ventas_cuota_sem;
create policy auth_only on ventas_cuota_sem for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Enero 2027: el reparto conversado el 31/12 (no pisa lo que ya se haya guardado).
insert into ventas_cuota_sem (mes, datos)
select date '2027-01-01', jsonb_object_agg(c->>'uid', jsonb_build_object('sem', v.sem, 'entrega', v.entrega))
from est_cli_doc d
cross join lateral jsonb_array_elements(d.clientes) c
join (values
  ('cond hacienda san agusin', '[15,15,14,15]'::jsonb, 'Mar y Vie'),
  ('clientes heredia', '[9,14,10,15]'::jsonb, 'Mié y Sáb'),
  ('Dimarkit', '[10,11,10,11]'::jsonb, 'Mar y Sáb'),
  ('nuevo cliente', '[0,9,12,14]'::jsonb, 'Por definir'),
  ('Azenza', '[5,10,6,9]'::jsonb, 'Jueves'),
  ('Especias y granos', '[6,6,6,6]'::jsonb, 'Mar y Vie'),
  ('Vecinos cercanos', '[3,6,3,6]'::jsonb, 'Mié y Sáb'),
  ('epa', '[2,3,2,3]'::jsonb, 'Jueves'),
  ('elmec', '[1,3,1,3]'::jsonb, 'Jueves')
) v(nombre, sem, entrega) on v.nombre = c->>'nombre'
where d.numero = 'EST-0000001'
having count(*) > 0
on conflict (mes) do nothing;
