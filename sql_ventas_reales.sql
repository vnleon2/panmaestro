-- sql_ventas_reales.sql — Ventas REALES por producto y mes (venta real = PAGADA)
--
-- Parámetro: el año. Devuelve una fila por (mes, producto) con unidades y colones.
-- Es la ÚNICA fuente del "real contable": la usa el reporte de Ventas reales
-- y la usará el cierre mensual (indicadores DR / DC / EP).
--
-- Reglas (acordadas con Víctor):
--   · Venta = pedido pagado. El mes es el de fecha_pago (no el de entrega).
--   · Pedidos normales (pan, galletas, comercial): líneas de pedido_lineas de
--     cada venta ligada por pedido_id.
--   · Promocionales cobrados: líneas de pedido_promo_det de la venta 'PRM-<id>'.
--     La regalía NO es venta: se resta (cantidad − regalia_cant).
--   · Reversos = ventas negativas en el mes en que se hacen. Se leen del detalle:
--     k='L<id>' línea de pedido, k='D<id>' línea promocional, k='total' reverso
--     completo (se reparte en proporción a las líneas de la venta origen).
--     'envio' y 'otros' no son producto: no entran a la matriz.
--   · Se excluyen productos de peso ≤ 5 g (cargos como el envío), igual que el
--     histórico Jul–Oct.
--
-- Seguridad: security invoker → respeta RLS (solo usuarios autenticados).

create or replace function public.ventas_reales_matriz(p_anio int)
returns table (mes date, producto_id uuid, unidades numeric, monto numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with lineas_venta as (          -- todas las líneas de ventas NO reverso
    select v.id as venta_id, v.fecha_pago, pl.producto_id,
           pl.cantidad as u,
           coalesce(pl.subtotal, pl.cantidad * pl.precio_applied) as m
      from ventas v
      join pedido_lineas pl on pl.pedido_id = v.pedido_id
     where not coalesce(v.es_reverso, false)
    union all
    select v.id, v.fecha_pago, d.producto_id,
           d.cantidad - coalesce(d.regalia_cant, 0),
           coalesce(d.neto_cobrar, 0)
      from ventas v
      join pedido_promo pp on v.notas = 'PRM-' || pp.id::text
      join pedido_promo_det d on d.pedido_id = pp.id
     where not coalesce(v.es_reverso, false)
  ),
  rev as (                        -- elementos del detalle de cada reverso
    select v.id as rev_id, v.fecha_pago, v.venta_origen_id, v.total as rev_total,
           e.value as e
      from ventas v
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(v.detalle) = 'array' then v.detalle else '[]'::jsonb end
      ) e
     where coalesce(v.es_reverso, false)
       and extract(year from v.fecha_pago) = p_anio
  ),
  movs as (
    -- ventas pagadas del año
    select date_trunc('month', fecha_pago)::date as mes, producto_id, u, m
      from lineas_venta
     where extract(year from fecha_pago) = p_anio
    union all
    -- reversos por línea de pedido (k = 'L<id>')
    select date_trunc('month', r.fecha_pago)::date, pl.producto_id,
           -(r.e->>'cant')::numeric, -(r.e->>'monto')::numeric
      from rev r
      join pedido_lineas pl on 'L' || pl.id::text = r.e->>'k'
    union all
    -- reversos por línea promocional (k = 'D<id>')
    select date_trunc('month', r.fecha_pago)::date, d.producto_id,
           -(r.e->>'cant')::numeric, -(r.e->>'monto')::numeric
      from rev r
      join pedido_promo_det d on 'D' || d.id::text = r.e->>'k'
    union all
    -- reverso total: se reparte en proporción a las líneas de la venta origen
    select date_trunc('month', r.fecha_pago)::date, lv.producto_id,
           -lv.u * (abs(r.rev_total) / nullif(o.total, 0)),
           -lv.m * (abs(r.rev_total) / nullif(o.total, 0))
      from rev r
      join ventas o on o.id::text = r.venta_origen_id
      join lineas_venta lv on lv.venta_id = o.id
     where r.e->>'k' = 'total'
  )
  select x.mes, x.producto_id,
         round(sum(x.u), 2) as unidades,
         round(sum(x.m), 2) as monto
    from movs x
    join productos_terminados pt on pt.id = x.producto_id
   where coalesce(pt.peso_g, 0) > 5
   group by x.mes, x.producto_id
  having sum(x.u) <> 0 or sum(x.m) <> 0;
$$;

grant execute on function public.ventas_reales_matriz(int) to authenticated;
