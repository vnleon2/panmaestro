-- ═══════════════════════════════════════════════════════════════
-- INGENIERÍA INDUSTRIAL — Equipos y capacidad de planta
--
-- ing_equipo        = tabla de equipos con su capacidad (horno, batidora…):
--                     cantidad, horas útiles por día y, si aplica, capacidad por tanda.
-- ing_etapa_equipo  = qué equipo usa cada etapa del maestro de etapas de Costos
--                     (así el plan de capacidad del MPS sabe cuántas horas de horno
--                     y de batidora pide cada pan). La gente sale de la nómina de Costos.
--
-- Módulo independiente: no modifica ninguna tabla existente.
-- Para deshacer:  drop table if exists ing_etapa_equipo; drop table if exists ing_equipo;
-- Seguro de correr más de una vez.
-- ═══════════════════════════════════════════════════════════════

create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create table if not exists ing_equipo (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  tipo text not null default 'otro' check (tipo in ('horno', 'batidora', 'otro')),
  cantidad integer not null default 1 check (cantidad >= 1),
  horas_dia numeric not null default 8 check (horas_dia >= 0 and horas_dia <= 24),
  capacidad_kg numeric check (capacidad_kg is null or capacidad_kg > 0),   -- kg de harina por tanda (batidora)
  capacidad_nota text,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ing_etapa_equipo (
  id uuid primary key default gen_random_uuid(),
  etapa_id text not null unique,                                  -- id en cost_etapas
  equipo_id uuid references ing_equipo(id) on delete set null,    -- null = la etapa no usa equipo restrictivo
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_updated_at on ing_equipo;
create trigger trg_updated_at before update on ing_equipo
  for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on ing_etapa_equipo;
create trigger trg_updated_at before update on ing_etapa_equipo
  for each row execute function pm_set_updated_at();

alter table ing_equipo enable row level security;
drop policy if exists "auth_only" on ing_equipo;
create policy "auth_only" on ing_equipo
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table ing_etapa_equipo enable row level security;
drop policy if exists "auth_only" on ing_etapa_equipo;
create policy "auth_only" on ing_etapa_equipo
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Equipos de partida (solo si la tabla está vacía)
insert into ing_equipo (nombre, tipo, cantidad, horas_dia, capacidad_kg, capacidad_nota)
select 'Horno UNOX', 'horno', 1, 8, null, null
where not exists (select 1 from ing_equipo);
insert into ing_equipo (nombre, tipo, cantidad, horas_dia, capacidad_kg, capacidad_nota)
select 'Batidora 20 L', 'batidora', 1, 8, 4, 'kg de harina por tanda (no conviene pasar de 4)'
where (select count(*) from ing_equipo) = 1;

notify pgrst, 'reload schema';
