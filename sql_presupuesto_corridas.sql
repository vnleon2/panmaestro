-- PanMaestro · Finanzas · Corridas de presupuesto por versión (entrega 2)
-- Idempotente. Requiere sql_presupuesto_parametros.sql (pres_revision) ya corrido. No toca tablas existentes.
--
--   pres_corrida        La "foto" del presupuesto de una versión (una corrida por versión).
--   pres_corrida_mes    Cifras del cuadro mes a mes (concepto × mes). congelado = viene de la versión anterior.
--   pres_corrida_venta  Budget de ventas por producto y mes de esa versión (unidades).
-- Una corrida es una foto: sus cifras no se pueden modificar (solo se borran, para limpiar una corrida incompleta).

create table if not exists pres_corrida (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null unique references pres_revision(id) on delete cascade,
  anio integer not null check (anio between 2000 and 2100),
  version integer not null check (version >= 1),
  periodo text,
  meses_congelados smallint not null default 0,
  nota text,
  created_at timestamptz not null default now()
);
create index if not exists idx_pres_corrida_anio on pres_corrida(anio, version);

create table if not exists pres_corrida_mes (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  concepto text not null,
  monto numeric(20,4) not null default 0,
  congelado boolean not null default false
);
create unique index if not exists uq_pres_corrida_mes on pres_corrida_mes(corrida_id, mes, concepto);

create table if not exists pres_corrida_venta (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  producto_id uuid not null,
  codigo text,
  nombre text,
  unidades numeric(14,2) not null default 0,
  congelado boolean not null default false
);
create unique index if not exists uq_pres_corrida_venta on pres_corrida_venta(corrida_id, mes, producto_id);

-- ── Una corrida es una foto: no se modifica ──
create or replace function pres_corrida_inmutable()
returns trigger as $$
begin
  raise exception 'Una corrida de presupuesto es una foto y no se modifica (tabla %).', tg_table_name;
end;
$$ language plpgsql;

drop trigger if exists trg_inmutable on pres_corrida;
create trigger trg_inmutable before update on pres_corrida for each row execute function pres_corrida_inmutable();
drop trigger if exists trg_inmutable on pres_corrida_mes;
create trigger trg_inmutable before update on pres_corrida_mes for each row execute function pres_corrida_inmutable();
drop trigger if exists trg_inmutable on pres_corrida_venta;
create trigger trg_inmutable before update on pres_corrida_venta for each row execute function pres_corrida_inmutable();

-- ── Congelar meses: copia de la corrida anterior a la nueva los meses indicados (marcados congelado) ──
create or replace function pres_corrida_congelar(p_origen uuid, p_destino uuid, p_meses date[])
returns integer as $$
declare n integer;
begin
  insert into pres_corrida_mes (corrida_id, mes, concepto, monto, congelado)
    select p_destino, mes, concepto, monto, true from pres_corrida_mes
    where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_venta (corrida_id, mes, producto_id, codigo, nombre, unidades, congelado)
    select p_destino, mes, producto_id, codigo, nombre, unidades, true from pres_corrida_venta
    where corrida_id = p_origen and mes = any(p_meses);
  select count(distinct mes) into n from pres_corrida_mes where corrida_id = p_destino and congelado;
  return n;
end;
$$ language plpgsql;

-- ── Seguridad (RLS, solo usuarios autenticados) ──
alter table pres_corrida enable row level security;
drop policy if exists "auth_only" on pres_corrida;
create policy "auth_only" on pres_corrida for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_corrida_mes enable row level security;
drop policy if exists "auth_only" on pres_corrida_mes;
create policy "auth_only" on pres_corrida_mes for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_corrida_venta enable row level security;
drop policy if exists "auth_only" on pres_corrida_venta;
create policy "auth_only" on pres_corrida_venta for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';

-- Verificación rápida (deben salir las 3 tablas):
-- select table_name from information_schema.tables where table_name like 'pres\_corrida%' order by 1;
