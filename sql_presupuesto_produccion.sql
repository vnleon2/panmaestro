-- PanMaestro · Finanzas · Presupuesto de producción y de compras dentro de la corrida (entrega 3)
-- Idempotente. Requiere sql_presupuesto_corridas.sql ya corrido. No toca tablas existentes.
--
--   pres_corrida_prod  Producción presupuestada por pan y mes: ventas del Budget, inventario inicial, producción e inventario final
--                      (la política de inventario de cada pan es la del MPS, mps_politica_inv).
--   pres_corrida_mat   Requerimientos de materias primas por mes (gramos), con el precio del trimestre y su valor en colones.
-- Igual que el resto de la corrida, son una foto: no se modifican.

create table if not exists pres_corrida_prod (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  producto_id uuid not null,
  codigo text,
  nombre text,
  ventas numeric(14,2) not null default 0,
  inv_inicial numeric(14,2) not null default 0,
  produccion numeric(14,2) not null default 0,
  inv_final numeric(14,2) not null default 0,
  congelado boolean not null default false
);
create unique index if not exists uq_pres_corrida_prod on pres_corrida_prod(corrida_id, mes, producto_id);

create table if not exists pres_corrida_mat (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  ingrediente text not null,
  gramos numeric(20,4) not null default 0,
  precio_g numeric(18,6) not null default 0,
  valor numeric(20,4) not null default 0,
  congelado boolean not null default false
);
create unique index if not exists uq_pres_corrida_mat on pres_corrida_mat(corrida_id, mes, ingrediente);

drop trigger if exists trg_inmutable on pres_corrida_prod;
create trigger trg_inmutable before update on pres_corrida_prod for each row execute function pres_corrida_inmutable();
drop trigger if exists trg_inmutable on pres_corrida_mat;
create trigger trg_inmutable before update on pres_corrida_mat for each row execute function pres_corrida_inmutable();

-- Congelar meses: ahora también copia la producción y los materiales de los meses indicados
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
  insert into pres_corrida_prod (corrida_id, mes, producto_id, codigo, nombre, ventas, inv_inicial, produccion, inv_final, congelado)
    select p_destino, mes, producto_id, codigo, nombre, ventas, inv_inicial, produccion, inv_final, true from pres_corrida_prod
    where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_mat (corrida_id, mes, ingrediente, gramos, precio_g, valor, congelado)
    select p_destino, mes, ingrediente, gramos, precio_g, valor, true from pres_corrida_mat
    where corrida_id = p_origen and mes = any(p_meses);
  select count(distinct mes) into n from pres_corrida_mes where corrida_id = p_destino and congelado;
  return n;
end;
$$ language plpgsql;

-- Seguridad (RLS, solo usuarios autenticados)
alter table pres_corrida_prod enable row level security;
drop policy if exists "auth_only" on pres_corrida_prod;
create policy "auth_only" on pres_corrida_prod for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table pres_corrida_mat enable row level security;
drop policy if exists "auth_only" on pres_corrida_mat;
create policy "auth_only" on pres_corrida_mat for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';

-- Verificación rápida (deben salir las 2 tablas):
-- select table_name from information_schema.tables where table_name in ('pres_corrida_prod','pres_corrida_mat') order by 1;
