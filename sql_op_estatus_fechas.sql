-- sql_op_estatus_fechas.sql
-- Órdenes de producción: nuevos estatus (emitida → en proceso → cuarentena → terminada, + anulada)
-- y fecha de terminación. La fecha de PROGRAMACIÓN es la que ya existe (fecha_inicio).
--
-- ADITIVO Y SEGURO: no borra ninguna orden ni columna. Se puede correr más de una vez.
-- Qué hace con los datos que ya tienes:
--   · Las órdenes de octubre y noviembre que están «emitida» (ya se produjeron; los meses están cerrados)
--     pasan a «terminada», con fecha de terminación = su fecha programada.
--   · Las de diciembre en adelante quedan «emitida» (en curso) hasta que las avances.
--   · Las anuladas siguen anuladas.
-- También hace que el cierre de mes cuente como producción real solo las órdenes TERMINADAS
-- (por su fecha de terminación).

alter table op_ordenes add column if not exists fecha_terminacion date;

-- 1) Quita el check viejo de estados (el nombre puede variar) y deja pasar los estados nuevos mientras se migra
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'public.op_ordenes'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%estado%'
              and pg_get_constraintdef(oid) not ilike '%unidades%' loop
    execute format('alter table op_ordenes drop constraint %I', r.conname);
  end loop;
end $$;

-- 2) Migra los datos
update op_ordenes set estado = 'terminada', fecha_terminacion = coalesce(fecha_terminacion, fecha_inicio)
 where estado = 'cerrada';
update op_ordenes set estado = 'terminada', fecha_terminacion = fecha_inicio
 where estado = 'emitida' and fecha_inicio < date '2026-12-01';

-- 3) Checks nuevos
alter table op_ordenes add constraint op_ordenes_estado_check
  check (estado in ('emitida', 'en_proceso', 'cuarentena', 'terminada', 'anulada'));
alter table op_ordenes add constraint op_ordenes_terminada_fecha_check
  check (estado <> 'terminada' or fecha_terminacion is not null);

create index if not exists idx_op_ordenes_terminacion on op_ordenes (fecha_terminacion);

-- 4) Cierre de mes: producción real = órdenes TERMINADAS con fecha de terminación dentro del mes
create or replace function public.cierre_mes_calcular(p_mes date)
 returns table(producto_id uuid, producto_cod text, producto_nombre text, budget numeric, forecast numeric, venta_real numeric, prod_real numeric)
 language sql
 stable
 set search_path to 'public'
as $function$
  with m as (select date_trunc('month', p_mes)::date as mes),
  b as (select c.producto_id, sum(c.unidades) u from cost_budget_venta c, m where c.mes = m.mes group by 1),
  f as (select c.producto_id, sum(c.unidades) u from mps_forecast c, m where c.mes = m.mes group by 1),
  r as (select x.producto_id, sum(x.unidades) u
          from m, ventas_reales_matriz(extract(year from m.mes)::int) x
         where x.mes = m.mes group by 1),
  o as (select o.producto_cod, sum(o.unidades) u
          from op_ordenes o, m
         where o.estado = 'terminada'
           and o.fecha_terminacion >= m.mes and o.fecha_terminacion < (m.mes + interval '1 month')
         group by 1),
  prods as (
    select pt.id, pt.codigo,
           trim(pt.nombre || case when coalesce(pt.peso_g, 0) > 0
                                  then ' ' || trim_scale(pt.peso_g)::text || ' g' else '' end) as nombre
      from productos_terminados pt
     where pt.id in (select producto_id from b union select producto_id from f union select producto_id from r)
        or pt.codigo in (select producto_cod from o)
  )
  select p.id, p.codigo, p.nombre,
         coalesce(b.u, 0),
         coalesce(f.u, b.u, 0),
         coalesce(r.u, 0),
         coalesce(o.u, 0)
    from prods p
    left join b on b.producto_id = p.id
    left join f on f.producto_id = p.id
    left join r on r.producto_id = p.id
    left join o on o.producto_cod = p.codigo
   order by p.codigo;
$function$;

notify pgrst, 'reload schema';
