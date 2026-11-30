-- ═══════════════════════════════════════════════════════════════
-- Hoja de control de proceso (prefijo hcp_) — tablas base
--
-- Diseño: módulo independiente, igual que MPS, Mercadeo y Órdenes. 3 tablas
-- propias; NO modifica ninguna tabla existente. Si algún día se quiere
-- deshacer, alcanza con:
--   drop table if exists hcp_eventos, hcp_lotes, hcp_hojas;
--
--   hcp_hojas    una hoja = una tanda de masa. Número automático (HC-0001, sale
--                de la tabla correlativos, tipo 'hoja_control'). Orden de
--                producción OPCIONAL (orden_id → op_ordenes). Guarda lo que se
--                pidió (masa + merma), el levain, el ambiente, el objetivo del
--                testigo, el horneado y la calificación del resultado.
--   hcp_lotes    los lotes en que se divide la masa (tapa, con/sin semilla,
--                peso obtenido, altura inicial del testigo).
--   hcp_eventos  el registro cronológico: hora + etapa + (temperatura de la
--                masa, altura del testigo, prueba del dedo, nota). Todo
--                opcional salvo hora y etapa, para que no se ponga rígido.
--
-- Seguro de correr más de una vez (IF NOT EXISTS).
-- ═══════════════════════════════════════════════════════════════

create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create table if not exists hcp_hojas (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,                       -- 'HC-0001'
  fecha date not null default current_date,
  estado text not null default 'abierta'
    check (estado in ('abierta', 'cerrada', 'anulada')),
  orden_id uuid references op_ordenes(id) on delete set null,   -- opcional
  op_numero text,                                    -- copia del número OP para mostrar
  producto_cod text,
  producto_nombre text,
  cliente_nom text,
  masa_pedida_g numeric,                             -- lo que pide el pedido
  merma_pct numeric,                                 -- merma que aplica el sistema
  masa_inicial_g numeric,                            -- masa pedida + merma
  levain_relacion text,                              -- '1:1:1'
  levain_pct numeric,                                -- % de levain sobre la harina
  levain_refresco_hora text,                         -- 'HH:MM'
  levain_temp_c numeric,
  levain_estado text,                                -- joven / en su punto / pasado
  temp_ambiente_c numeric,
  agua_temp_c numeric,
  harina_lote text,
  operario text,
  objetivo_testigo_pct numeric,                      -- % de crecimiento del testigo que da por lista la masa
  horno_temp_c numeric,
  horno_min numeric,
  vapor text,
  res_grenado smallint check (res_grenado between 1 and 5),
  res_color smallint check (res_color between 1 and 5),
  res_miga smallint check (res_miga between 1 and 5),
  res_sabor smallint check (res_sabor between 1 and 5),
  res_notas text,
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_hcp_hojas_fecha on hcp_hojas (fecha);
create index if not exists idx_hcp_hojas_orden on hcp_hojas (orden_id);

create table if not exists hcp_lotes (
  id uuid primary key default gen_random_uuid(),
  hoja_id uuid not null references hcp_hojas(id) on delete cascade,
  lote integer not null,
  tapa text,                                         -- 'blanca', 'azul'…
  descripcion text,                                  -- 'sin semilla', 'con semilla'…
  peso_g numeric,
  testigo_base_mm numeric,                           -- altura inicial del testigo de este lote
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hoja_id, lote)
);

create table if not exists hcp_eventos (
  id uuid primary key default gen_random_uuid(),
  hoja_id uuid not null references hcp_hojas(id) on delete cascade,
  hora timestamptz not null default now(),
  etapa text not null,                               -- texto libre (con sugerencias en pantalla)
  lote integer,                                      -- null = toda la masa
  temp_masa_c numeric,
  testigo_mm numeric,                                -- altura actual del testigo
  dedo text check (dedo in ('rapido', 'lento', 'no_vuelve')),
  nota text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_hcp_eventos_hoja on hcp_eventos (hoja_id, hora);

drop trigger if exists trg_updated_at on hcp_hojas;
create trigger trg_updated_at before update on hcp_hojas
  for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on hcp_lotes;
create trigger trg_updated_at before update on hcp_lotes
  for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on hcp_eventos;
create trigger trg_updated_at before update on hcp_eventos
  for each row execute function pm_set_updated_at();

-- RLS: mismo patrón auth_only que el resto de las tablas
alter table hcp_hojas enable row level security;
drop policy if exists "auth_only" on hcp_hojas;
create policy "auth_only" on hcp_hojas
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table hcp_lotes enable row level security;
drop policy if exists "auth_only" on hcp_lotes;
create policy "auth_only" on hcp_lotes
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table hcp_eventos enable row level security;
drop policy if exists "auth_only" on hcp_eventos;
create policy "auth_only" on hcp_eventos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';

-- Verificación (debe devolver 3 filas):
-- select table_name from information_schema.tables
--  where table_name in ('hcp_hojas', 'hcp_lotes', 'hcp_eventos') order by 1;
