-- PanMaestro · Presupuesto · Consumo de empaque congelado dentro de la corrida. Idempotente.
create table if not exists pres_corrida_emp (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  empaque text not null,
  cantidad numeric(20,4) not null default 0,
  precio_u numeric(18,6) not null default 0,
  valor numeric(20,4) not null default 0,
  congelado boolean not null default false
);
create unique index if not exists uq_pres_corrida_emp on pres_corrida_emp(corrida_id, mes, empaque);
drop trigger if exists trg_inmutable on pres_corrida_emp;
create trigger trg_inmutable before update on pres_corrida_emp for each row execute function pres_corrida_inmutable();

create or replace function pres_corrida_congelar(p_origen uuid, p_destino uuid, p_meses date[])
returns integer as $$
declare n integer;
begin
  insert into pres_corrida_mes (corrida_id, mes, concepto, monto, congelado)
    select p_destino, mes, concepto, monto, true from pres_corrida_mes where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_venta (corrida_id, mes, producto_id, codigo, nombre, unidades, congelado)
    select p_destino, mes, producto_id, codigo, nombre, unidades, true from pres_corrida_venta where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_prod (corrida_id, mes, producto_id, codigo, nombre, ventas, inv_inicial, produccion, inv_final, congelado)
    select p_destino, mes, producto_id, codigo, nombre, ventas, inv_inicial, produccion, inv_final, true from pres_corrida_prod where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_mat (corrida_id, mes, ingrediente, gramos, precio_g, valor, congelado)
    select p_destino, mes, ingrediente, gramos, precio_g, valor, true from pres_corrida_mat where corrida_id = p_origen and mes = any(p_meses);
  insert into pres_corrida_emp (corrida_id, mes, empaque, cantidad, precio_u, valor, congelado)
    select p_destino, mes, empaque, cantidad, precio_u, valor, true from pres_corrida_emp where corrida_id = p_origen and mes = any(p_meses);
  select count(distinct mes) into n from pres_corrida_mes where corrida_id = p_destino and congelado;
  return n;
end;
$$ language plpgsql;

alter table pres_corrida_emp enable row level security;
drop policy if exists "auth_only" on pres_corrida_emp;
create policy "auth_only" on pres_corrida_emp for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
