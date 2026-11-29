-- ═══════════════════════════════════════════════════════════════
-- Ingeniería Industrial — Entrega 1: estándares y programas de horneado
--
-- Diseño: módulo independiente, igual que Mercadeo, MPS y Órdenes de
-- producción. 3 tablas propias con prefijo ing_; NO modifica ninguna tabla
-- existente (las rutas de Costos siguen en cost_rutas / cost_ruta_etapas y
-- solo se ESCRIBEN cuando Victor pulsa "Aplicar a ruta de Costos").
-- Si algún día se quiere deshacer, alcanza con:
--   drop table if exists ing_estandar_etapa, ing_estandar, ing_programa_horno;
-- y el resto del sistema queda exactamente igual que antes.
--
--   ing_programa_horno   programa de horneado del horno (UNOX): nombre y
--                        fases en JSON. Fase 0 = precalentamiento; las demás
--                        son pasos con tiempo (h, m, s), temperatura, vapor
--                        y ventilador (0, 1 o 2).
--   ing_estandar         un estándar = UNA versión del estándar de UN producto:
--                        masa por pieza, lote, tope de masa por tanda, programa
--                        de horneado y observaciones. Estados: borrador,
--                        vigente (solo uno por producto) y archivado.
--   ing_estandar_etapa   las etapas del estándar (mismos campos que las líneas
--                        de la ruta de Costos: etapa, base kg/pz, tanda, minutos
--                        por tanda, minutos extra por unidad, personas).
--
-- producto_id y etapa_id van como texto (mismo valor que usan cost_rutas y
-- cost_ruta_etapas) para no depender del tipo de la columna de origen.
--
-- Seguro de correr más de una vez (IF NOT EXISTS).
-- ═══════════════════════════════════════════════════════════════

-- Función de updated_at (ya existe si corriste sql_updated_at.sql; se
-- recrea igual para que este archivo funcione solo).
create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ── Programas de horneado ───────────────────────────────────────
create table if not exists ing_programa_horno (
  id uuid primary key default gen_random_uuid(),
  numero integer check (numero is null or (numero between 1 and 99)),   -- n.º de programa en el horno
  nombre text not null,
  horno text not null default 'UNOX',
  notas text,
  fases jsonb not null default '[]'::jsonb,   -- [{fase:0,tipo:'precalentamiento',temperatura_c,ventilador}, {fase:1,horas,minutos,segundos,temperatura_c,vapor,ventilador}, ...]
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table ing_programa_horno add column if not exists numero integer check (numero is null or (numero between 1 and 99));
create unique index if not exists ux_ing_programa_numero on ing_programa_horno (horno, numero) where numero is not null;

-- ── Estándares (una versión por producto) ───────────────────────
create table if not exists ing_estandar (
  id uuid primary key default gen_random_uuid(),
  producto_id text not null,                          -- id en productos_terminados
  producto_cod text,                                  -- 'P020' (para leerlo sin cruzar tablas)
  version integer not null default 1,
  estado text not null default 'borrador'
    check (estado in ('borrador', 'vigente', 'archivado')),
  lote_piezas integer check (lote_piezas is null or lote_piezas > 0),   -- null = automático (lo que cabe en la batidora)
  masa_pieza_g numeric check (masa_pieza_g is null or masa_pieza_g > 0), -- null = la que sale de la receta
  lote_tope_masa_kg numeric check (lote_tope_masa_kg is null or lote_tope_masa_kg > 0),
  programa_horno_id uuid references ing_programa_horno(id) on delete set null,
  observaciones text,
  origen text not null default 'manual'
    check (origen in ('manual', 'ruta', 'clon')),     -- ruta = importado de la ruta de Costos
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (producto_id, version)
);

-- Un solo estándar vigente por producto.
create unique index if not exists ux_ing_estandar_vigente
  on ing_estandar (producto_id) where estado = 'vigente';

create index if not exists idx_ing_estandar_prod on ing_estandar (producto_id);

-- ── Etapas del estándar ─────────────────────────────────────────
create table if not exists ing_estandar_etapa (
  id uuid primary key default gen_random_uuid(),
  estandar_id uuid not null references ing_estandar(id) on delete cascade,
  orden integer not null default 0,
  etapa_id text not null,                             -- id en cost_etapas
  unidad text not null default 'kg' check (unidad in ('kg', 'pz')),
  q_tanda numeric not null default 1 check (q_tanda > 0),
  t_tanda_min numeric not null default 0 check (t_tanda_min >= 0),
  t_unidad_min numeric not null default 0 check (t_unidad_min >= 0),
  personas numeric not null default 1 check (personas >= 0),
  nota text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ing_estandar_etapa_est on ing_estandar_etapa (estandar_id);

-- ── updated_at automático ───────────────────────────────────────
drop trigger if exists trg_updated_at on ing_programa_horno;
create trigger trg_updated_at before update on ing_programa_horno
  for each row execute function pm_set_updated_at();

drop trigger if exists trg_updated_at on ing_estandar;
create trigger trg_updated_at before update on ing_estandar
  for each row execute function pm_set_updated_at();

drop trigger if exists trg_updated_at on ing_estandar_etapa;
create trigger trg_updated_at before update on ing_estandar_etapa
  for each row execute function pm_set_updated_at();

-- ── RLS: mismo patrón auth_only que el resto de las tablas ──────
alter table ing_programa_horno enable row level security;
drop policy if exists "auth_only" on ing_programa_horno;
create policy "auth_only" on ing_programa_horno
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table ing_estandar enable row level security;
drop policy if exists "auth_only" on ing_estandar;
create policy "auth_only" on ing_estandar
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table ing_estandar_etapa enable row level security;
drop policy if exists "auth_only" on ing_estandar_etapa;
create policy "auth_only" on ing_estandar_etapa
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Refrescar la caché de esquema de la API para que las tablas se vean ya.
notify pgrst, 'reload schema';

-- Verificación (debe devolver 3 filas):
-- select table_name from information_schema.tables
--  where table_name in ('ing_programa_horno', 'ing_estandar', 'ing_estandar_etapa') order by 1;
