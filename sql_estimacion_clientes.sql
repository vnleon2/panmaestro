-- sql_estimacion_clientes.sql
-- Estimación de ventas por cliente (Mercadeo › Estrategia de venta › Estimación por cliente).
--
-- Reglas (Victor, 11 dic 2026):
--   · Cada estimación es un documento numerado (EST-0000001…): se crea, se modifica y se anula (sin borrar, conserva el número).
--   · Los clientes se escriben LIBRES (no se validan contra Maestros) y cada uno lleva un canal (comercial, doméstico, feria).
--   · Por cliente se estima una cantidad por pan y por mes (ventana de 4 meses).
--   · «Actualizar rolling forecast» NO escribe el forecast: arma el borrador de la pantalla del Rolling forecast, que valida
--     las cercas de tiempo y se emite como revisión numerada (RF-000X). Solo se sustituyen los meses donde se estimó algo.
-- El número sale de la tabla correlativos (tipo 'est_cliente'). Idempotente.

create table if not exists est_cli_doc (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  fecha date not null,
  mes_desde date not null,                       -- primer mes de la ventana de 4 meses
  nota text,
  clientes jsonb not null default '[]'::jsonb,   -- [{uid, nombre, canal}]
  anulada boolean not null default false,
  anulada_motivo text,
  anulada_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_est_cli_doc_fecha on est_cli_doc (fecha);

create table if not exists est_cli_lin (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references est_cli_doc(id) on delete cascade,
  cli text not null,                             -- uid del cliente dentro del documento
  mes date not null,                             -- día 1 del mes
  producto_id uuid not null,
  unidades numeric not null check (unidades >= 0),
  created_at timestamptz not null default now()
);
create index if not exists idx_est_cli_lin_doc on est_cli_lin (doc_id);

alter table est_cli_doc enable row level security;
alter table est_cli_lin enable row level security;
drop policy if exists auth_only on est_cli_doc;
drop policy if exists auth_only on est_cli_lin;
create policy auth_only on est_cli_doc for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy auth_only on est_cli_lin for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
