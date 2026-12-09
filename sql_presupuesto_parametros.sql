-- PanMaestro · Finanzas · Políticas y parámetros del presupuesto (entrega 1)
-- Idempotente: se puede correr más de una vez. No toca ninguna tabla existente.
--
--   pres_revision     Budget reviews registradas (V1 = original, V2, V3… = revisiones). Anular no borra: conserva número.
--   pres_review_prog  Calendario de budget reviews programadas (semestral, trimestral u otra).
--   pres_precio_mp    Precio de compra de cada materia prima FIJADO por trimestre (parámetro dinámico).
--   pres_politica     Políticas generales del presupuesto (días de cobro, de pago, efectivo mínimo, etc.).
--   pres_politica_mp  Política de inventario por materia prima, en días.

create or replace function pm_set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ── 1. Budget reviews ──
create table if not exists pres_revision (
  id uuid primary key default gen_random_uuid(),
  anio integer not null check (anio between 2000 and 2100),
  version integer not null check (version >= 1),
  tipo text not null default 'revision' check (tipo in ('original', 'revision')),
  componentes text[] not null default '{}',
  rige_desde date not null check (extract(day from rige_desde) = 1),
  fecha date not null default current_date,
  nota text,
  anulada boolean not null default false,
  motivo_anulacion text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_pres_revision_version on pres_revision(anio, version);

-- ── 2. Calendario de reviews ──
create table if not exists pres_review_prog (
  id uuid primary key default gen_random_uuid(),
  anio integer not null check (anio between 2000 and 2100),
  fecha date not null,
  tipo text not null default 'semestral' check (tipo in ('semestral', 'trimestral', 'otra')),
  nota text,
  hecha boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_pres_review_prog_fecha on pres_review_prog(fecha);

-- ── 3. Precio de materias primas por trimestre ──
-- precio = lo que cuesta "qty" gramos (igual que el maestro de ingredientes: ₡ por cantidad en gramos).
create table if not exists pres_precio_mp (
  id uuid primary key default gen_random_uuid(),
  ingrediente text not null,
  anio integer not null check (anio between 2000 and 2100),
  trimestre smallint not null check (trimestre between 1 and 4),
  precio numeric(16,4) not null check (precio > 0),
  qty numeric(16,4) not null default 1000 check (qty > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_pres_precio_mp on pres_precio_mp(ingrediente, anio, trimestre);

-- ── 4. Políticas generales ──
create table if not exists pres_politica (
  clave text primary key,
  valor numeric(16,4),
  nota text,
  updated_at timestamptz not null default now()
);

-- ── 5. Política de inventario por materia prima (días) ──
create table if not exists pres_politica_mp (
  id uuid primary key default gen_random_uuid(),
  ingrediente text not null,
  dias numeric(7,2) not null check (dias >= 0 and dias <= 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_pres_politica_mp on pres_politica_mp(ingrediente);

-- ── Triggers de updated_at ──
drop trigger if exists trg_updated_at on pres_revision;
create trigger trg_updated_at before update on pres_revision for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on pres_review_prog;
create trigger trg_updated_at before update on pres_review_prog for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on pres_precio_mp;
create trigger trg_updated_at before update on pres_precio_mp for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on pres_politica;
create trigger trg_updated_at before update on pres_politica for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on pres_politica_mp;
create trigger trg_updated_at before update on pres_politica_mp for each row execute function pm_set_updated_at();

-- ── Seguridad (RLS, solo usuarios autenticados) ──
alter table pres_revision enable row level security;
drop policy if exists "auth_only" on pres_revision;
create policy "auth_only" on pres_revision for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_review_prog enable row level security;
drop policy if exists "auth_only" on pres_review_prog;
create policy "auth_only" on pres_review_prog for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_precio_mp enable row level security;
drop policy if exists "auth_only" on pres_precio_mp;
create policy "auth_only" on pres_precio_mp for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_politica enable row level security;
drop policy if exists "auth_only" on pres_politica;
create policy "auth_only" on pres_politica for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_politica_mp enable row level security;
drop policy if exists "auth_only" on pres_politica_mp;
create policy "auth_only" on pres_politica_mp for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';

-- Verificación rápida (deben salir las 5 tablas):
-- select table_name from information_schema.tables where table_name like 'pres\_%' order by 1;
