-- OTIF: fecha solicitada, prometida y real; motivo del cambio; unidades faltantes. Seguro de correr más de una vez.
alter table pedidos add column if not exists fecha_solicitada date;
alter table pedidos add column if not exists fecha_prometida date;
alter table pedidos add column if not exists fecha_real date;
alter table pedidos add column if not exists motivo_reprog text;   -- entrada de un solo uso: 'cliente' | 'panaderia'
alter table pedidos add column if not exists ultimo_motivo text;
alter table pedidos add column if not exists unidades_faltantes integer not null default 0 check (unidades_faltantes >= 0);

create or replace function pm_entregado(st text) returns boolean language sql immutable as $$
  select lower(coalesce(st,'')) like 'entregado%'
      or lower(coalesce(st,'')) like 'colocado en recepción%'
      or lower(coalesce(st,'')) in ('pagado','en recepción pagado')
$$;

create or replace function fn_pedidos_otif() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.fecha_solicitada := coalesce(new.fecha_solicitada, new.fecha_entrega);
    new.fecha_prometida  := coalesce(new.fecha_prometida, new.fecha_entrega);
    if pm_entregado(new.status) then
      new.fecha_real := coalesce(new.fecha_real, (now() at time zone 'America/Costa_Rica')::date);
    end if;
  else
    -- Pedidos ya entregados antes de esto no se tocan (no se inventa historia).
    if not pm_entregado(old.status) then
      new.fecha_solicitada := coalesce(new.fecha_solicitada, old.fecha_entrega, new.fecha_entrega);
      new.fecha_prometida  := coalesce(new.fecha_prometida, old.fecha_entrega, new.fecha_entrega);
    end if;
    -- Solo si lo pidió el cliente se mueve la promesa; si fue la panadería, la promesa queda.
    if new.motivo_reprog = 'cliente' and new.fecha_entrega is distinct from old.fecha_entrega then
      new.fecha_prometida := new.fecha_entrega;
    end if;
    if pm_entregado(new.status) and not pm_entregado(old.status) then
      new.fecha_real := coalesce(new.fecha_real, (now() at time zone 'America/Costa_Rica')::date);
    elsif not pm_entregado(new.status) then
      new.fecha_real := null;
    end if;
  end if;
  if new.motivo_reprog is not null then
    new.ultimo_motivo := new.motivo_reprog;
    new.motivo_reprog := null;
  end if;
  return new;
end $$;

drop trigger if exists trg_pedidos_otif on pedidos;
create trigger trg_pedidos_otif before insert or update on pedidos for each row execute function fn_pedidos_otif();

-- Solo los pedidos aún sin entregar arrancan con su fecha de entrega como solicitada y prometida.
update pedidos set fecha_solicitada = coalesce(fecha_solicitada, fecha_entrega),
                   fecha_prometida  = coalesce(fecha_prometida, fecha_entrega)
 where not pm_entregado(status) and coalesce(anulado,false) = false and fecha_entrega is not null
   and (fecha_prometida is null or fecha_solicitada is null);

notify pgrst, 'reload schema';
