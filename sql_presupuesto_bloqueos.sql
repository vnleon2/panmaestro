-- sql_presupuesto_bloqueos.sql
-- Protege en la base lo que alimenta un presupuesto APROBADO (además de la foto, que ya era inmutable):
--   1) precios de materias primas por trimestre (pres_precio_mp) del año congelado
--   2) el período de Costos que usa un presupuesto aprobado: no se puede reabrir ni borrar,
--      y mientras esté así no se tocan sus tarifas, su base ni su nómina
-- Para cambiar algo: registrar una budget review (versión nueva); al quedar un borrador más nuevo, el año se desbloquea.
-- Idempotente: se puede correr más de una vez.

-- 1) Precios por trimestre del año congelado
create or replace function bloquear_precios_aprobado() returns trigger
language plpgsql as $$
declare v_anio int := coalesce(new.anio, old.anio);
begin
  if presupuesto_congelado(v_anio) then
    raise exception 'Los precios de materias primas de % están congelados por el presupuesto aprobado: para cambiarlos registra una budget review', v_anio using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists trg_precios_aprobado on pres_precio_mp;
create trigger trg_precios_aprobado before insert or update or delete on pres_precio_mp
  for each row execute function bloquear_precios_aprobado();

-- 2) Período de Costos usado por un presupuesto aprobado
create or replace function periodo_en_presupuesto_aprobado(p_id uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from cost_periodos p
    join pres_revision r on r.estado = 'aprobada' and not r.anulada
     and starts_with(r.periodo_costos, p.codigo || ' · v' || p.version || ' ')
    where p.id = p_id and p.estado = 'aprobado');
$$;

create or replace function bloquear_periodo_presupuesto() returns trigger
language plpgsql as $$
declare v_id uuid;
begin
  if tg_table_name = 'cost_periodos' then
    v_id := old.id;
    if periodo_en_presupuesto_aprobado(v_id) and (tg_op = 'DELETE' or new.estado is distinct from 'aprobado') then
      raise exception 'El período % v% lo usa un presupuesto aprobado: no se reabre ni se borra; para cambiarlo registra una budget review', old.codigo, old.version using errcode = 'P0001';
    end if;
    return coalesce(new, old);
  end if;
  v_id := coalesce(new.periodo_id, old.periodo_id);
  if periodo_en_presupuesto_aprobado(v_id) then
    raise exception 'Este período de Costos lo usa un presupuesto aprobado: sus tarifas, base y nómina están congeladas; para cambiarlos registra una budget review' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists trg_periodo_presupuesto on cost_periodos;
create trigger trg_periodo_presupuesto before update or delete on cost_periodos
  for each row execute function bloquear_periodo_presupuesto();
drop trigger if exists trg_periodo_presupuesto on cost_tarifas;
create trigger trg_periodo_presupuesto before insert or update or delete on cost_tarifas
  for each row execute function bloquear_periodo_presupuesto();
drop trigger if exists trg_periodo_presupuesto on cost_periodo_base;
create trigger trg_periodo_presupuesto before insert or update or delete on cost_periodo_base
  for each row execute function bloquear_periodo_presupuesto();
drop trigger if exists trg_periodo_presupuesto on cost_nomina_lineas;
create trigger trg_periodo_presupuesto before insert or update or delete on cost_nomina_lineas
  for each row execute function bloquear_periodo_presupuesto();
