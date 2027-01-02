-- sql_plan_hornada.sql
-- Planta › Planificar hornada: guarda lo escogido y las cantidades (una sola fila, igual en todos los equipos).
-- No toca ninguna tabla existente. Seguro de re-correr. Para deshacer: drop table if exists plan_hornada;
create table if not exists plan_hornada (
  id smallint primary key default 1 check (id = 1),
  datos jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table plan_hornada enable row level security;
drop policy if exists auth_only on plan_hornada;
create policy auth_only on plan_hornada for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
notify pgrst, 'reload schema';
