-- =====================================================================
-- PanMaestro · PRECIOS CONGELADOS en los pedidos (5 dic 2026)
-- Un cambio en el catálogo o en el portafolio de un cliente NO debe mover
-- el monto de un pedido ya hecho ni de su factura.
--
--   1) El monto guardado (pedidos.total) de Pan y Galleta se completa y se
--      mantiene solo: suma de cantidad × precio_applied (precio de la toma
--      del pedido) + envío. Antes quedaba en 0 y la pantalla lo recalculaba
--      con el precio de catálogo de hoy.
--   2) Candado: en un pedido con factura emitida no se puede cambiar el
--      precio de una línea (precio_applied). Cantidad y demás siguen igual.
--      Para corregir un precio hay que anular la factura y emitir otra.
--
-- Seguro de correr varias veces (idempotente).
-- =====================================================================

-- 1) Total del pedido = líneas congeladas + envío (solo Pan y Galleta;
--    los comerciales ya lo guardan desde la pantalla)
create or replace function public.pm_recalcular_total_pedido(p_pedido uuid)
returns void language sql as $$
  update public.pedidos p
     set total = coalesce((select sum(l.cantidad * l.precio_applied)
                             from public.pedido_lineas l
                            where l.pedido_id = p.id), 0)
                 + coalesce(p.envio_monto, 0)
   where p.id = p_pedido
     and p.tipo in ('pan', 'galleta');
$$;

create or replace function public.trg_pedido_lineas_total()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform public.pm_recalcular_total_pedido(old.pedido_id);
    return old;
  end if;
  perform public.pm_recalcular_total_pedido(new.pedido_id);
  if tg_op = 'UPDATE' and old.pedido_id is distinct from new.pedido_id then
    perform public.pm_recalcular_total_pedido(old.pedido_id);
  end if;
  return new;
end $$;

drop trigger if exists trg_pedido_lineas_total on public.pedido_lineas;
create trigger trg_pedido_lineas_total
after insert or update or delete on public.pedido_lineas
for each row execute function public.trg_pedido_lineas_total();

-- Completar los pedidos de Pan y Galleta que tienen el total en 0 o vacío
update public.pedidos p
   set total = coalesce((select sum(l.cantidad * l.precio_applied)
                           from public.pedido_lineas l
                          where l.pedido_id = p.id), 0)
               + coalesce(p.envio_monto, 0)
 where p.tipo in ('pan', 'galleta')
   and coalesce(p.total, 0) = 0;

-- 2) Candado de precio en pedidos facturados
create or replace function public.trg_pedido_lineas_precio_facturado()
returns trigger language plpgsql as $$
begin
  if new.precio_applied is distinct from old.precio_applied
     and exists (select 1 from public.pedidos p
                  where p.id = new.pedido_id
                    and p.numero_factura is not null
                    and p.numero_factura <> '') then
    raise exception 'El pedido ya tiene factura emitida: no se puede cambiar el precio de una línea. Anule la factura y emita otra.';
  end if;
  return new;
end $$;

drop trigger if exists trg_pedido_lineas_precio_facturado on public.pedido_lineas;
create trigger trg_pedido_lineas_precio_facturado
before update on public.pedido_lineas
for each row execute function public.trg_pedido_lineas_precio_facturado();
